"""Build the San Jose Sharks dashboard data files from MoneyPuck.

Downloads MoneyPuck's season-summary and game-by-game CSVs, keeps the
Sharks' rows (plus league-wide 5-on-5 team and skater tables for ranks and
percentiles, and each Sharks skater's game log), adds the NHL's official
team summary, each team's NHL EDGE zone time and each Sharks skater's NHL
EDGE tracking numbers (with every NHL skater's EDGE burst count, to rank
bursts per 60 against the league), each Sharks skater's, line's and
pairing's 5-on-5 time against opponents' top, middle and depth lines (quality of
competition, from both teams' NHL shift charts), keeps only
the columns the dashboard reads, and writes one JSON file per dataset. It filters and renames nothing else: every
number is MoneyPuck's own count, so the dashboard's percentages and rates
can be traced back to these rows.

Usage: python3 build_data.py OUT_DIR [SEASON ...] [--suffix NAME] [--only NAME[,NAME]]
SEASON is MoneyPuck's start year (2026 = the 2026-27 season). Left out, it is
the season under way: this year from September on, otherwise last year. Give
several to build them into the same files; every row carries its season.
--suffix is added to each file name (the dashboard keeps past seasons in
files ending in "Archive"). --only builds just the named files among those that
come from the NHL's APIs alone (specialGames, standingsNow, schedule), without
downloading the MoneyPuck seasons.

Files are compact JSON: {"columns": [...], "rows": [[...], ...], "meta": [...]},
which the dashboard turns back into rows.
"""

import concurrent.futures
import csv
import datetime
import gzip
import hashlib
import io
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from html.parser import HTMLParser

TEAM = "SJS"
BASE = "https://moneypuck.com/moneypuck/playerData"

# MoneyPuck's adjusted counts, which the dashboard shows by default (its Adjusted/Raw switch picks):
# expected goals adjusted for flurries (rebound chains count once), score state and venue, and shot
# attempts adjusted for score and venue.
ON_ICE_ADJUSTED = [
    "OnIce_F_flurryScoreVenueAdjustedxGoals", "OnIce_A_flurryScoreVenueAdjustedxGoals",
    "OnIce_F_scoreAdjustedShotsAttempts", "OnIce_A_scoreAdjustedShotsAttempts",
    "OnIce_F_scoreAdjustedUnblockedShotAttempts", "OnIce_A_scoreAdjustedUnblockedShotAttempts",
]

SKATER_COLS = [
    "games_played", "icetime", "gameScore",
    "I_F_goals", "I_F_primaryAssists", "I_F_secondaryAssists", "I_F_points",
    "I_F_xGoals", "I_F_shotsOnGoal", "I_F_mediumDangerShots", "I_F_highDangerShots",
    "OnIce_F_shotAttempts", "OnIce_A_shotAttempts",
    "OnIce_F_unblockedShotAttempts", "OnIce_A_unblockedShotAttempts",
    "OnIce_F_shotsOnGoal", "OnIce_A_shotsOnGoal",
    "OnIce_F_goals", "OnIce_A_goals",
    "OnIce_F_xGoals", "OnIce_A_xGoals",
    "OnIce_F_mediumDangerShots", "OnIce_A_mediumDangerShots",
    "OnIce_F_highDangerShots", "OnIce_A_highDangerShots",
    "OffIce_F_xGoals", "OffIce_A_xGoals",
    "OffIce_F_shotAttempts", "OffIce_A_shotAttempts",
    *ON_ICE_ADJUSTED,
    "I_F_oZoneShiftStarts", "I_F_dZoneShiftStarts",
    "penalties", "penaltiesDrawn",
    "faceoffsWon", "faceoffsLost", "I_F_hits", "I_F_takeaways", "I_F_giveaways",
    "shotsBlockedByPlayer",
]
SITUATIONS = ("5on5", "all", "5on4", "4on5")
NHL_TEAM_FIELDS = [
    "gamesPlayed", "wins", "losses", "otLosses", "points", "pointPct",
    "powerPlayPct", "penaltyKillPct", "faceoffWinPct",
    "goalsForPerGame", "goalsAgainstPerGame", "shotsForPerGame", "shotsAgainstPerGame",
]
GOALIE_COLS = [
    "games_played", "icetime", "xGoals", "goals", "ongoal",
    "highDangerShots", "highDangerGoals", "highDangerxGoals",
]
TEAM_COLS = [
    "goalsFor", "goalsAgainst", "xGoalsFor", "xGoalsAgainst",
    "shotAttemptsFor", "shotAttemptsAgainst",
    "unblockedShotAttemptsFor", "unblockedShotAttemptsAgainst",
    "mediumDangerShotsFor", "mediumDangerShotsAgainst",
    "highDangerShotsFor", "highDangerShotsAgainst",
    "flurryScoreVenueAdjustedxGoalsFor", "flurryScoreVenueAdjustedxGoalsAgainst",
    "scoreAdjustedShotsAttemptsFor", "scoreAdjustedShotsAttemptsAgainst",
    "scoreAdjustedUnblockedShotAttemptsFor", "scoreAdjustedUnblockedShotAttemptsAgainst",
]


# Per-game and league-wide skater columns: only what the dashboard's metrics read.
GAME_COLS = [
    "icetime", "I_F_goals", "I_F_primaryAssists", "I_F_secondaryAssists", "I_F_points",
    "I_F_xGoals", "I_F_mediumDangerShots", "I_F_highDangerShots",
    "OnIce_F_shotAttempts", "OnIce_A_shotAttempts",
    "OnIce_F_unblockedShotAttempts", "OnIce_A_unblockedShotAttempts",
    "OnIce_F_shotsOnGoal", "OnIce_A_shotsOnGoal",
    "OnIce_F_goals", "OnIce_A_goals", "OnIce_F_xGoals", "OnIce_A_xGoals",
    "OnIce_F_mediumDangerShots", "OnIce_A_mediumDangerShots",
    "OnIce_F_highDangerShots", "OnIce_A_highDangerShots",
    "OffIce_F_xGoals", "OffIce_A_xGoals",
    *ON_ICE_ADJUSTED,
    "gameScore",  # whole-game Game Score (Dom Luszczyszyn's formula); the same on every situation row
]


def download(url, timeout, check, tries=4, raw=False):
    """GET url and return check(text) (check(bytes) if raw); retry when the transfer fails or check finds it cut short."""
    for attempt in range(tries):
        try:
            # Asking for gzip makes MoneyPuck's CSVs about six times smaller on the wire.
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (sharks-dashboard)",
                                                       "Accept-Encoding": "gzip"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = resp.read()
                if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
                    body = gzip.decompress(body)  # a cut-off transfer fails here and is retried
                return check(body if raw else body.decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 404:  # nothing there (e.g. a skater with no EDGE data): no point retrying
                raise
            err = e
        except Exception as e:  # dropped connections, short reads, truncated files
            err = e
        if attempt == tries - 1:
            raise IOError(f"download failed after {tries} tries: {url}: {err}")
        time.sleep(2 * (attempt + 1))


def complete_csv(text):
    # MoneyPuck sends no Content-Length, so a dropped connection can leave a partial file.
    # A whole file ends with a newline and its last row has every column.
    if not text.endswith("\n"):
        raise IOError("file cut off mid-line")
    rows = list(csv.DictReader(io.StringIO(text)))
    if rows and (None in rows[-1] or any(v is None for v in rows[-1].values())):
        raise IOError("last row incomplete")
    return rows


def fetch(url):
    return download(url, 120, complete_csv)


def fetch_json(url):
    return download(url, 60, json.loads)


# MoneyPuck's shot-by-shot file: every unblocked shot attempt (shot on goal, miss or goal) of the
# season, with its expected-goal value. The current and last season are on moneypuck.com; older
# seasons are zipped on MoneyPuck's download mirror.
SHOT_COLS = [
    "shotID", "game_id", "season", "isPlayoffGame", "teamCode", "homeTeamCode", "awayTeamCode", "isHomeTeam",
    "event", "xGoal", "goalieIdForShot", "homeSkatersOnIce", "awaySkatersOnIce", "homeEmptyNet", "awayEmptyNet",
    "period", "time", "arenaAdjustedXCord", "arenaAdjustedYCord", "shotType", "shooterPlayerId",
    "shooterName", "playerPositionThatDidEvent",
    "shotRebound", "lastEventCategory", "timeSinceLastEvent", "lastEventxCord_adjusted",
]


def shots_url(season):
    if int(season) >= 2025:
        return f"{BASE}/shots/shots_{season}.csv"
    return f"https://peter-tanner.com/moneypuck/downloads/shots_{season}.zip"


def read_shots(blob):
    """The shot file's rows (only SHOT_COLS), from its CSV or zipped CSV bytes; refuses a cut-off file."""
    if blob[:2] == b"PK":
        z = zipfile.ZipFile(io.BytesIO(blob))
        blob = z.read([n for n in z.namelist() if n.endswith(".csv")][0])
    text = blob.decode("utf-8")
    if not text.endswith("\n"):
        raise IOError("shot file cut off mid-line")
    reader = csv.reader(io.StringIO(text))
    header = next(reader)
    missing = [c for c in SHOT_COLS if c not in header]
    if missing:
        raise SystemExit(f"MoneyPuck shot columns missing: {missing}")
    idx = [header.index(c) for c in SHOT_COLS]
    rows = []
    for r in reader:
        if len(r) != len(header):
            raise IOError("shot file has a short row")
        rows.append({c: r[i] for c, i in zip(SHOT_COLS, idx)})
    return rows


def is5v5(s):
    return s["homeSkatersOnIce"] == "5" and s["awaySkatersOnIce"] == "5"


def is_home(s):
    return float(s["isHomeTeam"]) == 1  # written "1" in some seasons' files and "1.0" in others


def defending(s):
    return s["awayTeamCode"] if is_home(s) else s["homeTeamCode"]


def goalie_variance(shots):
    """Per goalie: the variance of goals allowed if every unblocked shot they faced went in with
    probability equal to its expected-goal value, sum of xG * (1 - xG). GSAx's luck band is
    +/- 1.645 * sqrt(this). Like MoneyPuck's season row, it covers every team the goalie played for."""
    var = {}
    for s in shots:
        if s["isPlayoffGame"] == "1" or not s["goalieIdForShot"] or s["goalieIdForShot"] == "0":
            continue
        gid = str(int(float(s["goalieIdForShot"])))
        p = float(s["xGoal"])
        for sit in ("all", "5on5") if is5v5(s) else ("all",):
            var[(gid, sit)] = var.get((gid, sit), 0.0) + p * (1 - p)
    return var


# ---- Shot maps -------------------------------------------------------------------------------
# Every unblocked attempt is placed with MoneyPuck's arena-adjusted coordinates, flipped so the
# shooting team attacks toward +x (the net is at x = 89 ft, the blue line at x = 25 ft, y runs
# across the ice). Blocked attempts are not in the shot file: their location is the block.
SIGMA = 10.0          # Gaussian kernel width, feet (chosen by split-half reliability of team maps)
CELL = 2              # grid cell, feet
GRID_X = (24, 100)    # the offensive zone and the ice behind the net
GRID_Y = (-43, 43)
# Zones, as polygons in those coordinates (feet). Public stand-ins, not any tracking company's.
# Slot: "home plate", from the goal posts out to the faceoff dots, then straight to the tops of the circles.
SLOT = [(89, -3), (69, -22), (54, -22), (54, 22), (69, 22), (89, 3)]
# Inner slot: from the posts out to the faceoff-dot line, widening to 11 ft either side of centre.
INNER = [(89, -3), (69, -11), (69, 11), (89, 3)]
SHIFT_URL = "https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId={gameId}"
# For a game the shift-chart API has nothing for: the NHL's HTML time-on-ice report (TH = home team, TV = visitors),
# and the game's roster from the play-by-play to turn sweater numbers into player ids.
TOI_URL = "https://www.nhl.com/scores/htmlreports/{season}{next}/T{side}{game}.HTM"
PBP_URL = "https://api-web.nhle.com/v1/gamecenter/{gameId}/play-by-play"


def place(s):
    """(x, y) in feet with the shooter attacking +x, from the arena-adjusted coordinates."""
    x, y = float(s["arenaAdjustedXCord"] or 0), float(s["arenaAdjustedYCord"] or 0)
    return (round(-x), round(-y)) if x < 0 else (round(x), round(y))


def inside(pt, poly):
    """Point in polygon (ray casting); points on the goal line count as inside."""
    x, y = pt
    hit = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            hit = not hit
    return hit or (x == 89 and abs(y) <= 3)


def zone(pt):
    return "inner" if inside(pt, INNER) else "slot" if inside(pt, SLOT) else "outside"


# ---- Shot-type mix ---------------------------------------------------------------------------
# Every unblocked attempt gets one class, tested in this order (a shot that fits two takes the first):
#   rebound: MoneyPuck's shotRebound flag: the last event was the same team's shot on goal or miss,
#            within 3 seconds (blocked attempts don't count);
#   rush:    MoneyPuck's dictionary rule for shotRush: the last event, of any kind, was outside the
#            attacking zone and within 4 seconds. MoneyPuck's own shotRush column is set only when that
#            event was itself a shot attempt (under 0.1% of shots), so the rule is applied here instead;
#   faceoff: the last event was a faceoff in the attacking zone, within 4 seconds;
#   other:   everything else: cycle and forecheck play that public data can't tell apart.
CLASSES = {"rebound": "Rebound", "rush": "Rush", "faceoff": "Faceoff", "other": "Other"}
# Shot types as the page groups them (tips and deflections together).
SHOT_TYPES = {"WRIST": "Wrist", "SNAP": "Snap", "SLAP": "Slap", "BACK": "Back", "TIP": "Tip", "DEFL": "Tip",
              "WRAP": "Wrap"}
ZONE_KEY = {"": "", "slot": "Slot", "inner": "Inner", "outside": "Outside"}


def shot_class(s):
    """rebound, rush, faceoff or other (see above). The last event's x is MoneyPuck's, flipped like the
    shot's so the shooting team attacks +x: the attacking zone starts at the blue line, x = 25."""
    if float(s["shotRebound"] or 0) == 1:
        return "rebound"
    try:
        t = float(s["timeSinceLastEvent"])
    except ValueError:
        return "other"
    last_x = s["lastEventxCord_adjusted"]
    if t <= 4 and last_x != "" and float(last_x) < 25:
        return "rush"
    if t <= 4 and s["lastEventCategory"] == "FAC":
        return "faceoff"
    return "other"


def tally(a, s):
    """Add one shot to running totals: attempts, xG (flurry-discounted and raw), goals and shots on goal,
    in all, by zone and by class; attempts and xG by shot type."""
    vals = (("att", 1), ("xg", s["xgAdj"]), ("xgRaw", float(s["xGoal"])), ("goals", s["event"] == "GOAL"),
            ("sog", s["event"] in ("GOAL", "SHOT")))
    for suffix in ("", ZONE_KEY[s["zone"]], CLASSES[s["cls"]]):
        for k, v in vals:
            a[k + suffix] = a.get(k + suffix, 0) + v
    kind = SHOT_TYPES.get(s["shotType"])
    if kind:
        for k, v in vals[:3]:
            a[k + kind] = a.get(k + kind, 0) + v


def own_state(s, shooter=True):
    """5v5, pp (5 skaters vs 4), pk (4 vs 5) or other, for the shooting team (shooter=True) or the
    team defending against the shot (shooter=False). Goalies are not counted, as in MoneyPuck."""
    home, away = s["homeSkatersOnIce"], s["awaySkatersOnIce"]
    me, them = (home, away) if is_home(s) == shooter else (away, home)
    return {("5", "5"): "5v5", ("5", "4"): "pp", ("4", "5"): "pk"}.get((me, them), "other")


def flurry_adjust(shots):
    """Set each shot's xgAdj: its xG times the chance that no earlier shot in the same flurry scored.
    A flurry is a run of the same team's attempts in one game and period, each within 3 seconds of
    the one before (MoneyPuck's rebound window)."""
    order = sorted(shots, key=lambda s: (s["game_id"], int(s["period"]), int(s["time"]), s["shotID"]))
    prev, miss = None, 1.0
    for s in order:
        same = (prev is not None and prev["game_id"] == s["game_id"] and prev["period"] == s["period"]
                and prev["teamCode"] == s["teamCode"] and int(s["time"]) - int(prev["time"]) <= 3)
        if not same:
            miss = 1.0
        p = float(s["xGoal"])
        s["xgAdj"] = p * miss
        miss *= 1 - p
        prev = s


def smooth(points, toi_min):
    """Gaussian-smoothed rates on the grid: per 60 minutes of `toi_min`, per 100 square feet.
    `points` maps (x, y) to a list of weights; returns one list of cell values per weight,
    cells row by row from y = -42 up, each row from x = 25 out to x = 99 (cell centres)."""
    xs = [GRID_X[0] + CELL / 2 + i * CELL for i in range((GRID_X[1] - GRID_X[0]) // CELL)]
    ys = [GRID_Y[0] + CELL / 2 + j * CELL for j in range((GRID_Y[1] - GRID_Y[0]) // CELL)]
    k = len(next(iter(points.values()), [0]))
    grids = [[0.0] * (len(xs) * len(ys)) for _ in range(k)]
    reach = 3 * SIGMA
    norm = 100 * 60 / (toi_min * 2 * math.pi * SIGMA ** 2) if toi_min else 0
    for (px, py), w in points.items():
        wx = [(i, math.exp(-(x - px) ** 2 / (2 * SIGMA ** 2))) for i, x in enumerate(xs) if abs(x - px) <= reach]
        wy = [(j, math.exp(-(y - py) ** 2 / (2 * SIGMA ** 2))) for j, y in enumerate(ys) if abs(y - py) <= reach]
        for j, ey in wy:
            row = j * len(xs)
            for i, ex in wx:
                e = ex * ey
                for g, v in zip(grids, w):
                    g[row + i] += v * e
    return [[round(v * norm, 3) for v in g] for g in grids]


def read_shifts(blob):
    """{playerId: [(start, end), ...]} in game seconds, for every shift in an NHL shift chart."""
    data = json.loads(blob)["data"]
    out = {}
    for d in data:
        if d.get("typeCode") != 517 or not d.get("startTime") or not d.get("endTime"):
            continue  # 505 rows are goals, not shifts
        base = (int(d["period"]) - 1) * 1200
        mm, ss = d["startTime"].split(":")
        em, es = d["endTime"].split(":")
        out.setdefault((str(d["playerId"]), d["teamAbbrev"]), []).append(
            (base + int(mm) * 60 + int(ss), base + int(em) * 60 + int(es)))
    return out


class _Cells(HTMLParser):
    """Every table cell's own text, in order, each with whether it is a player's heading."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.cells, self._open = [], []

    def handle_starttag(self, tag, attrs):
        if tag == "td":
            self._open.append(("playerHeading" in (dict(attrs).get("class") or ""), []))

    def handle_endtag(self, tag):
        if tag == "td" and self._open:
            heading, parts = self._open.pop()
            text = " ".join("".join(parts).split())
            if text:
                self.cells.append((heading, text))

    def handle_data(self, data):
        if self._open:
            self._open[-1][1].append(data)


TOI_SPAN = re.compile(r"^(\d+):(\d\d) / \d+:\d\d$")  # "elapsed in the period / left in the period"


def read_toi_report(text):
    """{sweater number: [(start, end), ...]} in game seconds, from one team's NHL HTML time-on-ice report.
    Each player's heading ("8 SURNAME, NAME") is followed by one row per shift: shift number, period,
    start and end ("elapsed / game"), duration and events."""
    parser = _Cells()
    parser.feed(text)
    cells, out, number = parser.cells, {}, None
    for i, (heading, t) in enumerate(cells):
        if heading:
            m = re.match(r"^(\d+) ", t)
            number = int(m.group(1)) if m else None
            continue
        if number is None or not t.isdigit() or i + 3 >= len(cells) or any(c[0] for c in cells[i + 1:i + 4]):
            continue
        per, start, end = (c[1] for c in cells[i + 1:i + 4])
        a, b = TOI_SPAN.match(start), TOI_SPAN.match(end)
        period = 4 if per == "OT" else int(per) if per.isdigit() else None
        if not (a and b and period):
            continue  # the per-period totals under each player have no "elapsed / game" times
        base = (period - 1) * 1200
        out.setdefault(number, []).append((base + int(a.group(1)) * 60 + int(a.group(2)),
                                           base + int(b.group(1)) * 60 + int(b.group(2))))
    if not out:
        raise IOError("no shifts in the time-on-ice report")
    return out


def toi_report_shifts(game_id, season, goalie_ids):
    """The Sharks skaters' shifts in one game, {playerId: [(start, end), ...]}, from the NHL's HTML time-on-ice
    report, with sweater numbers turned into player ids from the game's roster in the NHL's play-by-play."""
    pbp = download(PBP_URL.format(gameId=game_id), 60, json.loads)
    home = pbp["homeTeam"]["abbrev"] == TEAM
    team_id = pbp["homeTeam" if home else "awayTeam"]["id"]
    roster = {r["sweaterNumber"]: (str(r["playerId"]), r.get("positionCode"))
              for r in pbp["rosterSpots"] if r["teamId"] == team_id}
    time.sleep(0.5)
    url = TOI_URL.format(season=season, next=int(season) + 1, side="H" if home else "V", game=game_id[4:])
    by_number = download(url, 60, read_toi_report)
    unknown = sorted(n for n in by_number if n not in roster)
    if unknown:
        raise IOError(f"sweater numbers not on the game's roster: {unknown}")
    return {roster[n][0]: spans for n, spans in by_number.items()
            if roster[n][1] != "G" and roster[n][0] not in goalie_ids}


def toi_report_both(game_id, season):
    """Both teams' shifts in one game, goalies included, {(playerId, team): [(start, end), ...]} as read_shifts
    gives them, from the NHL's two HTML time-on-ice reports (home and visitor) and the game's roster."""
    pbp = download(PBP_URL.format(gameId=game_id), 60, json.loads)
    out = {}
    for side, key in (("H", "homeTeam"), ("V", "awayTeam")):
        team = pbp[key]
        roster = {r["sweaterNumber"]: str(r["playerId"]) for r in pbp["rosterSpots"] if r["teamId"] == team["id"]}
        time.sleep(0.5)
        url = TOI_URL.format(season=season, next=int(season) + 1, side=side, game=game_id[4:])
        by_number = download(url, 60, read_toi_report)
        unknown = sorted(n for n in by_number if n not in roster)
        if unknown:
            raise IOError(f"sweater numbers not on the game's roster: {unknown}")
        for n, spans in by_number.items():
            out[(roster[n], team["abbrev"])] = spans
    return out


# Quality of competition. Each team's forwards are ranked by 5-on-5 ice time per game (MoneyPuck's season totals,
# each forward on the team MoneyPuck lists them with): the top three are its top-line forwards, the next three the
# middle, the rest depth. The cuts come from the forwards who have played at least a quarter of their team's games
# (at most 5 games); a forward with fewer games is placed by the same cuts.
COMP_TOP, COMP_MID = 3, 6
TIERS = ("top", "mid", "depth")


def forward_tiers(league_skaters, teams):
    """{playerId: tier} for every NHL forward with 5-on-5 time, and {playerId: 5-on-5 minutes per game}."""
    team_gp = {r["team"]: float(r["games_played"]) for r in teams if r["situation"] == "all"}
    five = [r for r in league_skaters if r["situation"] == "5on5" and r["position"] != "D"
            and float(r["games_played"]) > 0]
    per_game = {r["playerId"]: float(r["icetime"]) / 60 / float(r["games_played"]) for r in five}
    tier = {}
    for team in {r["team"] for r in five}:
        mine = [r for r in five if r["team"] == team]
        need = min(5, max(1, team_gp.get(team, 0) // 4))
        pool = sorted((per_game[r["playerId"]] for r in mine if float(r["games_played"]) >= need), reverse=True)
        top = pool[COMP_TOP - 1] if len(pool) >= COMP_TOP else 0
        mid = pool[COMP_MID - 1] if len(pool) >= COMP_MID else 0
        for r in mine:
            v = per_game[r["playerId"]]
            tier[r["playerId"]] = "top" if v >= top else "mid" if v >= mid else "depth"
    return tier, per_game


def line_tier(tiers):
    """The opposing line's tier from its forwards' tiers: top when at least two are top-line forwards, depth when
    at least two are depth forwards, middle otherwise (and when only one forward is on the ice)."""
    if not tiers:
        return None
    if sum(t == "top" for t in tiers) >= 2:
        return "top"
    if sum(t == "depth" for t in tiers) >= 2:
        return "depth"
    return "mid"


def build_competition(season, charts, sj_shots, goalie_ids, league_skaters, teams, lines):
    """Each Sharks skater's, line's and pairing's 5-on-5 minutes against opponents' top, middle and depth lines,
    with the unblocked attempts, expected goals and goals for and against in each, and the opposing forwards'
    average 5-on-5 ice time per game; plus the same for the whole team. `charts` holds both teams' shifts for each
    game, goalies included. 5-on-5 time is every second with five skaters and a goalie on each side; a shot counts
    when the shot file has it at 5-on-5, with the skaters on the ice at its second. Also each line's and pairing's
    games: the same minutes and counts game by game (lineGames), which add up to its rows here."""
    tier, per_game = forward_tiers(league_skaters, teams)
    defence = {r["playerId"] for r in league_skaters if r["position"] == "D"}
    names = {r["playerId"]: (r["name"], r["position"]) for r in league_skaters if r["situation"] == "5on5"}
    secs, ftoi, events, by_game = {}, {}, {}, {}
    game_secs, game_events = {}, {}  # by game, then by set of Sharks skaters on the ice
    no_tier = 0
    for gid, chart in charts.items():
        end = max((b for spans in chart.values() for _, b in spans), default=0)
        mine = [set() for _ in range(end + 1)]
        theirs = [[] for _ in range(end + 1)]
        goalies = [[0, 0] for _ in range(end + 1)]
        for (pid, team), spans in chart.items():
            ours = team == TEAM
            for a, b in spans:
                for t in range(a + 1, b + 1):  # on the ice from just after a to b, as for the shots
                    if pid in goalie_ids:
                        goalies[t][0 if ours else 1] += 1
                    elif ours:
                        mine[t].add(pid)
                    else:
                        theirs[t].append(pid)
        by_game[gid] = (mine, theirs)
        for t in range(1, end + 1):
            if len(mine[t]) != 5 or len(theirs[t]) != 5 or goalies[t] != [1, 1]:
                continue
            forwards = [p for p in theirs[t] if p not in defence]
            lt = line_tier([tier.get(p, "depth") for p in forwards])
            if lt is None:
                no_tier += 1
                continue
            key = frozenset(mine[t])
            secs[(key, lt)] = secs.get((key, lt), 0) + 1
            gs = game_secs.setdefault(gid, {})
            gs[key] = gs.get(key, 0) + 1
            f = ftoi.setdefault(key, [0.0, 0])
            for p in forwards:
                if p in per_game:
                    f[0] += per_game[p]
                    f[1] += 1
    for s in sj_shots:
        if s["game_id"] not in by_game:
            continue
        sharks = s["teamCode"] == TEAM
        if own_state(s, shooter=sharks) != "5v5":
            continue
        mine, theirs = by_game[s["game_id"]]
        t = int(s["time"])
        if t >= len(mine):
            continue
        lt = line_tier([tier.get(p, "depth") for p in theirs[t] if p not in defence])
        if lt is None:
            continue
        side = "F" if sharks else "A"
        e = events.setdefault((frozenset(mine[t]), lt), {})
        ge = game_events.setdefault(s["game_id"], {}).setdefault(frozenset(mine[t]), {})
        for k, v in (("att", 1), ("xg", s["xgAdj"]), ("xgRaw", float(s["xGoal"])), ("g", s["event"] == "GOAL")):
            e[k + side] = e.get(k + side, 0) + v
            ge[k + side] = ge.get(k + side, 0) + v
    # Each unit's totals: every set of Sharks skaters on the ice that holds all its members.
    units = [("team", TEAM, "San Jose Sharks", None, frozenset())]
    for pid in sorted({p for key, _ in secs for p in key}):
        name, pos = names.get(pid, (pid, None))
        units.append(("skater", pid, name, pos, frozenset([pid])))
    for line in lines:
        ids = line["lineId"]
        if len(ids) % 7 == 0:  # MoneyPuck's line id is the members' 7-digit player ids run together
            units.append((line["unit"], ids, line["name"], None, frozenset(ids[i:i + 7] for i in range(0, len(ids), 7))))
    rows = []
    for kind, uid, name, pos, members in units:
        tot = {}
        for (key, lt), n in secs.items():
            if members <= key:
                tot["sec" + lt] = tot.get("sec" + lt, 0) + n
        for (key, lt), e in events.items():
            if members <= key:
                for k, v in e.items():
                    tot[k + lt] = tot.get(k + lt, 0) + v
        f = [0.0, 0]
        for key, (sm, n) in ftoi.items():
            if members <= key:
                f[0] += sm
                f[1] += n
        sec = sum(tot.get("sec" + lt, 0) for lt in TIERS)
        if not sec:
            continue
        row = {"kind": kind, "id": uid, "name": name, "position": pos, "minutes": round(sec / 60, 2),
               "oppFToi": round(f[0] / f[1], 3) if f[1] else None}
        for lt in TIERS:
            cap = lt.capitalize()
            row["min" + cap] = round(tot.get("sec" + lt, 0) / 60, 2)
            for k in ("attF", "attA", "xgF", "xgA", "xgRawF", "xgRawA", "gF", "gA"):
                v = tot.get(k + lt, 0)
                row[k + cap] = round(v, 3) if k.startswith("xg") else int(v)
        rows.append(row)
    # Each line's and pairing's games: its minutes and counts in every game it was on the ice together. A game
    # can have a shot at 5-on-5 in the shot file and no second together at 5-on-5 in the shift charts (a line
    # change): it is kept with 0 minutes, so the games add up to the rows above.
    game_rows = []
    for kind, uid, name, pos, members in units:
        if kind not in ("line", "pairing"):
            continue
        for gid in sorted(set(game_secs) | set(game_events)):
            sec = sum(n for key, n in game_secs.get(gid, {}).items() if members <= key)
            tot = {}
            for key, e in game_events.get(gid, {}).items():
                if members <= key:
                    for k, v in e.items():
                        tot[k] = tot.get(k, 0) + v
            if not sec and not tot:
                continue
            row = {"lineId": uid, "unit": kind, "gameId": gid, "minutes": round(sec / 60, 2)}
            for k in ("attF", "attA", "xgF", "xgA", "xgRawF", "xgRawA", "gF", "gA"):
                v = tot.get(k, 0)
                row[k] = round(v, 3) if k.startswith("xg") else int(v)
            game_rows.append(row)
    checks = []
    team = next((r for r in rows if r["kind"] == "team"), None)
    if team:
        share = {lt: team["min" + lt.capitalize()] / team["minutes"] for lt in TIERS}
        checks.append(f"{season}: competition from {len(charts)} games with both teams' shifts: "
                      f"{team['minutes']:.0f} minutes at 5-on-5 ({no_tier} seconds with no opposing forward left "
                      f"out); against top lines {share['top']:.1%}, middle {share['mid']:.1%}, "
                      f"depth {share['depth']:.1%}")
    gaps = []
    for line in lines:
        r = next((x for x in rows if x["id"] == line["lineId"]), None)
        if r and line["icetime"] >= 3000:
            gaps.append(r["minutes"] * 60 / line["icetime"] - 1)
    if gaps:
        gaps.sort()
        checks.append(f"{season}: competition minutes per line and pairing with 50+ minutes vs MoneyPuck's lines "
                      f"file: median {gaps[len(gaps) // 2]:+.1%}, range {gaps[0]:+.1%} to {gaps[-1]:+.1%}")
    by_unit = {}
    for g in game_rows:
        u = by_unit.setdefault(g["lineId"], {})
        for k in ("minutes", "attF", "attA", "xgF", "xgA", "gF", "gA"):
            u[k] = u.get(k, 0) + g[k]
    worst = {"minutes": 0, "att": 0, "xg": 0, "g": 0}
    for r in rows:
        if r["kind"] not in ("line", "pairing"):
            continue
        u = by_unit.get(r["id"], {})
        worst["minutes"] = max(worst["minutes"], abs(u.get("minutes", 0) - r["minutes"]))
        for k in ("att", "xg", "g"):
            for side in "FA":
                total = sum(r[k + side + lt.capitalize()] for lt in TIERS)
                worst[k] = max(worst[k], abs(u.get(k + side, 0) - total))
    checks.append(f"{season}: line games: {len(game_rows)} games for {len(by_unit)} lines and pairings; against the "
                  f"competition rows, minutes within {worst['minutes']:.2f}, attempts within {worst['att']:.0f}, "
                  f"xG within {worst['xg']:.3f}, goals within {worst['g']:.0f}")
    return rows, game_rows, checks


def build_shots(season, shots, teams, team_games, skater_games, goalie_ids, league_skaters, lines=()):
    """The shot-map datasets for one season, and the checks to report."""
    regular = [s for s in shots if s["isPlayoffGame"] != "1"]
    for s in regular:  # the shot file's game_id is the NHL's without the season (20001 = 2026020001)
        s["game_id"] = f"{season}{int(float(s['game_id'])):06d}"
    flurry_adjust(regular)
    for s in regular:
        s["pt"] = place(s)
        s["zone"] = zone(s["pt"])
        s["state"] = own_state(s)
        s["cls"] = shot_class(s)
    checks = []

    # Team time on ice by state, minutes (MoneyPuck's own, from its team file).
    sit = {"5v5": "5on5", "all": "all", "pp": "5on4", "pk": "4on5"}
    toi = {(r["team"], st): float(r["iceTime"]) / 60 for r in teams for st, s in sit.items() if r["situation"] == s}
    league_toi = {st: sum(v for (t, s), v in toi.items() if s == st) for st in sit}
    # NHL forwards' and defencemen's own time on ice by state, skater-minutes, for per-60 rates per skater.
    for r in league_skaters:
        st = next((k for k, v in sit.items() if v == r["situation"]), None)
        if st:
            group = "NHL defence" if r["position"] == "D" else "NHL forwards"
            toi[(group, st)] = toi.get((group, st), 0) + float(r["icetime"]) / 60

    # League grids, by the shooting team's state: 5v5, all, pp (shots on the power play) and sh
    # (shorthanded shots), each per 60 team-minutes in that state (pp and sh both per 60 of 5-on-4 time).
    grid_rows = []
    for state, keep, minutes in (
        ("5v5", lambda s: s["state"] == "5v5", league_toi["5v5"]),
        ("all", lambda s: True, league_toi["all"]),
        ("pp", lambda s: s["state"] == "pp", league_toi["pp"]),
        ("sh", lambda s: s["state"] == "pk", league_toi["pp"]),
    ):
        pts = {}
        for s in regular:
            if keep(s):
                w = pts.setdefault(s["pt"], [0, 0.0, 0.0])
                w[0] += 1
                w[1] += s["xgAdj"]
                w[2] += float(s["xGoal"])
        att, xg, xgr = smooth(pts, minutes)
        for metric, values, total in (("att", att, sum(w[0] for w in pts.values())),
                                      ("xg", xg, sum(w[1] for w in pts.values())),
                                      ("xgRaw", xgr, sum(w[2] for w in pts.values()))):
            grid_rows.append({"state": state, "metric": metric, "teamMinutes": round(minutes, 1),
                              "total": round(total, 2), "sigma": SIGMA, "cell": CELL,
                              "x0": GRID_X[0], "y0": GRID_Y[0], "nx": (GRID_X[1] - GRID_X[0]) // CELL,
                              "values": values})

    # Each team's attempts, xG and goals by zone, class and shot type, for and against, in each of its
    # own states; and the same for all NHL forwards and all defencemen as shooters.
    team_rows, by = [], {}
    for s in regular:
        for team, side, st in ((s["teamCode"], "for", s["state"]),
                               (defending(s), "against", own_state(s, shooter=False))):
            for state in ("all", st) if st in sit else ("all",):
                tally(by.setdefault((team, state, side), {}), s)
        if s["playerPositionThatDidEvent"] in ("C", "L", "R", "D"):
            pos = "NHL defence" if s["playerPositionThatDidEvent"] == "D" else "NHL forwards"
            for state in ("all", s["state"]) if s["state"] in sit else ("all",):
                tally(by.setdefault((pos, state, "for"), {}), s)
    fields = ([f + z for f in ("att", "xg", "xgRaw", "goals") for z in ("", "Slot", "Inner")] + ["sog"]
              + [f + c for c in CLASSES.values() for f in ("att", "xg", "xgRaw", "goals", "sog")]
              + [f + t for t in dict.fromkeys(SHOT_TYPES.values()) for f in ("att", "xg", "xgRaw")])
    for (group, state, side), a in sorted(by.items()):
        # the slot counts include the inner slot
        for f in ("att", "xg", "xgRaw", "goals"):
            a[f + "Slot"] = a.get(f + "Slot", 0) + a.get(f + "Inner", 0)
        minutes = toi.get((group, state))
        team_rows.append({"group": group, "state": state, "side": side,
                          "minutes": None if minutes is None else round(minutes, 2),
                          **{f: round(a.get(f, 0), 3) for f in fields}})

    # Sharks games: time on ice by state, for per-60 rates over any run of games.
    game_rows = []
    for r in team_games:
        if r["season"] != season:
            continue
        row = next((g for g in game_rows if g["gameId"] == r["gameId"]), None)
        if row is None:
            row = {"gameId": r["gameId"], "gameDate": iso(r["gameDate"]), "opponent": r["opposingTeam"]}
            game_rows.append(row)
        for st, s in sit.items():
            if r["situation"] == s:
                row["toi" + st.upper()] = num(r["iceTime"])
    game_rows.sort(key=lambda g: g["gameDate"])

    # The Sharks' own shots, with the Sharks skaters on the ice at 5-on-5 from the NHL shift charts. Every run
    # asks again for every game, so a game the NHL had not published yet fills in once it does.
    sj = [s for s in regular if TEAM in (s["homeTeamCode"], s["awayTeamCode"])]
    # Both teams' shifts too, goalies included (charts), for the quality of competition.
    shifts, from_report, charts = {}, [], {}
    for g in game_rows:
        try:
            chart = download(SHIFT_URL.format(gameId=g["gameId"]), 60, read_shifts)
            mine = {pid: spans for (pid, team), spans in chart.items() if team == TEAM and pid not in goalie_ids}
            if mine:  # the NHL has no shift chart for some games: an empty list
                shifts[g["gameId"]] = mine
                charts[g["gameId"]] = chart
        except Exception as e:
            print(f"{season}: no shift chart for game {g['gameId']}: {e}")
        time.sleep(0.5)  # be gentle with the NHL's API
        if g["gameId"] not in shifts:
            # The same shifts are in the NHL's HTML time-on-ice report for the game.
            try:
                shifts[g["gameId"]] = toi_report_shifts(g["gameId"], season, goalie_ids)
                from_report.append(g["gameId"])
            except Exception as e:
                print(f"{season}: no time-on-ice report for game {g['gameId']}: {e}")
            time.sleep(1)
            if g["gameId"] in shifts:
                try:
                    charts[g["gameId"]] = toi_report_both(g["gameId"], season)
                except Exception as e:
                    print(f"{season}: no time-on-ice reports for both teams in game {g['gameId']}: {e}")
                time.sleep(1)
        g["shifts"] = 1 if g["gameId"] in shifts else 0
    shot_rows, counts = [], {}
    for s in sorted(sj, key=lambda s: (s["game_id"], int(s["time"]))):
        mine = s["teamCode"] == TEAM
        state = own_state(s, shooter=mine)
        on = None
        game = shifts.get(s["game_id"])
        if state == "5v5" and game is not None:
            t = int(s["time"])
            on = sorted(pid for pid, spans in game.items() if any(a < t <= b for a, b in spans))
            counts[len(on)] = counts.get(len(on), 0) + 1
        x, y = s["pt"]
        shot_rows.append({
            "gameId": s["game_id"], "sec": int(s["time"]), "sharks": 1 if mine else 0, "state": state,
            "x": x, "y": y, "zone": s["zone"],
            "event": s["event"], "xg": round(float(s["xGoal"]), 4), "xgAdj": round(s["xgAdj"], 4),
            "shotType": s["shotType"] or None, "cls": s["cls"],
            "shooter": str(int(float(s["shooterPlayerId"]))) if mine and s["shooterPlayerId"] else None,
            "goalie": (str(int(float(s["goalieIdForShot"]))) if not mine and s["goalieIdForShot"]
                       and s["goalieIdForShot"] != "0" else None),
            "onIce": " ".join(on) if on is not None else None,
        })
    # Per game, the Sharks' 5-on-5 attempts and xG in all and by class, for (F) and against (A).
    per_game = {}
    for r in shot_rows:
        if r["state"] == "5v5":
            a = per_game.setdefault(r["gameId"], {})
            side = "F" if r["sharks"] else "A"
            for suffix in ("", CLASSES[r["cls"]]):
                for k, v in (("att", 1), ("xg", r["xgAdj"]), ("xgRaw", r["xg"])):
                    a[k + side + suffix] = a.get(k + side + suffix, 0) + v
    for g in game_rows:
        a = per_game.get(g["gameId"], {})
        for side in "FA":
            for suffix in ("", *CLASSES.values()):
                for k in ("att", "xg", "xgRaw"):
                    g[k + side + suffix] = round(a.get(k + side + suffix, 0), 3)

    # Each Sharks skater's own 5-on-5 attempts, xG and goals in all and by class, with their 5-on-5
    # minutes in Sharks games (from MoneyPuck's game logs).
    toi5 = {}
    for r in skater_games:
        if r["situation"] == "5on5":
            toi5[r["playerId"]] = toi5.get(r["playerId"], 0) + (r["icetime"] or 0)
    mine5 = {}
    for s in sj:
        if s["teamCode"] == TEAM and s["state"] == "5v5" and s["shooterPlayerId"]:
            pid = str(int(float(s["shooterPlayerId"])))
            a = mine5.setdefault(pid, {"name": s["shooterName"], "position": s["playerPositionThatDidEvent"]})
            for suffix in ("", CLASSES[s["cls"]]):
                for k, v in (("att", 1), ("xg", s["xgAdj"]), ("xgRaw", float(s["xGoal"])),
                             ("goals", s["event"] == "GOAL")):
                    a[k + suffix] = a.get(k + suffix, 0) + v
    skater_rows = [
        {"playerId": pid, "name": a["name"], "position": a["position"], "toi5v5": round(toi5.get(pid, 0)),
         **{k + suffix: round(a.get(k + suffix, 0), 3)
            for suffix in ("", *CLASSES.values()) for k in ("att", "xg", "xgRaw", "goals")}}
        for pid, a in sorted(mine5.items())
    ]

    n5 = sum(counts.values())
    covered = sum(g["shifts"] for g in game_rows)
    checks.append(f"{season}: NHL shift charts for {covered} of the Sharks' {len(game_rows)} games"
                  + (f" ({len(from_report)} from the HTML time-on-ice reports, as the shift-chart API has none: "
                     f"{', '.join(from_report)})" if from_report else "")
                  + (f"; none for {', '.join(g['gameId'] for g in game_rows if not g['shifts'])}"
                     if covered < len(game_rows) else ""))
    if n5:
        checks.append(f"{season}: {counts.get(5, 0) / n5:.1%} of the Sharks' 5-on-5 shots in those games have "
                      f"exactly five Sharks skaters on the ice ({n5} shots; counts {dict(sorted(counts.items()))})")

    # Checks against MoneyPuck's own totals.
    mp = {r["situation"]: r for r in teams if r["team"] == TEAM}
    for state in ("5v5", "all"):
        for side in ("for", "against"):
            a = by.get((TEAM, state, side), {})
            r = mp.get(sit[state])
            if not r:
                continue
            suffix = "For" if side == "for" else "Against"
            checks.append(
                f"{season} {state} {side}: shot file {a.get('att', 0)} attempts, {a.get('xgRaw', 0):.1f} xG, "
                f"{a.get('xg', 0):.1f} flurry xG; MoneyPuck team file {num(r['unblockedShotAttempts' + suffix])}, "
                f"{float(r['xGoals' + suffix]):.1f}, {float(r['flurryAdjustedxGoals' + suffix]):.1f}")
    gaps = []
    for r in teams:
        if r["situation"] == "all":
            a = by.get((r["team"], "all", "for"), {})
            if a and float(r["flurryAdjustedxGoalsFor"]):
                gaps.append(a["xg"] / float(r["flurryAdjustedxGoalsFor"]) - 1)
    if gaps:
        checks.append(f"{season}: flurry-discounted xG vs MoneyPuck's flurry-adjusted xG, all teams, all "
                      f"situations: mean gap {sum(gaps) / len(gaps):+.1%}, largest {max(gaps, key=abs):+.1%}")
    # Shift join vs MoneyPuck's on-ice totals, per Sharks skater at 5-on-5, in the games with shift charts.
    on_ice = {}
    for s in shot_rows:
        if s["onIce"]:
            for pid in s["onIce"].split():
                o = on_ice.setdefault(pid, [0, 0, 0.0, 0.0])
                k = 0 if s["sharks"] else 1
                o[k] += 1
                o[2 + k] += s["xg"]
    cols = ("OnIce_F_unblockedShotAttempts", "OnIce_A_unblockedShotAttempts", "OnIce_F_xGoals", "OnIce_A_xGoals")
    theirs_by = {}
    for r in skater_games:
        if r["situation"] == "5on5" and r["gameId"] in shifts:
            t = theirs_by.setdefault(r["playerId"], [0, 0, 0.0, 0.0, 0])
            for i, c in enumerate(cols):
                t[i] += r[c] or 0
            t[4] += r["icetime"] or 0
    recon = [(pid, on_ice.get(pid, [0, 0, 0.0, 0.0]), t) for pid, t in theirs_by.items() if t[0] + t[1]]
    if recon:
        mine = [sum(o[i] for _, o, _ in recon) for i in range(4)]
        theirs = [sum(t[i] for _, _, t in recon) for i in range(4)]
        per = sorted(abs(o[0] + o[1] - t[0] - t[1]) / (t[0] + t[1]) for _, o, t in recon if t[4] >= 6000)
        checks.append(
            f"{season} shift join vs MoneyPuck, Sharks skaters at 5-on-5 (sums over skaters): attempts for "
            f"{mine[0]} vs {theirs[0]} ({mine[0] / theirs[0] - 1:+.1%}), against {mine[1]} vs {theirs[1]} "
            f"({mine[1] / theirs[1] - 1:+.1%}), xG for {mine[2]:.1f} vs {theirs[2]:.1f} "
            f"({mine[2] / theirs[2] - 1:+.1%}), xG against {mine[3]:.1f} vs {theirs[3]:.1f} "
            f"({mine[3] / theirs[3] - 1:+.1%}); per skater with 100+ minutes, median gap in attempts "
            f"{per[len(per) // 2] if per else 0:.1%}, largest {per[-1] if per else 0:.1%}")
    # The class mix, league-wide, so a change in MoneyPuck's flags shows up in the build log.
    mix = {}
    for s in regular:
        if s["state"] == "5v5":
            mix[s["cls"]] = mix.get(s["cls"], 0) + 1
    n = sum(mix.values())
    if n:
        checks.append(f"{season}: 5-on-5 unblocked attempts by class, all teams: "
                      + ", ".join(f"{c} {mix.get(c, 0) / n:.1%}" for c in CLASSES))
    competition, line_games, comp_checks = build_competition(season, charts, sj, goalie_ids, league_skaters, teams,
                                                             lines)
    checks.extend(comp_checks)
    return {"shots": shot_rows, "shotGrid": grid_rows, "shotTeams": team_rows, "shotGames": game_rows,
            "shotSkaters": skater_rows, "competition": competition, "lineGames": line_games}, checks


def strength(zone_time, code="es"):
    """The one row of an EDGE zoneTimeDetails list for a strength ("es" is even strength)."""
    return next((z for z in zone_time.get("zoneTimeDetails") or [] if z.get("strengthCode") == code), {})


def edge_row(player, d, zone_time, distance):
    """Flatten one skater's NHL EDGE skater-detail, skater-zone-time and skating-distance answers into a row.
    Shares and percentiles are EDGE's own, 0-1; percentiles are against skaters at his position."""
    speed = d.get("skatingSpeed") or {}
    zone = d.get("zoneTimeDetails") or {}
    es = strength(zone_time)
    # Miles skated per 60 minutes in all situations, and EDGE's percentile for it.
    dist_all = next((x for x in distance.get("skatingDistanceDetails") or [] if x.get("strengthCode") == "all"), {})
    starts = zone_time.get("zoneStarts") or {}
    def g(o, *path):
        for k in path:
            o = (o or {}).get(k)
        return o
    return {
        "playerId": player["playerId"], "name": player["name"], "position": player["position"],
        "speedMax": g(speed, "speedMax", "imperial"), "speedMaxPct": g(speed, "speedMax", "percentile"),
        "bursts20": g(speed, "burstsOver20", "value"), "bursts20Pct": g(speed, "burstsOver20", "percentile"),
        "distance": g(d, "totalDistanceSkated", "imperial"), "distancePct": g(d, "totalDistanceSkated", "percentile"),
        "distancePer60": g(dist_all, "distancePer60", "imperial"), "distancePer60Pct": g(dist_all, "distancePer60", "percentile"),
        "shotSpeed": g(d, "topShotSpeed", "imperial"), "shotSpeedPct": g(d, "topShotSpeed", "percentile"),
        "ozTimeEs": zone.get("offensiveZoneEvPctg"), "ozTimeEsPct": zone.get("offensiveZoneEvPercentile"),
        # Even-strength time split by zone, the league average at his position, and his zone starts.
        "ozEs": es.get("offensiveZonePctg"), "nzEs": es.get("neutralZonePctg"), "dzEs": es.get("defensiveZonePctg"),
        "ozEsPct": es.get("offensiveZonePercentile"), "ozEsLeague": es.get("offensiveZoneLeagueAvg"),
        "nzEsLeague": es.get("neutralZoneLeagueAvg"), "dzEsLeague": es.get("defensiveZoneLeagueAvg"),
        "ozStarts": starts.get("offensiveZoneStartsPctg"), "ozStartsPct": starts.get("offensiveZoneStartsPctgPercentile"),
    }


# NHL EDGE ranks its per-60 numbers (miles per 60) against a qualified pool: the skaters with at least about
# 4.9 minutes of ice time in all situations per game their team has played, forwards and defensemen apart, a
# skater's percentile being the share of that pool below him over the pool's size less one. That rule reproduces
# EDGE's own miles-per-60 percentiles for every NHL skater to within half a point (fitted on December 2026 and
# on 2025-26), so bursts per 60, which EDGE does not publish, is ranked the same way and reads like EDGE's.
RATE_POOL_MINUTES_PER_TEAM_GAME = 4.9
EDGE_WORKERS = 4  # EDGE requests at a time for the league-wide burst counts


def league_burst_rates(season_id, skater_rows, team_rows, known):
    """Every NHL skater's 20+ mph bursts per 60 minutes in all situations: NHL EDGE's season burst count over
    MoneyPuck's all-situations ice time (the same minutes EDGE counts), whether he is in the qualified pool, and
    his position group. `known` maps playerId to skater-detail answers already fetched; the rest are fetched,
    EDGE_WORKERS at a time. Returns ({playerId: (group, rate, qualified)}, number of skaters with no count)."""
    team_games = {r["team"]: float(r["games_played"]) for r in team_rows if r["situation"] == "all"}
    most = max(team_games.values(), default=0.0)
    league = [r for r in skater_rows if r["situation"] == "all" and float(r["icetime"]) > 0]

    def count(pid):
        d = known.get(pid)
        if d is None:
            try:
                d = fetch_json(EDGE_URL.format(playerId=pid, season_id=season_id))
            except Exception:  # noqa: BLE001: no EDGE data for him; he is left out of the ranking
                return None
        return ((d.get("skatingSpeed") or {}).get("burstsOver20") or {}).get("value")

    with concurrent.futures.ThreadPoolExecutor(EDGE_WORKERS) as pool:
        counts = list(pool.map(count, [r["playerId"] for r in league]))
    rates, missed = {}, 0
    for r, n in zip(league, counts):
        if n is None:
            missed += 1
            continue
        minutes = float(r["icetime"]) / 60
        qualified = minutes >= RATE_POOL_MINUTES_PER_TEAM_GAME * team_games.get(r["team"], most)
        rates[r["playerId"]] = ("D" if r["position"] == "D" else "F", n * 60 / minutes, qualified)
    return rates, missed


def rate_percentile(player_id, rates):
    """A skater's percentile (0-1) for his rate in `rates` (from league_burst_rates), against the qualified
    skaters in his position group, as EDGE ranks its per-60 numbers. None if he has no rate."""
    if player_id not in rates:
        return None
    group, rate, _ = rates[player_id]
    pool = [x for g, x, q in rates.values() if q and g == group]
    if len(pool) < 2:
        return None
    return round(min(1.0, sum(x < rate for x in pool) / (len(pool) - 1)), 4)


def team_zone_row(zone_time):
    """One team's even-strength zone time from NHL EDGE, with EDGE's league rank (1 = most)."""
    es = strength(zone_time)
    return {
        "ozEs": es.get("offensiveZonePctg"), "nzEs": es.get("neutralZonePctg"), "dzEs": es.get("defensiveZonePctg"),
        "ozEsRank": es.get("offensiveZoneRank"), "ozEsLeague": es.get("offensiveZoneLeagueAvg"),
    }


def num(value):
    x = float(value)
    if x != x:  # NaN is not JSON
        return None
    return int(x) if x.is_integer() else round(x, 4)


def pick(row, cols):
    missing = [c for c in cols if c not in row]
    if missing:
        raise SystemExit(f"MoneyPuck columns missing: {missing}")
    return {c: num(row[c]) for c in cols}


# ----- Development tab: each skater's season counts -----
# The same counts for every season: build_dev.py writes the fixed history (2008-09 on) with dev_counts below,
# and this script writes the current season's (devNow) each morning. The page turns them into rates,
# era indexes, percentiles and comparables in its calcs.
DEV_LANDING_URL = "https://api-web.nhle.com/v1/player/{playerId}/landing"


def dev_counts(five, every):
    """One skater-season's counts from MoneyPuck's 5on5 and all-situation rows (dicts of strings or numbers)."""
    f = lambda r, c: float(r.get(c) or 0)
    return {
        "gp": int(f(every, "games_played")),
        "t5": round(f(five, "icetime") / 60, 1),       # 5-on-5 minutes
        "tA": round(f(every, "icetime") / 60, 1),      # all-situation minutes
        "p1": int(f(five, "I_F_goals") + f(five, "I_F_primaryAssists")),  # 5-on-5 primary points
        "pA": int(f(every, "I_F_points")),             # all-situation points
        "ix": round(f(five, "I_F_xGoals"), 2),         # 5-on-5 individual expected goals
        "xf": round(f(five, "OnIce_F_flurryScoreVenueAdjustedxGoals"), 2),  # 5-on-5 on-ice xG, adjusted
        "xa": round(f(five, "OnIce_A_flurryScoreVenueAdjustedxGoals"), 2),
        "rf": round(f(five, "OnIce_F_xGoals"), 2),     # 5-on-5 on-ice xG, raw (for relative xGF%)
        "ra": round(f(five, "OnIce_A_xGoals"), 2),
        "of": round(f(five, "OffIce_F_xGoals"), 1),    # 5-on-5 off-ice xG, raw
        "oa": round(f(five, "OffIce_A_xGoals"), 1),
        "gs": round(f(every, "gameScore"), 1),         # Game Score, season total
    }


def dev_season_rows(skater_rows, logs):
    """Every NHL skater this season with 5-on-5 and all-situation rows: name, team, position, birth date, counts.
    Birth dates come from MoneyPuck's player lookup, then the NHL's player page for anyone it lacks."""
    if "bios" not in logs:
        logs["bios"] = {r["playerId"]: r for r in fetch(f"{BASE}/playerBios/allPlayersLookup.csv")}
    parts = {}
    for r in skater_rows:
        if r["situation"] in ("5on5", "all"):
            parts.setdefault(r["playerId"], {})[r["situation"]] = r
    out, asked = [], 0
    for pid, sit in parts.items():
        if "5on5" not in sit or "all" not in sit:
            continue
        every = sit["all"]
        birth = (logs["bios"].get(pid) or {}).get("birthDate") or ""
        if not birth and asked < 40:
            asked += 1
            try:
                birth = fetch_json(DEV_LANDING_URL.format(playerId=pid)).get("birthDate") or ""
            except Exception as e:
                print(f"no NHL player page for {every['name']}: {e}")
            time.sleep(0.5)  # be gentle with the NHL's API
        out.append({"playerId": pid, "name": every["name"], "team": every["team"], "position": every["position"],
                    "birthDate": birth, **dev_counts(sit["5on5"], every)})
    missing = sum(1 for r in out if not r["birthDate"])
    if missing:
        print(f"devNow: {missing} skaters without a birth date")
    return out


def iso(date):  # 20261128 -> 2026-11-28
    return f"{date[:4]}-{date[4:6]}-{date[6:]}"


def build_season(season, logs):
    """All of one season's rows, each tagged with its season. `logs` caches career game logs."""
    summary = f"{BASE}/seasonSummary/{season}/regular"
    urls = {
        "skaters": f"{summary}/skaters.csv",
        "goalies": f"{summary}/goalies.csv",
        "teams": f"{summary}/teams.csv",
        "lines": f"{summary}/lines.csv",
    }
    src = {k: fetch(u) for k, u in urls.items()}
    if "teamGames" not in logs:
        logs["teamGames"] = fetch(f"{BASE}/careers/gameByGame/regular/teams/{TEAM}.csv")

    games = []
    for r in logs["teamGames"]:
        if r["season"] != season or r["situation"] not in ("5on5", "all"):
            continue
        games.append({
            "gameId": r["gameId"], "gameDate": iso(r["gameDate"]),
            "opponent": r["opposingTeam"], "homeAway": r["home_or_away"].lower(),
            "situation": r["situation"], "iceTime": num(r["iceTime"]),
            **pick(r, TEAM_COLS),
        })
    games.sort(key=lambda g: (g["gameDate"], g["situation"]))

    skaters = [
        {"playerId": r["playerId"], "name": r["name"], "position": r["position"],
         "situation": r["situation"], **pick(r, SKATER_COLS)}
        for r in src["skaters"]
        if r["team"] == TEAM and r["situation"] in SITUATIONS
    ]
    shots = download(shots_url(season), 600, read_shots, raw=True)
    variance = goalie_variance(shots)
    goalies = [
        {"playerId": r["playerId"], "name": r["name"],
         "situation": r["situation"], **pick(r, GOALIE_COLS),
         "xgVar": round(variance.get((r["playerId"], r["situation"]), 0.0), 3)}
        for r in src["goalies"]
        if r["team"] == TEAM and r["situation"] in ("5on5", "all")
    ]
    league = [
        {"team": r["team"], "situation": r["situation"], "games_played": num(r["games_played"]),
         "iceTime": num(r["iceTime"]), **pick(r, TEAM_COLS)}
        for r in src["teams"] if r["situation"] in ("5on5", "5on4", "4on5")
    ]
    lines = [
        {"lineId": r["lineId"], "name": r["name"], "unit": r["position"],
         "games_played": num(r["games_played"]), "icetime": num(r["icetime"]),
         **pick(r, TEAM_COLS)}
        for r in src["lines"]
        if r["team"] == TEAM and r["situation"] == "5on5" and float(r["icetime"]) >= 600
    ]
    # Every NHL skater at 5-on-5, for league percentiles.
    league_skaters = [
        {"playerId": r["playerId"], "name": r["name"], "team": r["team"],
         "position": r["position"], "games_played": num(r["games_played"]), **pick(r, GAME_COLS)}
        for r in src["skaters"] if r["situation"] == "5on5"
    ]

    # Game logs for each Sharks skater and goalie, Sharks games only.
    def career(kind, pid):
        key = f"{kind}:{pid}"
        if key not in logs:
            logs[key] = fetch(f"{BASE}/careers/gameByGame/regular/{kind}/{pid}.csv")
        return logs[key]
    skater_games = []
    for pid in sorted({sk["playerId"] for sk in skaters}):
        for r in career("skaters", pid):
            if r["season"] != season or r["playerTeam"] != TEAM or r["situation"] not in ("5on5", "all"):
                continue
            skater_games.append({
                "playerId": pid, "gameId": r["gameId"], "gameDate": iso(r["gameDate"]),
                "opponent": r["opposingTeam"], "homeAway": r["home_or_away"].lower(),
                "situation": r["situation"], **pick(r, GAME_COLS),
            })
    skater_games.sort(key=lambda g: (g["playerId"], g["gameDate"], g["situation"]))
    goalie_games = []
    for pid in sorted({g["playerId"] for g in goalies}):
        for r in career("goalies", pid):
            if r["season"] != season or r["playerTeam"] != TEAM or r["situation"] != "all":
                continue
            goalie_games.append({
                "playerId": pid, "name": r["name"], "gameId": r["gameId"], "gameDate": iso(r["gameDate"]),
                "opponent": r["opposingTeam"], **pick(r, ["icetime", "xGoals", "goals", "ongoal"]),
            })
    goalie_games.sort(key=lambda g: (g["gameDate"], g["playerId"]))
    shot_sets, checks = build_shots(season, shots, src["teams"], logs["teamGames"], skater_games,
                                    {r["playerId"] for r in src["goalies"]}, src["skaters"], lines)

    # Official NHL standings and special teams for all teams.
    season_id = f"{season}{int(season) + 1}"
    nhl_teams = [
        {"teamFullName": t["teamFullName"], "teamId": t["teamId"], **{k: t.get(k) for k in NHL_TEAM_FIELDS}}
        for t in nhl_report("summary", season_id, False)
    ]
    # Each team's even-strength zone time from NHL EDGE.
    for t in nhl_teams:
        try:
            t.update(team_zone_row(fetch_json(EDGE_TEAM_URL.format(teamId=t["teamId"], season_id=season_id))))
        except Exception as e:
            print(f"{season}: no EDGE zone time for {t['teamFullName']}: {e}")
    # NHL EDGE puck-and-player tracking for each Sharks skater.
    seen, edge, details = set(), [], {}
    for sk in skaters:
        if sk["playerId"] in seen:
            continue
        seen.add(sk["playerId"])
        try:
            detail = details[sk["playerId"]] = fetch_json(EDGE_URL.format(playerId=sk["playerId"], season_id=season_id))
            try:
                zone_time = fetch_json(EDGE_ZONE_URL.format(playerId=sk["playerId"], season_id=season_id))
            except Exception as e:
                print(f"{season}: no EDGE zone time for {sk['name']}: {e}")
                zone_time = {}
            try:
                distance = fetch_json(EDGE_DISTANCE_URL.format(playerId=sk["playerId"], season_id=season_id))
            except Exception as e:
                print(f"{season}: no EDGE skating distance for {sk['name']}: {e}")
                distance = {}
            edge.append(edge_row(sk, detail, zone_time, distance))
        except Exception as e:  # a skater with no EDGE data
            print(f"{season}: no EDGE data for {sk['name']}: {e}")
    # Bursts per 60 and its percentile against the league, which EDGE does not publish: every NHL skater's EDGE
    # burst count (one request each, EDGE_WORKERS at a time, about a minute), ranked as EDGE ranks per-60 numbers.
    rates, missed = league_burst_rates(season_id, src["skaters"], src["teams"], details)
    for row in edge:
        rate = rates.get(row["playerId"])
        row["bursts20Per60"] = round(rate[1], 4) if rate else None
        row["bursts20Per60Pct"] = rate_percentile(row["playerId"], rates)
    pools = {g: sum(1 for x in rates.values() if x[0] == g and x[2]) for g in ("F", "D")}
    print(f"{season}: EDGE bursts per 60: burst counts for {len(rates)} NHL skaters ({missed} with none); "
          f"qualified pool {pools['F']} forwards and {pools['D']} defensemen "
          f"(at least {RATE_POOL_MINUTES_PER_TEAM_GAME} minutes a team game)")

    out = {
        "skaters": skaters, "goalies": goalies, "games": games, "league": league, "lines": lines,
        "leagueSkaters": league_skaters, "skaterGames": skater_games, "nhlTeams": nhl_teams,
        "edge": edge, "goalieGames": goalie_games, **shot_sets,
    }
    if logs.get("wantDev"):  # the current season only: past seasons are in build_dev.py's fixed history
        out["devNow"] = dev_season_rows(src["skaters"], logs)
    # MoneyPuck's and the NHL's files list players and teams in no fixed order, so put these rows in one:
    # a file whose numbers did not change then comes out byte for byte the same, and the refresh can skip it.
    for name, key in ROW_ORDER.items():
        if name in out:
            out[name].sort(key=lambda r: tuple(str(r[k]) for k in key))
    for rows in out.values():
        for row in rows:
            row["season"] = season
    through = games[-1]["gameDate"] if games else "no games yet"
    for line in checks:
        print(line)
    return out, through, checks


ROW_ORDER = {
    "skaters": ("playerId", "situation"), "goalies": ("playerId", "situation"), "league": ("team", "situation"),
    "lines": ("lineId",), "leagueSkaters": ("playerId",), "nhlTeams": ("teamId",), "edge": ("playerId",),
    "devNow": ("playerId",), "competition": ("kind", "id"), "lineGames": ("lineId", "gameId"),
}
EDGE_URL = "https://api-web.nhle.com/v1/edge/skater-detail/{playerId}/{season_id}/2"
EDGE_ZONE_URL = "https://api-web.nhle.com/v1/edge/skater-zone-time/{playerId}/{season_id}/2"
EDGE_DISTANCE_URL = "https://api-web.nhle.com/v1/edge/skater-skating-distance-detail/{playerId}/{season_id}/2"
EDGE_TEAM_URL = "https://api-web.nhle.com/v1/edge/team-zone-time-details/{teamId}/{season_id}/2"
STANDINGS_URL = "https://api-web.nhle.com/v1/standings/now"
SCHEDULE_URL = "https://api-web.nhle.com/v1/club-schedule-season/{team}/{season_id}"
NHL_FRANCHISE_ID = 29  # the Sharks in the NHL's stats API


def nhl_report_url(report, season_id, per_game, franchise_id=None, start=0):
    """One page (100 rows) of one of the NHL's team stats reports for a regular season. The API answers only
    queries in the form NHL.com's own stats pages send: every parameter below, a JSON sort that ends with
    teamId, the season as a range after the game type, and one team by its franchise id, ahead of both."""
    sort = [{"property": k, "direction": "ASC"} for k in (["gameId"] if per_game else []) + ["teamId"]]
    where = (f"franchiseId={franchise_id} and " if franchise_id else "") + \
        f"gameTypeId=2 and seasonId<={season_id} and seasonId>={season_id}"
    return (f"https://api.nhle.com/stats/rest/en/team/{report}?isAggregate=false&isGame={str(per_game).lower()}"
            f"&sort={urllib.parse.quote(json.dumps(sort, separators=(',', ':')), safe=':,')}"
            f"&start={start}&limit=100&cayenneExp={urllib.parse.quote(where, safe='=')}")


def build_standings(season_id):
    """Today's NHL standings, one row per team: what the playoff line needs (conference, division, points,
    games played and the NHL's own conference, division and wild-card order, tie-breakers applied)."""
    data = fetch_json(STANDINGS_URL)
    rows = []
    for t in data.get("standings", []):
        rows.append({
            "date": t.get("date"), "seasonId": t.get("seasonId"),
            "team": t["teamAbbrev"]["default"], "teamName": t["teamName"]["default"],
            "conference": t.get("conferenceName"), "division": t.get("divisionName"),
            "gamesPlayed": t.get("gamesPlayed"), "wins": t.get("wins"), "losses": t.get("losses"),
            "otLosses": t.get("otLosses"), "points": t.get("points"), "pointPct": t.get("pointPctg"),
            "regulationWins": t.get("regulationWins"), "regulationPlusOtWins": t.get("regulationPlusOtWins"),
            "goalDifferential": t.get("goalDifferential"),
            "leagueSequence": t.get("leagueSequence"), "conferenceSequence": t.get("conferenceSequence"),
            "divisionSequence": t.get("divisionSequence"), "wildcardSequence": t.get("wildcardSequence"),
        })
    rows.sort(key=lambda r: r["team"])
    if rows and str(rows[0]["seasonId"]) != season_id:
        print(f"standingsNow: the NHL's standings are for {rows[0]['seasonId']}, not {season_id}")
    return rows


def nhl_report(report, season_id, per_game, franchise_id=None):
    """Every row of one of the NHL's team stats reports for a regular season, page by page (100 rows a page):
    per game (one row per team per game) or per season (one row per team)."""
    rows, start = [], 0
    while True:
        page = fetch_json(nhl_report_url(report, season_id, per_game, franchise_id, start))
        rows.extend(page["data"])
        start += 100
        if not page["data"] or start >= page.get("total", 0):
            return rows


def build_special(season):
    """The Sharks' power play and penalty kill game by game, and the league's totals for the season, from
    the NHL's official per-game and per-season reports: opportunities, times shorthanded and goals, so the
    dashboard's PP% and PK% over any run of games is a ratio of the NHL's own counts."""
    season_id = f"{season}{int(season) + 1}"
    pp = {r["gameId"]: r for r in nhl_report("powerplay", season_id, True, NHL_FRANCHISE_ID)}
    pk = {r["gameId"]: r for r in nhl_report("penaltykill", season_id, True, NHL_FRANCHISE_ID)}
    if set(pp) != set(pk):
        raise IOError(f"{season}: the power-play and penalty-kill reports list different games")
    rows = []
    for gid in sorted(pp, key=lambda g: (pp[g]["gameDate"], g)):
        a, b = pp[gid], pk[gid]
        rows.append({
            "season": season, "team": TEAM, "gameId": gid, "gameDate": a["gameDate"],
            "opponent": a["opponentTeamAbbrev"], "homeAway": "home" if a["homeRoad"] == "H" else "away",
            "ppOpportunities": a["ppOpportunities"], "ppGoalsFor": a["powerPlayGoalsFor"],
            "shGoalsAgainst": a["shGoalsAgainst"], "ppTimeOnIce": a["ppTimeOnIcePerGame"],
            "timesShorthanded": b["timesShorthanded"], "ppGoalsAgainst": b["ppGoalsAgainst"],
            "shGoalsFor": b["shGoalsFor"], "pkTimeOnIce": b["pkTimeOnIcePerGame"],
        })
    # All 32 teams' season totals, summed: the league's power play (and so its penalty kill) to date.
    league_pp = nhl_report("powerplay", season_id, False)
    league_pk = nhl_report("penaltykill", season_id, False)
    total = lambda part, k: sum(r[k] or 0 for r in part)
    rows.append({
        "season": season, "team": "NHL", "teams": len(league_pp), "teamGames": total(league_pp, "gamesPlayed"),
        "ppOpportunities": total(league_pp, "ppOpportunities"), "ppGoalsFor": total(league_pp, "powerPlayGoalsFor"),
        "shGoalsAgainst": total(league_pp, "shGoalsAgainst"),
        "timesShorthanded": total(league_pk, "timesShorthanded"), "ppGoalsAgainst": total(league_pk, "ppGoalsAgainst"),
        "shGoalsFor": total(league_pk, "shGoalsFor"),
    })
    return rows


def build_schedule(season_id):
    """The Sharks' regular-season games this season, played and to come: date, puck drop (UTC, with the
    venue's UTC offset and time zone for its local time), home or away, opponent, and the final score."""
    data = fetch_json(SCHEDULE_URL.format(team=TEAM, season_id=season_id))
    rows = []
    for g in data.get("games", []):
        if g.get("gameType") != 2:
            continue
        home = g["homeTeam"]["abbrev"] == TEAM
        me, them = (g["homeTeam"], g["awayTeam"]) if home else (g["awayTeam"], g["homeTeam"])
        rows.append({
            "gameId": g["id"], "gameDate": g.get("gameDate"), "startTimeUTC": g.get("startTimeUTC"),
            "venueUTCOffset": g.get("venueUTCOffset"), "venueTimezone": g.get("venueTimezone"),
            "venue": (g.get("venue") or {}).get("default"), "homeAway": "home" if home else "away",
            "opponent": them["abbrev"],
            "opponentName": f"{them['placeName']['default']} {them['commonName']['default']}",
            "gameState": g.get("gameState"), "scheduleState": g.get("gameScheduleState"),
            "goalsFor": me.get("score"), "goalsAgainst": them.get("score"),
            "lastPeriodType": (g.get("gameOutcome") or {}).get("lastPeriodType"),
        })
    rows.sort(key=lambda r: (r["startTimeUTC"] or "", r["gameId"]))
    return rows


# Files built from the NHL's APIs alone, which --only can build without the MoneyPuck seasons.
NHL_ONLY = ("specialGames", "standingsNow", "schedule")
INPUTS = {
    "skaters": f"{BASE}/seasonSummary/<season>/regular/skaters.csv",
    "goalies": f"{BASE}/seasonSummary/<season>/regular/goalies.csv and the season's shot file, "
               f"{BASE}/shots/shots_<season>.csv (seasons before 2025: "
               "https://peter-tanner.com/moneypuck/downloads/shots_<season>.zip), for each goalie's xgVar",
    "games": f"{BASE}/careers/gameByGame/regular/teams/{TEAM}.csv",
    "league": f"{BASE}/seasonSummary/<season>/regular/teams.csv",
    "lines": f"{BASE}/seasonSummary/<season>/regular/lines.csv",
    "leagueSkaters": f"{BASE}/seasonSummary/<season>/regular/skaters.csv",
    "skaterGames": f"{BASE}/careers/gameByGame/regular/skaters/<playerId>.csv",
    "nhlTeams": nhl_report_url("summary", "<seasonId>", False).replace("%3CseasonId%3E", "<seasonId>") + " and "
                + EDGE_TEAM_URL.replace("{teamId}", "<teamId>").replace("{season_id}", "<seasonId>"),
    "edge": EDGE_URL.replace("{playerId}", "<playerId>").replace("{season_id}", "<seasonId>") + ", "
            + EDGE_ZONE_URL.replace("{playerId}", "<playerId>").replace("{season_id}", "<seasonId>") + " and "
            + EDGE_DISTANCE_URL.replace("{playerId}", "<playerId>").replace("{season_id}", "<seasonId>")
            + "; bursts20Per60 is the skater-detail burst count over the all-situations icetime in "
            f"{BASE}/seasonSummary/<season>/regular/skaters.csv, and bursts20Per60Pct ranks it against every NHL "
            "skater's (skater-detail for each) the way EDGE ranks its per-60 numbers: forwards and defensemen apart, "
            f"against those with at least {RATE_POOL_MINUTES_PER_TEAM_GAME} minutes per game their team has played "
            f"({BASE}/seasonSummary/<season>/regular/teams.csv), as the share of that pool below him over its size "
            "less one",
    "goalieGames": f"{BASE}/careers/gameByGame/regular/goalies/<playerId>.csv",
    "shots": f"{BASE}/shots/shots_<season>.csv (seasons before 2025: "
             "https://peter-tanner.com/moneypuck/downloads/shots_<season>.zip), the Sharks' games only, joined to "
             + SHIFT_URL.replace("{gameId}", "<gameId>") + " for the Sharks skaters on the ice at 5-on-5 (for a game "
             "it has none for, the NHL's HTML time-on-ice report, "
             + TOI_URL.replace("{season}{next}", "<season><season+1>").replace("{side}", "<H|V>")
             .replace("{game}", "<game>") + ", with sweater numbers matched to player ids in "
             + PBP_URL.replace("{gameId}", "<gameId>") + ")",
    "shotGrid": f"{BASE}/shots/shots_<season>.csv (seasons before 2025: "
                "https://peter-tanner.com/moneypuck/downloads/shots_<season>.zip), every regular-season "
                f"unblocked attempt, per 60 of team time from {BASE}/seasonSummary/<season>/regular/teams.csv",
    "shotTeams": f"{BASE}/shots/shots_<season>.csv (seasons before 2025: "
                 "https://peter-tanner.com/moneypuck/downloads/shots_<season>.zip) and "
                 f"{BASE}/seasonSummary/<season>/regular/teams.csv",
    "shotGames": f"{BASE}/careers/gameByGame/regular/teams/{TEAM}.csv, with each game's 5-on-5 attempts and xG "
                 f"by class from {BASE}/shots/shots_<season>.csv (seasons before 2025: "
                 "https://peter-tanner.com/moneypuck/downloads/shots_<season>.zip)",
    "devNow": f"{BASE}/seasonSummary/<season>/regular/skaters.csv (5on5 and all rows) with birth dates from "
              f"{BASE}/playerBios/allPlayersLookup.csv, or "
              + DEV_LANDING_URL.replace("{playerId}", "<playerId>") + " for a skater the lookup lacks",
    "standingsNow": STANDINGS_URL + " (today's standings, current season only)",
    "schedule": SCHEDULE_URL.replace("{team}", TEAM).replace("{season_id}", "<seasonId>")
                + " (regular-season games only, current season only)",
    "specialGames": nhl_report_url("powerplay", "<seasonId>", True, NHL_FRANCHISE_ID, "<start>")
                    .replace("%3CseasonId%3E", "<seasonId>")
                    + " and the same for penaltykill (the Sharks' games), and both with isGame=false for every team "
                      "(summed into the NHL row)",
    "competition": SHIFT_URL.replace("{gameId}", "<gameId>") + " for both teams' shifts in each Sharks game (for a "
                   "game it has none for, the NHL's HTML time-on-ice reports for both teams, "
                   + TOI_URL.replace("{season}{next}", "<season><season+1>").replace("{side}", "<H|V>")
                   .replace("{game}", "<game>") + ", with sweater numbers matched to player ids in "
                   + PBP_URL.replace("{gameId}", "<gameId>") + "); each NHL forward's tier on their team from their "
                   f"5-on-5 ice time per game in {BASE}/seasonSummary/<season>/regular/skaters.csv (top three: top "
                   "line; next three: middle; the rest: depth; cuts from forwards with a quarter of their team's "
                   f"games, at most 5, in {BASE}/seasonSummary/<season>/regular/teams.csv); an opposing line is top "
                   "when two or more of its forwards are top-line forwards, depth when two or more are depth, middle "
                   "otherwise; 5-on-5 seconds are those with five skaters and a goalie on each side; the attempts, "
                   f"expected goals (raw, and flurry-discounted) and goals are the 5-on-5 shots in {BASE}/shots/"
                   "shots_<season>.csv (seasons before 2025: https://peter-tanner.com/moneypuck/downloads/"
                   "shots_<season>.zip) by who was on the ice at the shot's second; lines and pairings are "
                   f"MoneyPuck's in {BASE}/seasonSummary/<season>/regular/lines.csv",
    "lineGames": "the competition file's 5-on-5 minutes, unblocked attempts, expected goals (raw, and "
                 "flurry-discounted) and goals for and against, game by game, for each of MoneyPuck's lines and "
                 f"pairings in {BASE}/seasonSummary/<season>/regular/lines.csv: every second its members were on the "
                 "ice together at 5-on-5 in " + SHIFT_URL.replace("{gameId}", "<gameId>") + " (or the NHL's HTML "
                 "time-on-ice reports), and every 5-on-5 shot in the shot file at one of those seconds",
    "shotSkaters": f"{BASE}/shots/shots_<season>.csv (seasons before 2025: "
                   "https://peter-tanner.com/moneypuck/downloads/shots_<season>.zip), the Sharks' own shots, "
                   f"with 5-on-5 time from {BASE}/careers/gameByGame/regular/skaters/<playerId>.csv",
}


def main():
    args = sys.argv[1:]
    suffix = ""
    if "--suffix" in args:
        i = args.index("--suffix")
        suffix = args[i + 1]
        del args[i:i + 2]
    only = None
    if "--only" in args:
        i = args.index("--only")
        only = set(args[i + 1].split(","))
        del args[i:i + 2]
        if only - set(NHL_ONLY):
            sys.exit(f"--only takes {', '.join(NHL_ONLY)}")
    out_dir = args[0]
    today = datetime.date.today()
    seasons = args[1:] or [str(today.year if today.month >= 9 else today.year - 1)]

    logs, combined, throughs, checks = {"wantDev": not suffix}, {}, [], []
    for season in seasons if only is None else []:
        rows, through, season_checks = build_season(season, logs)
        throughs.append(f"{season}: {through}")
        checks.extend(season_checks)
        for name, part in rows.items():
            combined.setdefault(name, []).extend(part)
        print(f"{season}: games through {through}")

    # Today's standings and the Sharks' schedule, for the Overview's playoff line and next game. Current-season
    # build only, and a failure here skips these two files without stopping the rest.
    if not suffix and len(seasons) == 1:
        season_id = f"{seasons[0]}{int(seasons[0]) + 1}"
        for name, build in (("standingsNow", build_standings), ("schedule", build_schedule)):
            if only is not None and name not in only:
                continue
            try:
                combined[name] = build(season_id)
            except Exception as e:  # noqa: BLE001: report and carry on; the other files don't depend on these
                print(f"{name}: skipped, not written ({e})")
    # The Sharks' power play and penalty kill game by game, for every season built. A failure for any season
    # skips this file only, so it never holds some seasons and not others.
    special_through = []
    if only is None or "specialGames" in only:
        try:
            combined["specialGames"] = [r for season in seasons for r in build_special(season)]
            for season in seasons:
                dates = [r["gameDate"] for r in combined["specialGames"] if r["season"] == season and r.get("gameDate")]
                special_through.append(f"{season}: {dates[-1] if dates else 'no games yet'}")
        except Exception as e:  # noqa: BLE001: report and carry on; the other files don't depend on this
            print(f"specialGames: skipped, not written ({e})")

    # Compact JSON: column names once, then one list of values per row.
    code = open(os.path.abspath(__file__), encoding="utf-8").read()
    # The script's code goes in the games file's notes only (the file every view loads); each other file names it
    # by its sha256, so readers can still check which code built it without every file carrying 80+ KB of it.
    holder = "games" if "games" in combined else next(iter(combined), "")
    code_ref = (f"Built by build_data.py, sha256 {hashlib.sha256(code.encode('utf-8')).hexdigest()}. "
                f"Its code is in the notes of the {holder}{suffix} file built in the same run.")
    # When these files were made, in UTC; the dashboard shows it as "Updated". Only the games file carries it,
    # so that the others stay byte for byte the same while their numbers do.
    built = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    os.makedirs(out_dir, exist_ok=True)
    for name, rows in combined.items():
        columns = []
        for row in rows:
            for c in row:
                if c not in columns:
                    columns.append(c)
        meta = [
            {"label": "build_data.py", "value": code, "type": "code", "lang": "python"} if name == holder
            else {"label": "build_data.py", "value": code_ref},
            {"label": "Input", "value": INPUTS[name]},
            {"label": "Seasons", "value": ", ".join(seasons)},
            {"label": "Games through", "value": "; ".join(special_through if name == "specialGames" else throughs)},
        ]
        if name == "games":
            meta.append({"label": "Built", "value": built})
        if name.startswith("shot"):
            meta.append({"label": "Shot-map settings", "value": (
                f"Gaussian kernel sigma {SIGMA:g} ft on a {CELL} ft grid, x {GRID_X[0]} to {GRID_X[1]} ft, "
                f"y {GRID_Y[0]} to {GRID_Y[1]} ft (net at x = 89); slot polygon {SLOT}; inner slot {INNER}")})
            meta.append({"label": "Shot classes", "value": (
                "One class per unblocked attempt, tested in this order: rebound (MoneyPuck's shotRebound: the last "
                "event was the same team's shot on goal or miss within 3 s); rush (MoneyPuck's dictionary rule for "
                "shotRush, applied to every kind of last event: it was outside the attacking zone, x < 25 ft, within "
                "4 s); faceoff (the last event was a faceoff in the attacking zone within 4 s); other. Shot types: "
                "TIP and DEFL are grouped as Tip.")})
            meta.append({"label": "Checks", "value": "\n".join(checks)})
        payload = {"columns": columns, "rows": [[row.get(c) for c in columns] for row in rows], "meta": meta}
        with open(os.path.join(out_dir, f"{name}{suffix}.json"), "w", encoding="utf-8") as f:
            json.dump(payload, f, separators=(",", ":"))
        print(f"{name}{suffix}: {len(rows)} rows")


if __name__ == "__main__":
    main()
