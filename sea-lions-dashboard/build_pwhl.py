"""Build the San Jose Sea Lions (PWHL) dashboard data files from HockeyTech.

The PWHL publishes its official statistics through HockeyTech's public feed
(lscluster.hockeytech.com, the same feed thepwhl.com reads). This script
downloads the season's schedule, standings, league skater and goalie stats and
team rosters, and for every finished game its play-by-play, shift chart and
official box score. From those it works out who was on the ice and at what
strength every second of every game, puts an expected-goals value on every
shot (with the frozen model in xg/model.json), and writes one JSON file per
dataset. Every rate and percentage on the dashboard is worked out from these
rows, so each number traces back to the league's own counts.

Usage: python3 -I build_pwhl.py OUT_DIR [SEASON ...] [--suffix NAME] [options]

SEASON is the PWHL season's start year (2026 = the 2026-27 season). Left out,
it is the latest regular season that has started, or starts within 60 days.
Give several to build them into the same files; every row carries its season.
--suffix is added to each file name (the dashboard keeps past seasons in files
ending in "Archive"); a build with --suffix also writes history.json, one row
per player per season per team.

Options:
  --cache DIR         where finished games are kept (default ~/.cache/pwhl-sea-lions)
  --team CODE         the dashboard's team (default SJ, the San Jose Sea Lions)
  --min-line-toi MIN  5-on-5 minutes a line needs to be listed (default 5)
  --pause SEC         seconds between requests to HockeyTech (default 1.0)
  --print-season      print the default season and exit
  --no-recon-fail     write the files even if a reconciliation check fails

Files are compact JSON: {"columns": [...], "rows": [[...], ...], "meta": [...]},
which the dashboard turns back into rows. The script is standard-library only.
Exit status: 0 = written, 1 = a download or parse failed, 2 = a reconciliation
check failed (nothing written unless --no-recon-fail).
"""

import datetime
import gzip
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://lscluster.hockeytech.com/feed/index.php"
# The public keys thepwhl.com's own pages send (as fastRhockey does): one for the
# modulekit/gc feeds, another for the statviewfeed views.
KEYS = {"modulekit": "446521baf8c38984", "gc": "446521baf8c38984", "statviewfeed": "694cfeed58c932ee"}
USER_AGENT = "sea-lions-dashboard/1.0 (personal PWHL analytics; caches finished games; Python urllib)"
HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_PATH = os.path.join(HERE, "xg", "model.json")

REG_LEN, OT_LEN = 1200, 300          # regulation period and regular-season 3-on-3 overtime, in seconds
RINK_X = 600.0 / 200.0               # the feed's x runs 0-600 over the 200-ft rink
RINK_Y = 300.0 / 85.0                # and y 0-300 over its 85-ft width
GOAL_X = 89.0                        # goal line, feet from centre ice
BUCKETS = ("5v5", "PP", "PK", "EN", "OTH")
INPUT_TEMPLATES = {
    "seasons": "feed=modulekit&view=seasons",
    "teams": "feed=modulekit&view=teamsbyseason&season_id=<seasonId>",
    "schedule": "feed=modulekit&view=schedule&season_id=<seasonId>",
    "standings": "feed=statviewfeed&view=teams&groupTeamsBy=league&context=overall&season=<seasonId>",
    "skaters": "feed=statviewfeed&view=players&position=skaters&statsType=expanded&season=<seasonId>",
    "goalies": "feed=statviewfeed&view=players&position=goalies&statsType=expanded&season=<seasonId>",
    "roster": "feed=statviewfeed&view=roster&team_id=<teamId>&season_id=<seasonId>",
    "pbp": "feed=statviewfeed&view=gameCenterPlayByPlay&game_id=<gameId>",
    "shifts": "feed=modulekit&view=gameshifts&game_id=<gameId>",
    "box": "feed=statviewfeed&view=gameSummary&game_id=<gameId>",
}


# ----------------------------------------------------------------------------
# Downloading: polite, retried, checked
# ----------------------------------------------------------------------------

# Every dataset's columns, in order, so that a file with no rows yet (before a season's first game) still
# names them for the dashboard.
COLUMNS = {
    "games": ["gameId", "season", "date", "start", "homeId", "awayId", "home", "away", "status", "homeGoals", "awayGoals",
              "decision", "homeShots", "awayShots", "homePPG", "homePPO", "awayPPG", "awayPPO", "hasShifts"],
    "standings": ["season", "teamId", "team", "name", "gp", "rw", "nrw", "nrl", "l", "points", "gf", "ga", "rank", "remaining", "streak"],
    "skaters": ["season", "playerId", "name", "team", "teamId", "pos", "gp", "g", "a", "pts", "shots", "ppg", "ppa", "shg", "pim",
                "plusMinus", "rookie"],
    "goalies": ["season", "playerId", "name", "team", "teamId", "gp", "minutes", "sa", "ga", "svPct", "gaa", "w", "l", "so"],
    "shots": ["gameId", "season", "period", "t", "teamId", "oppId", "shooterId", "goalieId", "x", "y", "dist", "angle", "type",
              "event", "goal", "strength", "bucket", "rebound", "rush", "since", "mirrored", "xg"],
    "onice": ["playerId", "gameId", "teamId", "strength", "toi", "sogF", "sogA", "blkF", "blkA", "gF", "gA", "xgF", "xgA",
              "iSog", "iBlk", "iG", "iA1", "iA2", "iXg", "season"],
    "teamGames": ["teamId", "gameId", "strength", "toi", "sogF", "sogA", "blkF", "blkA", "gF", "gA", "xgF", "xgA", "season"],
    "lines": ["season", "teamId", "unit", "players", "names", "games", "toi", "sogF", "sogA", "blkF", "blkA", "gF", "gA", "xgF", "xgA"],
    "roster": ["season", "teamId", "team", "playerId", "name", "pos", "group", "shoots", "jersey"],
    "history": ["playerId", "name", "pos", "group", "season", "teamId", "team", "gp", "toi", "g", "a", "pts", "iSog", "iBlk", "iXg",
                "toi5", "sogF5", "sogA5", "blkF5", "blkA5", "gF5", "gA5", "xgF5", "xgA5", "sa", "ga", "xga"],
}

class FeedError(Exception):
    pass


def unwrap(text):
    """HockeyTech answers JSON, JSONP (callback(...)) or bare (...); return the parsed JSON."""
    text = text.strip()
    m = re.match(r"^[A-Za-z_$][\w.$]*\((.*)\)\s*;?$", text, re.S) or re.match(r"^\((.*)\)\s*;?$", text, re.S)
    return json.loads(m.group(1) if m else text)


class Client:
    """GETs HockeyTech feeds one at a time, at least `pause` seconds apart, with backoff."""

    def __init__(self, pause=1.0, tries=5):
        self.pause, self.tries, self.last, self.calls = pause, tries, 0.0, 0

    def url(self, feed, view, **params):
        q = {"feed": feed, ("tab" if feed == "gc" else "view"): view, "key": KEYS[feed], "client_code": "pwhl",
             "site_id": "2" if feed == "statviewfeed" else "0", "league_id": "1", "lang": "en"}
        q.update({k: str(v) for k, v in params.items()})
        return BASE + "?" + urllib.parse.urlencode(q)

    def get(self, feed, view, check=None, **params):
        url = self.url(feed, view, **params)
        err = None
        for attempt in range(self.tries):
            wait = self.pause - (time.time() - self.last)
            if wait > 0:
                time.sleep(wait)
            delay = 2 ** (attempt + 1)
            try:
                req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=90) as resp:
                    body = resp.read()
                    length = resp.headers.get("Content-Length")
                self.last, self.calls = time.time(), self.calls + 1
                if length and int(length) != len(body):
                    raise IOError(f"short read: {len(body)} of {length} bytes")
                data = unwrap(body.decode("utf-8"))
                if check:
                    check(data)
                return data
            except urllib.error.HTTPError as e:
                self.last = time.time()
                err = e
                if e.code in (400, 401, 403, 404):
                    break  # not something a retry fixes
                retry_after = e.headers.get("Retry-After") if e.headers else None
                if retry_after and retry_after.isdigit():
                    delay = max(delay, int(retry_after))
            except Exception as e:  # dropped connections, short reads, half-sent JSON, failed checks
                self.last = time.time()
                err = e
            if attempt < self.tries - 1:
                time.sleep(delay)
        raise FeedError(f"{view}: download failed after retries: {url}: {err}")


def need(cond, what):
    if not cond:
        raise FeedError(f"incomplete answer: {what}")


# ----------------------------------------------------------------------------
# Small helpers
# ----------------------------------------------------------------------------

def num(value):
    """A number for the JSON files: None for blanks and NaN, ints kept whole, floats to 4 places."""
    if value is None or value == "":
        return None
    x = float(value)
    if x != x or x in (float("inf"), float("-inf")):  # NaN and infinity are not JSON
        return None
    return int(x) if x.is_integer() else round(x, 4)


def mmss(text):
    """'17:34' or '1:04' or '00:51' -> seconds; None for blanks."""
    if text in (None, ""):
        return None
    parts = str(text).split(":")
    try:
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(float(parts[2]))
        return int(parts[0]) * 60 + int(float(parts[1]))
    except ValueError:
        return None


def season_label(start):
    s = int(start)
    return f"{s}-{str(s + 1)[-2:]}"


def strip_code(code):
    """Standings prefix clinch marks ('x - MTL'); keep the team code."""
    return str(code or "").split(" - ")[-1].strip()


def pos_group(pos):
    p = str(pos or "").upper()
    if p in ("G", "GK"):
        return "G"
    if p in ("D", "LD", "RD"):
        return "D"
    return "F"


def as_id(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


# ----------------------------------------------------------------------------
# Seasons and season-level feeds
# ----------------------------------------------------------------------------

def season_table(client):
    """{start_year: {"id", "name", "start", "end"}} for each PWHL regular season, from the feed itself.
    Names are '2026-27 Regular Season' or, for the first one, '2024 Regular Season' (which is 2023-24)."""
    data = client.get("modulekit", "seasons", check=lambda d: need(d["SiteKit"]["Seasons"], "seasons"))
    out = {}
    for s in data["SiteKit"]["Seasons"]:
        name = s.get("season_name") or ""
        if s.get("playoff") == "1" or not re.search(r"regular season", name, re.I):
            continue
        if re.search(r"all[- ]?star|showcase|exhibition", name, re.I):
            continue
        m = re.search(r"(\d{4})\s*-\s*(\d{2})", name)
        start = int(m.group(1)) if m else int(re.search(r"(\d{4})", name).group(1)) - 1
        out[start] = {"id": str(s["season_id"]), "name": name, "start": s.get("start_date"), "end": s.get("end_date")}
    need(out, "no regular seasons listed")
    return out


def default_season(seasons, today=None):
    """The latest regular season that has started, or starts within 60 days."""
    today = today or datetime.date.today()
    soon = (today + datetime.timedelta(days=60)).isoformat()
    started = [y for y, s in seasons.items() if (s["start"] or "9999") <= soon]
    return max(started) if started else min(seasons)


def statview_rows(data):
    """statviewfeed tables are [{sections: [{data: [{row: {...}}]}]}]."""
    rows = []
    for block in data if isinstance(data, list) else [data]:
        for sec in block.get("sections", []):
            for d in sec.get("data", []):
                rows.append(d.get("row", {}))
    return rows


def fetch_teams(client, sid):
    data = client.get("modulekit", "teamsbyseason", season_id=sid,
                      check=lambda d: need(d["SiteKit"]["Teamsbyseason"], "teams"))
    teams = {}
    for t in data["SiteKit"]["Teamsbyseason"]:
        teams[int(t["id"])] = {"teamId": int(t["id"]), "code": t["code"], "name": t["name"],
                               "nickname": t.get("nickname"), "division": t.get("division_long_name") or t.get("division_id")}
    return teams


def fetch_schedule(client, sid):
    data = client.get("modulekit", "schedule", season_id=sid, check=lambda d: need("Schedule" in d["SiteKit"], "schedule"))
    return [g for g in data["SiteKit"]["Schedule"] if str(g.get("season_id", sid)) == str(sid)]


def fetch_standings(client, sid):
    data = client.get("statviewfeed", "teams", groupTeamsBy="league", context="overall", season=sid,
                      special="false", sort="points", check=lambda d: need(statview_rows(d), "standings"))
    return statview_rows(data)


def fetch_players(client, sid, position):
    data = client.get("statviewfeed", "players", season=sid, team="all", position=position, rookies="0",
                      statsType="expanded", rosterstatus="undefined", first="0", limit="1000",
                      sort="points" if position == "skaters" else "gaa", division="-1", qualified="all",
                      check=lambda d: need(isinstance(d, list), position))
    return statview_rows(data)


def fetch_roster(client, sid, team_id):
    data = client.get("statviewfeed", "roster", team_id=team_id, season_id=sid,
                      check=lambda d: need("roster" in d, "roster"))
    rows = []
    for block in data["roster"]:
        for sec in block.get("sections", []):
            for d in sec.get("data", []):
                rows.append(d.get("row", {}))
    return rows


# ----------------------------------------------------------------------------
# The per-game cache: finished games are downloaded once
# ----------------------------------------------------------------------------

def check_pbp(d):
    need(isinstance(d, list), "play-by-play is not a list")


def check_shifts(d):
    need("Gameshifts" in d.get("SiteKit", {}), "shifts")


def check_box(d):
    need(isinstance(d, dict) and "homeTeam" in d and "visitingTeam" in d, "box score")
    need(d["homeTeam"].get("skaters") is not None, "box score skaters")


def cached_game(client, cache_dir, sid, game, stats):
    """The three raw answers for one finished game, from the cache or the feed. A game is fetched again
    only if the schedule's last_modified stamp moved (the league revised it)."""
    gid = str(game["id"])
    stamp = game.get("last_modified") or ""
    path = os.path.join(cache_dir, f"season{sid}", f"{gid}.json.gz")
    if os.path.exists(path):
        try:
            with gzip.open(path, "rt", encoding="utf-8") as f:
                entry = json.load(f)
            if entry.get("last_modified") == stamp and entry.get("final") == "1":
                stats["cached"] += 1
                return entry
            stats["revised"] += 1
        except (OSError, ValueError):
            stats["corrupt"] += 1
    entry = {
        "game_id": gid, "season_id": sid, "last_modified": stamp, "final": game.get("final"),
        "pbp": client.get("statviewfeed", "gameCenterPlayByPlay", game_id=gid, check=check_pbp),
        "shifts": client.get("modulekit", "gameshifts", game_id=gid, check=check_shifts),
        "box": client.get("statviewfeed", "gameSummary", game_id=gid, check=check_box),
        "fetched_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
    }
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        json.dump(entry, f, separators=(",", ":"))
    os.replace(tmp, path)
    stats["fetched"] += 1
    return entry


# ----------------------------------------------------------------------------
# Parsing one game
# ----------------------------------------------------------------------------

def player_id(obj):
    return as_id((obj or {}).get("id")) if isinstance(obj, dict) else None


def period_of(d):
    p = d.get("period")
    if isinstance(p, dict):
        p = p.get("id")
    return as_id(p)


def to_attack_right(raw_x, raw_y, is_home):
    """Feed units -> feet with this shooter's team attacking the net at x = +89.
    The feed keeps each team on one end all game: the home team shoots at low x."""
    if raw_x is None or raw_y is None:
        return None, None
    x = raw_x / RINK_X - 100.0
    y = 42.5 - raw_y / RINK_Y
    if is_home:
        x, y = -x, -y  # turn the rink 180 degrees
    return x, y


def parse_game(entry, sched_game):
    """Normalise one game's three answers into plain dicts and lists."""
    pbp, shifts_raw, box = entry["pbp"], entry["shifts"], entry["box"]
    home_id, away_id = int(sched_game["home_team"]), int(sched_game["visiting_team"])
    g = {"gameId": int(sched_game["id"]), "home": home_id, "away": away_id, "events": [], "players": {},
         "goalies": {home_id: set(), away_id: set()}, "goalie_log": [], "period_shots": {}, "period_goals": {},
         "team_box": {}}

    # Box score: who dressed, at what position, official TOI and scoring; goalie stints.
    for side, tid in (("homeTeam", home_id), ("visitingTeam", away_id)):
        t = box[side]
        g["team_box"][tid] = t.get("stats") or {}
        for sk in t.get("skaters") or []:
            info, st = sk.get("info") or {}, sk.get("stats") or {}
            pid = as_id(info.get("id"))
            if pid is None:
                continue
            g["players"][pid] = {"team": tid, "name": f"{info.get('firstName', '')} {info.get('lastName', '')}".strip(),
                                 "pos": info.get("position") or "", "group": pos_group(info.get("position")),
                                 "toi": mmss(st.get("toi")), "g": st.get("goals"), "a": st.get("assists"),
                                 "shots": st.get("shots")}
        for gk in t.get("goalies") or []:
            info = gk.get("info") or {}
            pid = as_id(info.get("id"))
            if pid is None:
                continue
            g["goalies"][tid].add(pid)
            g["players"][pid] = {"team": tid, "name": f"{info.get('firstName', '')} {info.get('lastName', '')}".strip(),
                                 "pos": "G", "group": "G", "toi": mmss((gk.get("stats") or {}).get("timeOnIce")),
                                 "g": None, "a": None, "shots": None}
        for log in t.get("goalieLog") or []:
            pid = as_id((log.get("info") or {}).get("id"))
            g["goalies"][tid].add(pid)
            g["goalie_log"].append({"team": tid, "player": pid,
                                    "p0": as_id((log.get("periodStart") or {}).get("id")), "t0": mmss(log.get("timeStart")),
                                    "p1": as_id((log.get("periodEnd") or {}).get("id")), "t1": mmss(log.get("timeEnd")),
                                    "sa": (log.get("stats") or {}).get("shotsAgainst"),
                                    "ga": (log.get("stats") or {}).get("goalsAgainst"),
                                    "toi": mmss((log.get("stats") or {}).get("timeOnIce"))})
    for per in box.get("periods") or []:
        pid = as_id((per.get("info") or {}).get("id"))
        st = per.get("stats") or {}
        if pid is None:
            continue
        g["period_shots"][pid] = {home_id: as_id(st.get("homeShots")), away_id: as_id(st.get("visitingShots"))}
        g["period_goals"][pid] = {home_id: as_id(st.get("homeGoals")), away_id: as_id(st.get("visitingGoals"))}

    # Shifts: {player: [(period, start_countdown, end_countdown)]}
    g["shifts"] = {}
    gs = shifts_raw.get("SiteKit", {}).get("Gameshifts") or {}
    for side, tid in (("home", home_id), ("visitor", away_id)):
        for p in gs.get(side) or []:
            pid = as_id(p.get("player_id"))
            if pid is None:
                continue
            lst = g["shifts"].setdefault(pid, [])
            for sh in p.get("shifts") or []:
                a, b, per = mmss(sh.get("start_time")), mmss(sh.get("end_time")), as_id(sh.get("period"))
                if a is None or b is None or per is None or a < b:
                    continue
                lst.append((per, a, b))
            if pid not in g["players"]:
                name = f"{p.get('first_name', '')} {p.get('last_name', '')}".strip()
                g["players"][pid] = {"team": tid, "name": name, "pos": "", "group": "F", "toi": None, "g": None, "a": None, "shots": None}
    g["has_shifts"] = sum(len(v) for v in g["shifts"].values()) > 0

    # Events, in feed order.
    for i, e in enumerate(pbp):
        kind, d = e.get("event"), e.get("details") or {}
        per = period_of(d)
        el = mmss(d.get("time"))
        ev = {"i": i, "kind": kind, "period": per, "t": el}
        if kind in ("shot", "blocked_shot"):
            ev.update(team=as_id(d.get("shooterTeamId")), player=player_id(d.get("shooter")),
                      goalie=player_id(d.get("goalie")), blocker=player_id(d.get("blocker")),
                      goal=bool(d.get("isGoal")) and kind == "shot", shot_type=d.get("shotType") or "Default",
                      quality=d.get("shotQuality"), rx=num(d.get("xLocation")), ry=num(d.get("yLocation")))
        elif kind == "goal":
            props = d.get("properties") or {}
            assists = [player_id(a) for a in d.get("assists") or []]
            ev.update(team=as_id((d.get("team") or {}).get("id")), player=player_id(d.get("scoredBy")),
                      a1=assists[0] if len(assists) > 0 else None, a2=assists[1] if len(assists) > 1 else None,
                      pp=props.get("isPowerPlay") == "1", sh=props.get("isShortHanded") == "1",
                      en=props.get("isEmptyNet") == "1", ps=props.get("isPenaltyShot") == "1",
                      plus=[player_id(p) for p in d.get("plus_players") or []],
                      minus=[player_id(p) for p in d.get("minus_players") or []],
                      rx=num(d.get("xLocation")), ry=num(d.get("yLocation")))
        elif kind == "penalty":
            ev.update(team=as_id((d.get("againstTeam") or {}).get("id")), player=player_id(d.get("servedBy")),
                      taken=player_id(d.get("takenBy")), minutes=num(d.get("minutes")),
                      desc=d.get("description") or "", bench=bool(d.get("isBench")), pp=bool(d.get("isPowerPlay")))
        elif kind == "faceoff":
            ev.update(team=home_id if str(d.get("homeWin")) == "1" else away_id,
                      player=player_id(d.get("homePlayer")), player2=player_id(d.get("visitingPlayer")),
                      rx=num(d.get("xLocation")), ry=num(d.get("yLocation")))
        elif kind == "hit":
            ev.update(team=as_id(d.get("teamId")), player=player_id(d.get("player")),
                      rx=num(d.get("xLocation")), ry=num(d.get("yLocation")))
        elif kind == "goalie_change":
            ev.update(team=as_id(d.get("team_id")), player=player_id(d.get("goalieComingIn")),
                      out=player_id(d.get("goalieGoingOut")))
            if ev["player"]:
                g["goalies"].setdefault(ev["team"], set()).add(ev["player"])
        else:  # shootout, penaltyshot and anything new: kept, never counted as play
            ev.update(team=as_id(d.get("team_id") or (d.get("team") or {}).get("id") or d.get("shooterTeamId")))
        g["events"].append(ev)
    return g


# ----------------------------------------------------------------------------
# Who was on the ice: the per-second timeline and the strength-state machine
# ----------------------------------------------------------------------------

def period_lengths(g):
    """Each period's scheduled length (countdown start) and the part of it played."""
    pers = sorted({e["period"] for e in g["events"] if e["period"] and e["kind"] not in ("shootout",)}
                  | {p for v in g["shifts"].values() for p, _, _ in v})
    pers = [p for p in pers if p and p <= 4] or [1, 2, 3]
    for p in (1, 2, 3):
        if p not in pers:
            pers.append(p)
    out = {}
    for p in sorted(pers):
        starts = [a for v in g["shifts"].values() for q, a, _ in v if q == p]
        sched = max(starts) if starts else (REG_LEN if p <= 3 else OT_LEN)
        sched = REG_LEN if p <= 3 else min(max(sched, 1), REG_LEN)
        played = sched
        if p >= 4:  # sudden death: overtime ends at the winning goal
            goals = [e["t"] for e in g["events"] if e["kind"] == "goal" and e["period"] == p and e["t"] is not None]
            if goals:
                played = min(sched, max(goals))
        out[p] = (sched, max(played, 1))
    return out


def penalty_expectation(g, lengths):
    """What the penalties alone say each team's skater count should be, second by second.
    Minors end early on a goal by the team with more skaters (power-play goal) or, under the PWHL's
    'jailbreak' rule, on a goal by the shorthanded team; majors run their full time. At most two players
    per team are short at once (the rest wait). Returns {period: [(home_skaters, away_skaters)]}."""
    home, away = g["home"], g["away"]
    order = sorted(lengths)
    offset, total = {}, 0
    for p in order:
        offset[p] = total
        total += lengths[p][1]
    base = {p: (5 if p <= 3 else 3) for p in order}

    def gt(p, t):
        return offset[p] + min(t, lengths[p][1])

    pens = []  # (start, length, team, kind)
    by_time = {}
    for e in g["events"]:
        if e["kind"] != "penalty" or e["period"] not in offset or e["t"] is None:
            continue
        mins = e.get("minutes") or 0
        if mins in (10,) or "misconduct" in e.get("desc", "").lower() and mins >= 10:
            continue  # misconducts change no one's numbers
        if mins <= 0:
            continue
        by_time.setdefault(gt(e["period"], e["t"]), []).append((e["team"], mins))
    for t0, lst in sorted(by_time.items()):
        h = [m for tm, m in lst if tm == home]
        a = [m for tm, m in lst if tm == away]
        # Coincidental penalties of equal total cancel (substitutes allowed); a single minor each still
        # plays 4-on-4, as in the NHL rule the PWHL's rulebook follows.
        if h and a and sum(h) == sum(a) and not (len(h) == 1 and len(a) == 1 and h[0] == 2):
            continue
        for tm, m in lst:
            if m == 4:  # a double minor holds one place for four minutes
                pens.append([t0, 240, tm, "double"])
            elif m >= 5:
                pens.append([t0, int(m * 60), tm, "major"])
            else:
                pens.append([t0, int(m * 60), tm, "minor"])
    goals = sorted(gt(e["period"], e["t"]) for e in g["events"]
                   if e["kind"] == "goal" and e["period"] in offset and e["t"] is not None and not e.get("ps"))
    # Run the clock: each team's queue of served penalties (two at a time).
    active = {home: [], away: []}  # [end_time, kind]
    waiting = {home: [], away: []}
    pens.sort(key=lambda x: x[0])
    pi, gi = 0, 0
    counts = []
    for s in range(total):
        # expire
        for tm in (home, away):
            active[tm] = [x for x in active[tm] if x[0] > s]
            while len(active[tm]) < 2 and waiting[tm]:
                ln, kind = waiting[tm].pop(0)
                active[tm].append([s + ln, kind])
        while pi < len(pens) and pens[pi][0] <= s:
            t0, ln, tm, kind = pens[pi]
            if len(active[tm]) < 2:
                active[tm].append([t0 + ln, kind])
            else:
                waiting[tm].append((ln, kind))
            pi += 1
        # goals at this second end a minor
        while gi < len(goals) and goals[gi] <= s:
            hs, as_ = len(active[home]), len(active[away])
            scorer = next((e["team"] for e in g["events"] if e["kind"] == "goal" and e["period"] in offset
                           and e["t"] is not None and gt(e["period"], e["t"]) == goals[gi]), None)
            if scorer is not None and hs != as_:
                short = home if hs > as_ else away

                def minor_end(x):  # when the minor now being served would end
                    return x[0] - 120 if x[1] == "double" and x[0] - s > 120 else x[0]
                minors = sorted((x for x in active[short] if x[1] in ("minor", "double")), key=minor_end)
                if minors:
                    first = minors[0]
                    if first[1] == "double" and first[0] - s > 120:
                        first[0] = s + 120  # goal in the first half: the second minor starts now
                    else:
                        active[short].remove(first)
                        if waiting[short]:
                            ln, kind = waiting[short].pop(0)
                            active[short].append([s + ln, kind])
            gi += 1
        p = next(q for q in reversed(order) if offset[q] <= s)
        b = base[p]
        hn, an = len(active[home]), len(active[away])
        if p >= 4:  # 3-on-3 overtime: a penalty adds a skater to the other side
            counts.append((b + an, b + hn) if hn != an else (b, b))
        else:
            counts.append((max(3, b - hn), max(3, b - an)))
    out = {}
    for p in order:
        out[p] = counts[offset[p]: offset[p] + lengths[p][1]]
    return out


def goalie_in_net(g, lengths):
    """{team: {period: [bool]}}: whether one of the team's goalies is in net, from the box score's
    goalie log (which records when a goalie came on and went off, so a pulled goalie shows)."""
    out = {}
    for tm in (g["home"], g["away"]):
        stints = [x for x in g["goalie_log"] if x["team"] == tm and x["p0"] and x["p1"] is not None]
        per = {}
        for p, (_, played) in lengths.items():
            arr = [False] * played
            if not stints:
                arr = [True] * played
            for st in stints:
                for s in range(played):
                    t0 = st["t0"] or 0
                    t1 = st["t1"] if st["t1"] is not None else played
                    after_start = (p > st["p0"]) or (p == st["p0"] and s >= t0)
                    before_end = (p < st["p1"]) or (p == st["p1"] and s < t1)
                    if after_start and before_end:
                        arr[s] = True
            per[p] = arr
        out[tm] = per
    return out


def build_timeline(g):
    """Second-by-second state of one game. Manpower comes from the penalty record (penalty_expectation,
    which follows the PWHL's rules), an empty net from the box score's goalie log, and who is on the
    ice from the shift chart. Checked on 2023-24 and 2024-25 against the league's own power-play,
    shorthanded and empty-net flags on every goal, the penalty record gave the right strength 98% of the
    time and raw shift counts 82%: the shift chart's on-the-fly changes leave gaps and overlaps of a few
    seconds, so shift counts are kept only as a diagnostic. state = (home skaters, away skaters,
    home net empty, away net empty); a team with its net empty has one more skater."""
    lengths = period_lengths(g)
    home, away = g["home"], g["away"]
    goalies = g["goalies"][home] | g["goalies"][away]
    team_of = {pid: p["team"] for pid, p in g["players"].items()}
    expect = penalty_expectation(g, lengths)
    in_net = goalie_in_net(g, lengths)
    tl = {"lengths": lengths, "on": {}, "state": {}, "diag": {"seconds": 0, "agree": 0}}
    for p, (sched, played) in lengths.items():
        on_h = [set() for _ in range(played)]
        on_a = [set() for _ in range(played)]
        for pid, lst in g["shifts"].items():
            tm = team_of.get(pid)
            if tm is None:
                continue
            tgt = on_h if tm == home else on_a
            for q, start, end in lst:
                if q != p:
                    continue
                for s in range(max(0, sched - start), min(played, sched - end)):
                    tgt[s].add(pid)
        states = []
        for s in range(played):
            eh, ea = expect[p][s] if s < len(expect[p]) else ((5, 5) if p <= 3 else (3, 3))
            hen, aen = not in_net[home][p][s], not in_net[away][p][s]
            st = (eh + (1 if hen else 0), ea + (1 if aen else 0), hen, aen)
            if g["has_shifts"]:
                hs = sum(1 for x in on_h[s] if x not in goalies)
                as_ = sum(1 for x in on_a[s] if x not in goalies)
                tl["diag"]["seconds"] += 1
                tl["diag"]["agree"] += (hs, as_) == st[:2]
            states.append(st)
        tl["on"][p] = (on_h, on_a)
        tl["state"][p] = states
    return tl


def strength_for(state, team, home):
    """(label, bucket) from one team's side: '5v4', 'PP'; '6v5' with an empty net, 'EN'."""
    hs, as_, hen, aen = state
    own, opp = (hs, as_) if team == home else (as_, hs)
    own_en, opp_en = (hen, aen) if team == home else (aen, hen)
    label = f"{own}v{opp}"
    if own_en or opp_en:
        return label, "EN"
    if own == opp == 5:
        return label, "5v5"
    if own > opp:
        return label, "PP"
    if own < opp:
        return label, "PK"
    return label, "OTH"


def second_of(ev, tl):
    """The second an event belongs to. A faceoff starts play, so it takes the players who start the shift
    at that instant; anything during or ending play takes the second just before it."""
    p, t = ev["period"], ev["t"]
    if p not in tl["state"] or t is None:
        return None
    n = len(tl["state"][p])
    s = t if ev["kind"] == "faceoff" else t - 1
    return min(max(s, 0), n - 1)


# ----------------------------------------------------------------------------
# Expected goals: features (shared with xg/train_xg.py) and the frozen model
# ----------------------------------------------------------------------------

def shot_geometry(x, y):
    """Distance (ft) and angle (degrees off the centre line, 0-180) to the net at (89, 0)."""
    dx = GOAL_X - x
    dist = math.hypot(dx, y)
    angle = math.degrees(math.atan2(abs(y), dx))
    return dist, angle


def shot_features(ev, prev, home, en):
    """Model inputs for one shot. `prev` is the previous event in the same period (or None)."""
    is_home = ev["team"] == home
    x, y = to_attack_right(ev.get("rx"), ev.get("ry"), is_home)
    mirrored = False
    if x is not None and x < 0 and not en:
        # A shot recorded in the shooter's own half with a goalie in net is a near-net shot the scorer
        # logged at the wrong end (about 3% of shots; 10% of them are goals): turn it back around.
        x, y, mirrored = -x, -y, True
    f = {"x": x, "y": y, "mirrored": mirrored, "type": ev.get("shot_type") or "Default"}
    if x is not None:
        f["dist"], f["angle"] = shot_geometry(x, y)
    else:
        f["dist"] = f["angle"] = None
    dt = (ev["t"] - prev["t"]) if prev and prev.get("t") is not None and ev.get("t") is not None else None
    f["since"] = dt
    f["rebound"] = bool(prev and dt is not None and dt <= 3 and prev["kind"] == "shot" and prev.get("team") == ev["team"])
    rush = False
    if prev and dt is not None and dt <= 4 and prev.get("rx") is not None and prev["kind"] in ("faceoff", "hit", "shot", "blocked_shot", "goalie_change"):
        px, _ = to_attack_right(prev["rx"], prev["ry"], is_home)
        rush = px is not None and px < 25.0  # previous play outside the attacking zone moments ago
    f["rush"] = rush
    return f


def load_model(path=MODEL_PATH):
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def design_row(f, strength_bucket, spec):
    """The model's inputs as {term: value}, from model.json's own feature definitions."""
    row = {}
    dist, angle = f["dist"], f["angle"]
    for term in spec["terms"]:
        name, kind = term["name"], term["kind"]
        if kind == "spline":
            v = dist if term["var"] == "dist" else angle
            v = min(max(v, term["lo"]), term["hi"])
            knots = term["knots"]
            # natural cubic spline basis (truncated power form, as in Harrell's rcspline)
            k = len(knots)
            tk, tk1 = knots[-1], knots[-2]
            norm = (tk - knots[0]) ** 2
            def tp(u):
                return max(u, 0.0) ** 3
            basis = [v]
            for j in range(k - 2):
                tj = knots[j]
                basis.append((tp(v - tj) - tp(v - tk1) * (tk - tj) / (tk - tk1) + tp(v - tk) * (tk1 - tj) / (tk - tk1)) / norm)
            row[name] = basis[term["index"]]
        elif kind == "level":
            src = {"type": f["type"], "strength": strength_bucket}[term["var"]]
            row[name] = 1.0 if src == term["level"] else 0.0
        elif kind == "flag":
            row[name] = 1.0 if f[term["var"]] else 0.0
        elif kind == "since_log":
            s = f["since"] if f["since"] is not None else term["fill"]
            row[name] = math.log1p(min(max(s, 0), term["cap"]))
    return row


def xg_value(model, f, strength_bucket):
    """Probability that an unblocked shot is a goal, or None when the model does not apply (no location,
    an empty net, a blocked shot)."""
    if model is None or f["dist"] is None or strength_bucket == "EN":
        return None
    row = design_row(f, strength_bucket, model["spec"])
    z = model["intercept"] + sum(model["coef"][k] * v for k, v in row.items())
    return 1.0 / (1.0 + math.exp(-z))


# ----------------------------------------------------------------------------
# One game -> shots, on-ice rows, team rows, line seconds
# ----------------------------------------------------------------------------

def label_bucket(own, opp, own_en, opp_en):
    """Strength label and bucket from one team's side, from its and the other team's skater counts."""
    label = f"{own}v{opp}"
    if own_en or opp_en:
        return label, "EN"
    if own == opp == 5:
        return label, "5v5"
    if own > opp:
        return label, "PP"
    if own < opp:
        return label, "PK"
    return label, "OTH"


def league_flag(own, opp, own_en, opp_en):
    """The league's own flag for a goal scored at this strength: EN only for a goal into an empty net; a
    goal scored with the scorer's own goalie pulled counts by the skaters other than the extra attacker."""
    if opp_en:
        return "EN"
    own -= 1 if own_en else 0
    return "PP" if own > opp else "PK" if own < opp else "EVEN"


def units_of(players, skaters):
    """A 5-on-5 forward trio and defence pair, when exactly three forwards / two defenders are on."""
    fwd = tuple(sorted(x for x in skaters if players.get(x, {}).get("group") == "F"))
    dmen = tuple(sorted(x for x in skaters if players.get(x, {}).get("group") == "D"))
    return [(u, k) for u, k in (("F", fwd), ("D", dmen)) if (u == "F" and len(k) == 3) or (u == "D" and len(k) == 2)]


def goal_states(g, tl):
    """For each goal: who was on the ice and at what strength. The goal's own plus and minus lists are the
    league's record of the skaters on the ice for it; where a list is missing, the shift chart stands in."""
    home, away = g["home"], g["away"]
    goalies = g["goalies"][home] | g["goalies"][away]
    out = {}
    for ev in g["events"]:
        if ev["kind"] != "goal" or ev.get("ps") or ev["team"] not in (home, away):
            continue
        s = second_of(ev, tl)
        if s is None:
            continue
        p = ev["period"]
        opp = away if ev["team"] == home else home
        on_h, on_a = tl["on"][p]
        st = tl["state"][p][s]
        plus = {x for x in ev.get("plus") or [] if x is not None and x not in goalies}
        minus = {x for x in ev.get("minus") or [] if x is not None and x not in goalies}
        shift_own = {x for x in (on_h[s] if ev["team"] == home else on_a[s]) if x not in goalies}
        shift_opp = {x for x in (on_a[s] if ev["team"] == home else on_h[s]) if x not in goalies}
        own_on, opp_on = plus or shift_own, minus or shift_opp
        own_en, opp_en = (st[2], st[3]) if ev["team"] == home else (st[3], st[2])
        opp_en = opp_en or bool(ev.get("en"))
        if plus and minus:
            own_en = own_en or len(plus) >= 6
            opp_en = opp_en or len(minus) >= 6
            label, bucket = label_bucket(len(plus), len(minus), own_en, opp_en)
        else:
            label, bucket = strength_for(st, ev["team"], home)
            if opp_en:
                bucket = "EN"
        out[ev["i"]] = {"ev": ev, "s": s, "own": own_on, "opp": opp_on, "opp_team": opp, "label": label,
                        "bucket": bucket, "opp_en": opp_en, "own_en": own_en, "shift_own": shift_own, "plus": plus}
    return out


def game_rows(g, tl, model, season):
    """One game's rows: every shot attempt with its xG and strength, each skater's and team's on-ice
    counts and ice time by strength, and seconds and counts for each 5-on-5 forward trio and pair."""
    home, away = g["home"], g["away"]
    gid = g["gameId"]
    goalies = g["goalies"][home] | g["goalies"][away]
    players = g["players"]
    out = {"shots": [], "onice": {}, "team": {}, "lines": {}, "goal_onice": []}

    def onice(pid, tm, bucket):
        r = out["onice"].get((pid, bucket))
        if r is None:
            r = out["onice"][(pid, bucket)] = {"playerId": pid, "gameId": gid, "teamId": tm, "strength": bucket, "toi": 0,
                                               "sogF": 0, "sogA": 0, "blkF": 0, "blkA": 0, "gF": 0, "gA": 0, "xgF": 0.0, "xgA": 0.0,
                                               "iSog": 0, "iBlk": 0, "iG": 0, "iA1": 0, "iA2": 0, "iXg": 0.0}
        return r

    def team_row(tm, bucket):
        r = out["team"].get((tm, bucket))
        if r is None:
            r = out["team"][(tm, bucket)] = {"teamId": tm, "gameId": gid, "strength": bucket, "toi": 0, "sogF": 0, "sogA": 0,
                                             "blkF": 0, "blkA": 0, "gF": 0, "gA": 0, "xgF": 0.0, "xgA": 0.0}
        return r

    def line(tm, unit, key):
        return out["lines"].setdefault((tm, unit, key), {"toi": 0, "ev": []})

    # Ice time by strength, for skaters, teams and 5-on-5 units.
    for p, states in tl["state"].items():
        on_h, on_a = tl["on"][p]
        for s, st in enumerate(states):
            for tm, on in ((home, on_h[s]), (away, on_a[s])):
                _, bucket = strength_for(st, tm, home)
                team_row(tm, bucket)["toi"] += 1
                skaters = [x for x in on if x not in goalies]
                for pid in skaters:
                    onice(pid, tm, bucket)["toi"] += 1
                if bucket == "5v5":
                    for unit, key in units_of(players, skaters):
                        line(tm, unit, key)["toi"] += 1

    goals = goal_states(g, tl)
    goal_for_shot = {}
    pending = sorted(goals.values(), key=lambda x: x["ev"]["i"])
    for e in g["events"]:
        if e["kind"] == "shot" and e.get("goal"):
            for gs in pending:
                ge = gs["ev"]
                if ge["team"] == e["team"] and ge["period"] == e["period"] and ge["t"] == e["t"] and ge["i"] not in goal_for_shot.values():
                    goal_for_shot[e["i"]] = ge["i"]
                    break

    def credit(tm, opp, own_on, opp_on, bucket, what, xg, skaters_only=True):
        for team, on, side in ((tm, own_on, "F"), (opp, opp_on, "A")):
            tr = team_row(team, bucket)
            tr[what + side] += 1
            if what == "sog":
                tr["xg" + side] += xg or 0.0
            for pid in on:
                if pid in goalies:
                    continue
                r = onice(pid, team, bucket)
                r[what + side] += 1
                if what == "sog":
                    r["xg" + side] += xg or 0.0
            if bucket == "5v5":
                for unit, key in units_of(players, [x for x in on if x not in goalies]):
                    ln = out["lines"].get((team, unit, key))
                    if ln is not None:
                        ln["ev"].append((side, what, xg or 0.0))

    # Shots on goal (goals included) and blocked attempts. Missed shots are not in the feed.
    prev_by_period = {}
    for e in g["events"]:
        if e["kind"] in ("shootout", "penaltyshot") or e["period"] is None:
            continue
        p = e["period"]
        prev = prev_by_period.get(p)
        prev_by_period[p] = e
        if e["kind"] not in ("shot", "blocked_shot") or e.get("team") not in (home, away):
            continue
        s = second_of(e, tl)
        if s is None:
            continue
        opp = away if e["team"] == home else home
        gs = goals.get(goal_for_shot.get(e["i"]))
        if gs:
            label, bucket, en = gs["label"], gs["bucket"], gs["opp_en"]
            own_on, opp_on = gs["own"], gs["opp"]
        else:
            st = tl["state"][p][s]
            label, bucket = strength_for(st, e["team"], home)
            en = st[3] if e["team"] == home else st[2]
            on_h, on_a = tl["on"][p]
            own_on = on_h[s] if e["team"] == home else on_a[s]
            opp_on = on_a[s] if e["team"] == home else on_h[s]
        f = shot_features(e, prev, home, en)
        blocked = e["kind"] == "blocked_shot"
        xg = None if blocked else xg_value(model, f, bucket)
        out["shots"].append({
            "gameId": gid, "season": season, "period": p, "t": e["t"], "teamId": e["team"], "oppId": opp,
            "shooterId": e.get("player"), "goalieId": None if en or blocked else e.get("goalie"),
            "x": None if f["x"] is None else round(f["x"], 1), "y": None if f["y"] is None else round(f["y"], 1),
            "dist": None if f["dist"] is None else round(f["dist"], 1), "angle": None if f["angle"] is None else round(f["angle"], 1),
            "type": f["type"], "event": "block" if blocked else ("goal" if e.get("goal") else "shot"),
            "goal": 1 if e.get("goal") else 0, "strength": label, "bucket": bucket,
            "rebound": 1 if f["rebound"] else 0, "rush": 1 if f["rush"] else 0, "since": f["since"],
            "mirrored": 1 if f["mirrored"] else 0, "xg": None if xg is None else round(xg, 4)})
        credit(e["team"], opp, own_on, opp_on, bucket, "blk" if blocked else "sog", xg)
        if e.get("player") is not None:
            r = onice(e["player"], e["team"], bucket)
            if blocked:
                r["iBlk"] += 1
            else:
                r["iSog"] += 1
                r["iXg"] += xg or 0.0

    # Goals: on-ice, scoring, and a check of the shift chart against the goal's plus list.
    for gs in goals.values():
        ge = gs["ev"]
        credit(ge["team"], gs["opp_team"], gs["own"], gs["opp"], gs["bucket"], "g", 0.0)
        if ge.get("player") is not None:
            onice(ge["player"], ge["team"], gs["bucket"])["iG"] += 1
        for key in ("a1", "a2"):
            if ge.get(key) is not None:
                onice(ge[key], ge["team"], gs["bucket"])["iA" + key[1]] += 1
        if gs["plus"]:
            out["goal_onice"].append((len(gs["plus"] & gs["shift_own"]), len(gs["plus"]), len(gs["shift_own"])))
        hs, as_, hen, aen = tl["state"][ge["period"]][gs["s"]]
        own, opp, own_en, opp_en = (hs, as_, hen, aen) if ge["team"] == home else (as_, hs, aen, hen)
        u_own, u_opp = (int(x) for x in gs["label"].split("v"))
        out.setdefault("goal_flags", []).append((league_flag(u_own, u_opp, gs["own_en"], gs["opp_en"]),
                                                 league_flag(own, opp, own_en, opp_en),
                                                 "EN" if ge.get("en") else "PP" if ge.get("pp") else "PK" if ge.get("sh") else "EVEN"))
    return out


# ----------------------------------------------------------------------------
# A season
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------------
# Reconciliation checks: each takes what build_season gathered and returns
# {check, ok, detail} (or None when there is nothing to check)
# ----------------------------------------------------------------------------

def game_recon(g, home_goals, away_goals, decision):
    """One finished game's reconciliation material: its goals in the play-by-play against the final score,
    its shots by period against the box score's, each skater's shift time against the official TOI, and
    each player's goals and assists credited in the play-by-play."""
    home, away = g["home"], g["away"]
    by_team, points = {home: 0, away: 0}, {}
    for e in g["events"]:
        if e["kind"] == "goal" and e["team"] in by_team:
            by_team[e["team"]] += 1
            for key, idx in (("player", 0), ("a1", 1), ("a2", 1)):
                if e.get(key) is not None:
                    points.setdefault(e[key], [0, 0])[idx] += 1
    exp_h, exp_a = by_team[home], by_team[away]
    if decision == "SO" and home_goals is not None and away_goals is not None:
        if home_goals > away_goals:  # the shootout winner is credited one goal in the final score
            exp_h += 1
        else:
            exp_a += 1
    score = None
    if (exp_h, exp_a) != (home_goals, away_goals):
        score = f"game {g['gameId']}: pbp {exp_h}-{exp_a}, final {home_goals}-{away_goals}"
    periods = []
    for per, official in sorted(g["period_shots"].items()):
        for tm in (home, away):
            mine = sum(1 for e in g["events"] if e["kind"] == "shot" and e["period"] == per and e["team"] == tm)
            if official.get(tm) is not None and mine != official[tm]:
                periods.append((g["gameId"], per, tm, mine, official[tm]))
    toi = []
    if g["has_shifts"]:
        for pid, p in g["players"].items():
            if p["group"] == "G" or p["toi"] is None:
                continue
            shift_s = sum(a - b for _, a, b in g["shifts"].get(pid, []))
            if p["toi"] > 0 or shift_s > 0:
                toi.append((abs(shift_s - p["toi"]), g["gameId"], pid, shift_s, p["toi"]))
    return {"score": score, "periods": periods, "toi": toi, "points": points}


def check_scores(score_mismatch, n_final):
    return {"check": "goals per game: play-by-play vs official final score", "ok": not score_mismatch,
            "detail": f"{n_final - len(score_mismatch)} of {n_final} games match" + (f"; {score_mismatch[:5]}" if score_mismatch else "")}


def check_points(official, pbp, goalie_ids=()):
    """official: {playerId: (goals, assists)} from the league's season stats; pbp: {playerId: [goals, assists]}
    summed from the play-by-play. A few cells may differ (the league revises credit after the game)."""
    cells = bad = 0
    worst = []
    for pid in sorted(set(official) | set(pbp), key=str):
        if pid in goalie_ids:
            continue
        mine, theirs = pbp.get(pid, [0, 0]), official.get(pid, (0, 0))
        for k, name in ((0, "G"), (1, "A")):
            cells += 1
            if mine[k] != theirs[k]:
                bad += 1
                worst.append(f"{pid} {name} pbp {mine[k]} vs official {theirs[k]}")
    tol = max(2, int(0.01 * cells))
    return {"check": "skater goals and assists: play-by-play sums vs official season stats", "ok": bad <= tol,
            "detail": f"{bad} of {cells} player-stat cells differ (tolerance {tol})" + (f"; e.g. {worst[:4]}" if worst else "")}


def check_toi(toi_diffs):
    """toi_diffs: [(abs gap in seconds, gameId, playerId, shift seconds, official seconds)]."""
    name = "shift TOI vs official TOI (per player per game)"
    if not toi_diffs:
        return {"check": name, "ok": True, "detail": "no finished games with shifts yet"}
    diffs = sorted(toi_diffs, reverse=True)
    big = [d for d in diffs if d[0] > 60]
    med = sorted(d[0] for d in diffs)[len(diffs) // 2]
    return {"check": name, "ok": len(big) <= max(3, int(0.005 * len(diffs))),
            "detail": f"median gap {med}s, max gap {diffs[0][0]}s (game {diffs[0][1]}, player {diffs[0][2]}); "
                      f"{len(big)} of {len(diffs)} player-games off by more than 60s"}


def check_period_shots(period_mismatch, n_final):
    n = len(period_mismatch)
    return {"check": "shots per team per period: play-by-play vs official shots by period",
            "ok": n <= max(2, int(0.01 * max(1, 2 * 3 * n_final))),
            "detail": f"{n} team-periods differ" + (f"; e.g. {period_mismatch[:4]}" if period_mismatch else "")}


def check_strength(goal_flags, need_share=0.95, min_goals=20):
    """goal_flags: [(flag from the strength used, flag from the timeline alone, the league's flag)], each
    EVEN, PP, PK or EN as league_flag gives it."""
    if not goal_flags:
        return None
    ok_tl = sum(1 for _, tlf, truth in goal_flags if tlf == truth)
    ok_used = sum(1 for used, _, truth in goal_flags if used == truth)
    share = ok_tl / len(goal_flags)
    return {"check": "strength state machine vs the league's own PP/SH/empty-net flags on goals",
            "ok": share >= need_share or len(goal_flags) < min_goals,
            "detail": f"penalty record + goalie log right on {ok_tl} of {len(goal_flags)} goals ({100 * share:.1f}%, needs "
                      f"{100 * need_share:.0f}% once there are {min_goals}); with each goal's own on-ice lists {ok_used} of {len(goal_flags)}"}


def info_shift_agreement(diag):
    if not diag["seconds"]:
        return None
    return {"check": "skater counts in the shift chart agree with the strength state (information)", "ok": True,
            "detail": f"{100 * diag['agree'] / diag['seconds']:.1f}% of {diag['seconds']} game-seconds "
                      "(the gaps are a few seconds long, at on-the-fly changes)"}


def info_plus_lists(goal_onice):
    if not goal_onice:
        return None
    hit, tot = sum(a for a, _, _ in goal_onice), sum(b for _, b, _ in goal_onice)
    return {"check": "on-ice skaters at even-strength goals: shifts vs the feed's plus list (information)", "ok": True,
            "detail": f"{100 * hit / tot:.1f}% of {tot} plus-list skaters found on ice in the shifts"}


def info_no_shifts(no_shifts):
    if not no_shifts:
        return None
    return {"check": "games without shift data (information)", "ok": True, "detail": str(no_shifts)}


def check_xg_sum(shots, model, season):
    """One season's summed xG against its goals, on the shots the model scores (information: a single
    season's shooting runs a few percent hot or cold; the pooled check in main() is the hard one)."""
    xs = [s for s in shots if s["xg"] is not None]
    if not xs:
        return None
    sx, sg = sum(s["xg"] for s in xs), sum(s["goal"] for s in xs)
    trained = model is not None and season in (model.get("training_seasons") or [])
    return {"check": "sum of xG vs goals on the same shots (information; " + ("a training season" if trained else "not a training season") + ")",
            "ok": True, "detail": f"xG {sx:.1f}, goals {sg}, ratio {sx / sg if sg else float('nan'):.3f} over {len(xs)} shots"}


def check_xg_pooled(shots, model, seasons_built, tolerance=0.02):
    """Summed xG against goals over all the model's training seasons together. A logistic regression with an
    intercept matches the two exactly on its own training shots, so a gap means the build computes a feature
    differently from xg/train_xg.py. Checked only when the run builds every training season."""
    training = (model or {}).get("training_seasons") or []
    if not training or not set(training) <= set(seasons_built):
        return None
    tr = [s for s in shots if s["xg"] is not None and s["season"] in training]
    sx, sg = sum(s["xg"] for s in tr), sum(s["goal"] for s in tr)
    ok = sg > 0 and abs(sx / sg - 1) <= tolerance
    return {"season": "training seasons", "check": "league-wide sum of xG vs goals over the model's training seasons",
            "ok": ok, "detail": f"xG {sx:.1f} vs goals {sg} over {len(tr)} shots (ratio {sx / sg if sg else float('nan'):.3f}, tolerance {100 * tolerance:.0f}%)"}


def build_season(client, cache_dir, seasons, season, model, team_code, recon, with_roster):
    sid = seasons[season]["id"]
    label = season_label(season)
    teams = fetch_teams(client, sid)
    by_code = {t["code"]: t for t in teams.values()}
    sched = fetch_schedule(client, sid)
    standings_raw = fetch_standings(client, sid)
    skaters_raw = fetch_players(client, sid, "skaters")
    goalies_raw = fetch_players(client, sid, "goalies")
    final = [g for g in sched if g.get("final") == "1"]
    print(f"{label}: {len(sched)} games scheduled, {len(final)} final, {len(teams)} teams", flush=True)

    stats = {"cached": 0, "fetched": 0, "revised": 0, "corrupt": 0}
    games, shots, onice, team_games, lines = [], [], [], [], {}
    pbp_goals = {}  # playerId -> [g, a]
    toi_diffs, period_mismatch, score_mismatch, goal_onice = [], [], [], []
    diag = {"seconds": 0, "agree": 0}
    goal_flags = []
    players_seen = {}
    no_shifts = []
    all_goalies = set()
    for sg in sorted(sched, key=lambda x: (x.get("date_played") or "", int(x["id"]))):
        status = "final" if sg.get("final") == "1" else ("live" if sg.get("started") == "1" else "scheduled")
        home, away = int(sg["home_team"]), int(sg["visiting_team"])
        row = {"gameId": int(sg["id"]), "season": season, "date": sg.get("date_played"),
               "start": sg.get("GameDateISO8601"), "homeId": home, "awayId": away,
               "home": teams.get(home, {}).get("code"), "away": teams.get(away, {}).get("code"),
               "status": status, "homeGoals": None, "awayGoals": None, "decision": None,
               "homeShots": None, "awayShots": None, "homePPG": None, "homePPO": None, "awayPPG": None, "awayPPO": None,
               "hasShifts": None}
        if status == "final":
            row["homeGoals"], row["awayGoals"] = as_id(sg.get("home_goal_count")), as_id(sg.get("visiting_goal_count"))
            so = sg.get("shootout") not in (None, "", "0")
            row["decision"] = "SO" if so else ("OT" if sg.get("overtime") not in (None, "", "0") else "REG")
            entry = cached_game(client, cache_dir, sid, sg, stats)
            g = parse_game(entry, sg)
            if not g["events"]:
                raise FeedError(f"game {sg['id']} is final but its play-by-play is empty")
            tl = build_timeline(g)
            all_goalies |= g["goalies"][home] | g["goalies"][away]
            for k in diag:
                diag[k] += tl["diag"][k]
            rows = game_rows(g, tl, model, season)
            row["hasShifts"] = 1 if g["has_shifts"] else 0
            if not g["has_shifts"]:
                no_shifts.append(g["gameId"])
            hb, ab = g["team_box"].get(home, {}), g["team_box"].get(away, {})
            row.update(homeShots=as_id(hb.get("shots")), awayShots=as_id(ab.get("shots")),
                       homePPG=as_id(hb.get("powerPlayGoals")), homePPO=as_id(hb.get("powerPlayOpportunities")),
                       awayPPG=as_id(ab.get("powerPlayGoals")), awayPPO=as_id(ab.get("powerPlayOpportunities")))
            for r in rows["shots"]:
                shots.append(r)
            for r in rows["onice"].values():
                r["season"] = season
                r["xgF"], r["xgA"], r["iXg"] = round(r["xgF"], 4), round(r["xgA"], 4), round(r["iXg"], 4)
                onice.append(r)
            for r in rows["team"].values():
                r["season"] = season
                r["xgF"], r["xgA"] = round(r["xgF"], 4), round(r["xgA"], 4)
                team_games.append(r)
            for (tm, unit, key), ln in rows["lines"].items():
                agg = lines.setdefault((tm, unit, key), {"toi": 0, "games": set(), "sogF": 0, "sogA": 0, "blkF": 0, "blkA": 0,
                                                         "gF": 0, "gA": 0, "xgF": 0.0, "xgA": 0.0})
                agg["toi"] += ln["toi"]
                agg["games"].add(g["gameId"])
                for side, what, xg in ln["ev"]:
                    agg[what + side] += 1
                    agg["xg" + side] += xg
            for pid, p in g["players"].items():  # goalies too, who may have no shifts, for the history file's names
                players_seen.setdefault(pid, {"name": p["name"], "pos": p["pos"], "group": p["group"], "teams": set()})["teams"].add(p["team"])
            # --- reconciliation material ---
            m = game_recon(g, row["homeGoals"], row["awayGoals"], row["decision"])
            if m["score"]:
                score_mismatch.append(m["score"])
            period_mismatch.extend(m["periods"])
            toi_diffs.extend(m["toi"])
            for pid, (gg, aa) in m["points"].items():
                tot = pbp_goals.setdefault(pid, [0, 0])
                tot[0] += gg
                tot[1] += aa
            goal_onice.extend(rows["goal_onice"])
            goal_flags.extend(rows.get("goal_flags", []))
        games.append(row)

    # Lines: forward trios and defence pairs with enough 5-on-5 time together.
    line_rows = []
    for (tm, unit, key), a in lines.items():
        if a["toi"] < recon["min_line_toi"]:
            continue
        line_rows.append({"season": season, "teamId": tm, "unit": unit, "players": "-".join(str(x) for x in key),
                          "names": " – ".join(players_seen.get(x, {}).get("name", str(x)) for x in key),
                          "games": len(a["games"]), "toi": a["toi"], "sogF": a["sogF"], "sogA": a["sogA"],
                          "blkF": a["blkF"], "blkA": a["blkA"], "gF": a["gF"], "gA": a["gA"],
                          "xgF": round(a["xgF"], 4), "xgA": round(a["xgA"], 4)})
    line_rows.sort(key=lambda r: (r["teamId"], r["unit"], -r["toi"]))

    # Official tables.
    standings = []
    for r in standings_raw:
        code = strip_code(r.get("team_code"))
        t = by_code.get(code, {})
        standings.append({"season": season, "teamId": t.get("teamId"), "team": code, "name": t.get("name") or strip_code(r.get("name")),
                          "gp": num(r.get("games_played")), "rw": num(r.get("regulation_wins")), "nrw": num(r.get("non_reg_wins")),
                          "nrl": num(r.get("non_reg_losses")), "l": num(r.get("losses")), "points": num(r.get("points")),
                          "gf": num(r.get("goals_for")), "ga": num(r.get("goals_against")), "rank": num(r.get("overall_rank") or r.get("rank")),
                          "remaining": num(r.get("games_remaining")), "streak": r.get("streak_wl") or None})
    skaters = [{"season": season, "playerId": as_id(r.get("player_id")), "name": r.get("name"), "team": strip_code(r.get("team_code")),
                "teamId": by_code.get(strip_code(r.get("team_code")), {}).get("teamId"), "pos": r.get("position"),
                "gp": num(r.get("games_played")), "g": num(r.get("goals")), "a": num(r.get("assists")), "pts": num(r.get("points")),
                "shots": num(r.get("shots")), "ppg": num(r.get("power_play_goals")), "ppa": num(r.get("power_play_assists")),
                "shg": num(r.get("short_handed_goals")), "pim": num(r.get("penalty_minutes")), "plusMinus": num(r.get("plus_minus")),
                "rookie": num(r.get("rookie"))} for r in skaters_raw]
    goalies = [{"season": season, "playerId": as_id(r.get("player_id")), "name": r.get("name"), "team": strip_code(r.get("team_code")),
                "teamId": by_code.get(strip_code(r.get("team_code")), {}).get("teamId"), "gp": num(r.get("games_played")),
                "minutes": num((mmss(r.get("minutes_played")) or 0) / 60.0), "sa": num(r.get("shots")), "ga": num(r.get("goals_against")),
                "svPct": num(r.get("save_percentage")), "gaa": num(r.get("goals_against_average")), "w": num(r.get("wins")),
                "l": num(r.get("losses")), "so": num(r.get("shutouts"))} for r in goalies_raw]

    roster = []
    if with_roster:
        for tm in sorted(teams):
            for r in fetch_roster(client, sid, tm):
                pid = as_id(r.get("player_id"))
                if pid is None:
                    continue
                roster.append({"season": season, "teamId": tm, "team": teams[tm]["code"], "playerId": pid, "name": r.get("name"),
                               "pos": r.get("position"), "group": pos_group(r.get("position")), "shoots": r.get("shoots") or None,
                               "jersey": as_id(r.get("tp_jersey_number"))})
        need(any(r["team"] == team_code for r in roster), f"no roster rows for {team_code}")

    # --- reconciliation for this season ---
    off = {r["playerId"]: (r["g"] or 0, r["a"] or 0) for r in skaters if r["playerId"] is not None}
    goalie_ids = all_goalies | {pid for pid, p in players_seen.items() if p.get("group") == "G"}
    checks = recon["checks"]
    for c in (check_scores(score_mismatch, len(final)),
              check_points(off, pbp_goals, goalie_ids),
              check_toi(toi_diffs),
              check_period_shots(period_mismatch, len(final)),
              check_strength(goal_flags),
              info_shift_agreement(diag),
              info_plus_lists(goal_onice),
              info_no_shifts(no_shifts),
              check_xg_sum(shots, model, season)):
        if c is not None:
            c["season"] = label
            checks.append(c)
    n_final = len(final)
    if n_final and not shots:
        raise FeedError(f"{label}: {n_final} final games but no shots parsed")
    print(f"{label}: games cached {stats['cached']}, fetched {stats['fetched']}, revised {stats['revised']}; "
          f"{client.calls} requests so far", flush=True)

    through = max((g["date"] for g in games if g["status"] == "final"), default=None)
    out = {"games": games, "standings": standings, "skaters": skaters, "goalies": goalies, "shots": shots,
           "onice": onice, "teamGames": team_games, "lines": line_rows}
    if with_roster:
        out["roster"] = roster
    return out, through, players_seen, teams


def history_rows(onice, players, teams_by_season, shots=()):
    """One row per player per season per team: games, all-situation ice time and scoring from the
    play-by-play, and 5-on-5 on-ice counts; for goalies, the shots on goal, goals and xG they faced (shots
    with a location, not into an empty net). Built from past seasons for the 'Before San Jose' panel."""
    rows = []
    gagg = {}
    for s in shots:
        if s["event"] == "block" or s["goalieId"] is None or s["xg"] is None:
            continue
        a = gagg.setdefault((s["goalieId"], s["season"], s["oppId"]), {"games": set(), "sa": 0, "ga": 0, "xga": 0.0})
        a["games"].add(s["gameId"])
        a["sa"] += 1
        a["ga"] += s["goal"]
        a["xga"] += s["xg"]
    for (pid, season, tm), a in sorted(gagg.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        p = players.get(pid, {})
        rows.append({"playerId": pid, "name": p.get("name"), "pos": "G", "group": "G", "season": season, "teamId": tm,
                     "team": teams_by_season.get(season, {}).get(tm, {}).get("code"), "gp": len(a["games"]),
                     "sa": a["sa"], "ga": a["ga"], "xga": round(a["xga"], 4)})
    agg = {}
    for r in onice:
        key = (r["playerId"], r["season"], r["teamId"])
        a = agg.setdefault(key, {"games": set(), "toi": 0, "iG": 0, "iA1": 0, "iA2": 0, "iSog": 0, "iBlk": 0, "iXg": 0.0,
                                 "toi5": 0, "sogF5": 0, "sogA5": 0, "blkF5": 0, "blkA5": 0, "gF5": 0, "gA5": 0, "xgF5": 0.0, "xgA5": 0.0})
        a["games"].add(r["gameId"])
        a["toi"] += r["toi"]
        for k in ("iG", "iA1", "iA2", "iSog", "iBlk", "iXg"):
            a[k] += r[k]
        if r["strength"] == "5v5":
            a["toi5"] += r["toi"]
            for k in ("sogF", "sogA", "blkF", "blkA", "gF", "gA", "xgF", "xgA"):
                a[k + "5"] += r[k]
    for (pid, season, tm), a in sorted(agg.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        p = players.get(pid, {})
        if p.get("group") == "G":
            continue
        rows.append({"playerId": pid, "name": p.get("name"), "pos": p.get("pos"), "group": p.get("group"), "season": season,
                     "teamId": tm, "team": teams_by_season.get(season, {}).get(tm, {}).get("code"), "gp": len(a["games"]),
                     "toi": a["toi"], "g": a["iG"], "a": a["iA1"] + a["iA2"], "pts": a["iG"] + a["iA1"] + a["iA2"],
                     "iSog": a["iSog"], "iBlk": a["iBlk"], "iXg": round(a["iXg"], 4),
                     **{k: (round(v, 4) if isinstance(v, float) else v) for k, v in a.items() if k.endswith("5")}})
    return rows


# ----------------------------------------------------------------------------
# Main
# ----------------------------------------------------------------------------

def main():
    args = sys.argv[1:]
    opts = {"--suffix": "", "--cache": os.path.join(os.path.expanduser("~"), ".cache", "pwhl-sea-lions"),
            "--team": "SJ", "--min-line-toi": "5", "--pause": "1.0"}
    flags = set()
    for name in list(opts):
        if name in args:
            i = args.index(name)
            opts[name] = args[i + 1]
            del args[i:i + 2]
    for name in ("--print-season", "--no-recon-fail"):
        if name in args:
            flags.add(name)
            args.remove(name)
    client = Client(pause=float(opts["--pause"]))
    try:
        seasons = season_table(client)
    except FeedError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1
    current = default_season(seasons)
    if "--print-season" in flags:
        print(current)
        return 0
    if not args:
        print(__doc__, file=sys.stderr)
        return 1
    out_dir = args[0]
    wanted = [int(s) for s in args[1:]] or [current]
    for s in wanted:
        if s not in seasons:
            print(f"ERROR: no PWHL regular season starting in {s}; the feed lists {sorted(seasons)}", file=sys.stderr)
            return 1
    suffix = opts["--suffix"]
    model = load_model()
    if model is None:
        print("WARNING: xg/model.json not found; xG is left blank", file=sys.stderr)
    recon = {"checks": [], "min_line_toi": int(float(opts["--min-line-toi"]) * 60)}
    combined, throughs, players, teams_by_season = {}, [], {}, {}
    try:
        for season in wanted:
            rows, through, seen, teams = build_season(client, opts["--cache"], seasons, season, model, opts["--team"], recon,
                                                      with_roster=(not suffix and season == current))
            teams_by_season[season] = teams
            for pid, p in seen.items():
                players.setdefault(pid, p)
            throughs.append(f"{season_label(season)}: {through or 'no games yet'}")
            for name, part in rows.items():
                combined.setdefault(name, []).extend(part)
    except FeedError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1
    if suffix:
        combined["history"] = history_rows(combined.get("onice", []), players, teams_by_season, combined.get("shots", []))
    pooled = check_xg_pooled(combined.get("shots", []), model, wanted)
    if pooled is not None:
        recon["checks"].append(pooled)
    failed = [c for c in recon["checks"] if not c["ok"]]
    print("Reconciliation:")
    for c in recon["checks"]:
        print(f"  [{'ok' if c['ok'] else 'FAIL'}] {c['season']}: {c['check']}: {c['detail']}")
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, f"reconciliation{suffix}.txt"), "w", encoding="utf-8") as f:
        for c in recon["checks"]:
            f.write(f"[{'ok' if c['ok'] else 'FAIL'}] {c['season']}: {c['check']}: {c['detail']}\n")
    if failed and "--no-recon-fail" not in flags:
        print(f"ERROR: {len(failed)} reconciliation check(s) failed; no data files written", file=sys.stderr)
        return 2

    code = open(os.path.abspath(__file__), encoding="utf-8").read()
    model_text = open(MODEL_PATH, encoding="utf-8").read() if os.path.exists(MODEL_PATH) else ""
    feeds = {
        "games": ["schedule", "pbp", "box"], "standings": ["standings"], "skaters": ["skaters"], "goalies": ["goalies"],
        "shots": ["pbp", "shifts", "box"], "onice": ["pbp", "shifts", "box"], "teamGames": ["pbp", "shifts", "box"],
        "lines": ["pbp", "shifts", "box"], "roster": ["roster"], "history": ["pbp", "shifts", "box"],
    }
    seasons_text = ", ".join(f"{season_label(s)} (HockeyTech season_id {seasons[s]['id']})" for s in wanted)
    for name, rows in combined.items():
        columns = list(COLUMNS.get(name, []))
        for row in rows:
            for c in row:
                if c not in columns:
                    columns.append(c)
        meta = [
            {"label": "build_pwhl.py", "value": code, "type": "code", "lang": "python"},
            {"label": "Input", "value": "; ".join(f"{BASE}?{INPUT_TEMPLATES[k]}" for k in feeds[name])},
            {"label": "Seasons", "value": seasons_text},
            {"label": "Games through", "value": "; ".join(throughs)},
            {"label": "Reconciliation", "value": "\n".join(f"[{'ok' if c['ok'] else 'FAIL'}] {c['season']}: {c['check']}: {c['detail']}" for c in recon["checks"])},
        ]
        if name in ("shots", "onice", "teamGames", "lines", "history") and model_text:
            meta.append({"label": "xg/model.json", "value": model_text, "type": "code", "lang": "json"})
        payload = {"columns": columns, "rows": [[row.get(c) for c in columns] for row in rows], "meta": meta}
        with open(os.path.join(out_dir, f"{name}{suffix if name != 'history' else ''}.json"), "w", encoding="utf-8") as f:
            json.dump(payload, f, separators=(",", ":"), ensure_ascii=False)
        print(f"{name}{suffix if name != 'history' else ''}: {len(rows)} rows")
    print("Games through: " + "; ".join(throughs))
    print(f"HockeyTech requests this run: {client.calls}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
