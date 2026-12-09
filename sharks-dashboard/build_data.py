"""Build the San Jose Sharks dashboard data files from MoneyPuck.

Downloads MoneyPuck's season-summary and game-by-game CSVs, keeps the
Sharks' rows (plus league-wide 5-on-5 team and skater tables for ranks and
percentiles, and each Sharks skater's game log), adds the NHL's official
team summary, each team's NHL EDGE zone time and each Sharks skater's NHL
EDGE tracking numbers, keeps only
the columns the dashboard reads, and writes one JSON file per dataset. It filters and renames nothing else: every
number is MoneyPuck's own count, so the dashboard's percentages and rates
can be traced back to these rows.

Usage: python3 build_data.py OUT_DIR [SEASON ...] [--suffix NAME]
SEASON is MoneyPuck's start year (2026 = the 2026-27 season). Left out, it is
the season under way: this year from September on, otherwise last year. Give
several to build them into the same files; every row carries its season.
--suffix is added to each file name (the dashboard keeps past seasons in
files ending in "Archive").

Files are compact JSON: {"columns": [...], "rows": [[...], ...], "meta": [...]},
which the dashboard turns back into rows.
"""

import csv
import datetime
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
import zipfile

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
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (sharks-dashboard)"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = resp.read()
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


def goalie_variance(shots):
    """Per goalie: the variance of goals allowed if every unblocked shot they faced went in with
    probability equal to its expected-goal value, sum of xG * (1 - xG). GSAx's luck band is
    +/- 1.645 * sqrt(this)."""
    var = {}
    for s in shots:
        if s["isPlayoffGame"] == "1" or not s["goalieIdForShot"] or s["goalieIdForShot"] == "0":
            continue
        gid = str(int(float(s["goalieIdForShot"])))
        p = float(s["xGoal"])
        for sit in ("all", "5on5") if is5v5(s) else ("all",):
            var[(gid, sit)] = var.get((gid, sit), 0.0) + p * (1 - p)
    return var


def strength(zone_time, code="es"):
    """The one row of an EDGE zoneTimeDetails list for a strength ("es" is even strength)."""
    return next((z for z in zone_time.get("zoneTimeDetails") or [] if z.get("strengthCode") == code), {})


def edge_row(player, d, zone_time):
    """Flatten one skater's NHL EDGE skater-detail and skater-zone-time answers into a row.
    Shares and percentiles are EDGE's own, 0-1; percentiles are against skaters at his position."""
    speed = d.get("skatingSpeed") or {}
    zone = d.get("zoneTimeDetails") or {}
    es = strength(zone_time)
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
        "shotSpeed": g(d, "topShotSpeed", "imperial"), "shotSpeedPct": g(d, "topShotSpeed", "percentile"),
        "ozTimeEs": zone.get("offensiveZoneEvPctg"), "ozTimeEsPct": zone.get("offensiveZoneEvPercentile"),
        # Even-strength time split by zone, the league average at his position, and his zone starts.
        "ozEs": es.get("offensiveZonePctg"), "nzEs": es.get("neutralZonePctg"), "dzEs": es.get("defensiveZonePctg"),
        "ozEsPct": es.get("offensiveZonePercentile"), "ozEsLeague": es.get("offensiveZoneLeagueAvg"),
        "nzEsLeague": es.get("neutralZoneLeagueAvg"), "dzEsLeague": es.get("defensiveZoneLeagueAvg"),
        "ozStarts": starts.get("offensiveZoneStartsPctg"), "ozStartsPct": starts.get("offensiveZoneStartsPctgPercentile"),
    }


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

    # Official NHL standings and special teams for all teams.
    season_id = f"{season}{int(season) + 1}"
    nhl_teams = [
        {"teamFullName": t["teamFullName"], "teamId": t["teamId"], **{k: t.get(k) for k in NHL_TEAM_FIELDS}}
        for t in fetch_json(NHL_URL.format(season_id=season_id))["data"]
    ]
    # Each team's even-strength zone time from NHL EDGE.
    for t in nhl_teams:
        try:
            t.update(team_zone_row(fetch_json(EDGE_TEAM_URL.format(teamId=t["teamId"], season_id=season_id))))
        except Exception as e:
            print(f"{season}: no EDGE zone time for {t['teamFullName']}: {e}")
    # NHL EDGE puck-and-player tracking for each Sharks skater.
    seen, edge = set(), []
    for sk in skaters:
        if sk["playerId"] in seen:
            continue
        seen.add(sk["playerId"])
        try:
            detail = fetch_json(EDGE_URL.format(playerId=sk["playerId"], season_id=season_id))
            try:
                zone_time = fetch_json(EDGE_ZONE_URL.format(playerId=sk["playerId"], season_id=season_id))
            except Exception as e:
                print(f"{season}: no EDGE zone time for {sk['name']}: {e}")
                zone_time = {}
            edge.append(edge_row(sk, detail, zone_time))
        except Exception as e:  # a skater with no EDGE data
            print(f"{season}: no EDGE data for {sk['name']}: {e}")

    out = {
        "skaters": skaters, "goalies": goalies, "games": games, "league": league, "lines": lines,
        "leagueSkaters": league_skaters, "skaterGames": skater_games, "nhlTeams": nhl_teams,
        "edge": edge, "goalieGames": goalie_games,
    }
    for rows in out.values():
        for row in rows:
            row["season"] = season
    through = games[-1]["gameDate"] if games else "no games yet"
    return out, through


NHL_URL = "https://api.nhle.com/stats/rest/en/team/summary?cayenneExp=seasonId={season_id}%20and%20gameTypeId=2"
EDGE_URL = "https://api-web.nhle.com/v1/edge/skater-detail/{playerId}/{season_id}/2"
EDGE_ZONE_URL = "https://api-web.nhle.com/v1/edge/skater-zone-time/{playerId}/{season_id}/2"
EDGE_TEAM_URL = "https://api-web.nhle.com/v1/edge/team-zone-time-details/{teamId}/{season_id}/2"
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
    "nhlTeams": NHL_URL.replace("{season_id}", "<seasonId>") + " and "
                + EDGE_TEAM_URL.replace("{teamId}", "<teamId>").replace("{season_id}", "<seasonId>"),
    "edge": EDGE_URL.replace("{playerId}", "<playerId>").replace("{season_id}", "<seasonId>") + " and "
            + EDGE_ZONE_URL.replace("{playerId}", "<playerId>").replace("{season_id}", "<seasonId>"),
    "goalieGames": f"{BASE}/careers/gameByGame/regular/goalies/<playerId>.csv",
}


def main():
    args = sys.argv[1:]
    suffix = ""
    if "--suffix" in args:
        i = args.index("--suffix")
        suffix = args[i + 1]
        del args[i:i + 2]
    out_dir = args[0]
    today = datetime.date.today()
    seasons = args[1:] or [str(today.year if today.month >= 9 else today.year - 1)]

    logs, combined, throughs = {}, {}, []
    for season in seasons:
        rows, through = build_season(season, logs)
        throughs.append(f"{season}: {through}")
        for name, part in rows.items():
            combined.setdefault(name, []).extend(part)
        print(f"{season}: games through {through}")

    # Compact JSON: column names once, then one list of values per row.
    code = open(os.path.abspath(__file__), encoding="utf-8").read()
    # When these files were made, in UTC; the dashboard shows it as "Updated".
    built = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    os.makedirs(out_dir, exist_ok=True)
    for name, rows in combined.items():
        columns = []
        for row in rows:
            for c in row:
                if c not in columns:
                    columns.append(c)
        meta = [
            {"label": "build_data.py", "value": code, "type": "code", "lang": "python"},
            {"label": "Input", "value": INPUTS[name]},
            {"label": "Seasons", "value": ", ".join(seasons)},
            {"label": "Games through", "value": "; ".join(throughs)},
            {"label": "Built", "value": built},
        ]
        payload = {"columns": columns, "rows": [[row.get(c) for c in columns] for row in rows], "meta": meta}
        with open(os.path.join(out_dir, f"{name}{suffix}.json"), "w", encoding="utf-8") as f:
            json.dump(payload, f, separators=(",", ":"))
        print(f"{name}{suffix}: {len(rows)} rows")


if __name__ == "__main__":
    main()
