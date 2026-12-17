#!/usr/bin/env python3
"""Fixed history for the dashboard's Development tab. Run once; the files never change.

devHistory  every NHL skater-season from 2008-09 to 2025-26: age, position and the season's counts
            (build_data.dev_counts), from MoneyPuck's season summaries.
devPlayers  every skater who played in those seasons or this one: name, birth date, draft, and for
            players old enough to have finished developing, what they became at ages 23-27.

The page does the rest in its calcs: league averages by season and position, era indexes,
percentile bands, same-age percentiles and comparables. This script computes the same league
averages for the outcome columns, and writes them in the meta so the page's can be checked
against them.

usage: build_dev.py OUT_DIR
"""
import csv
import datetime
import importlib.util
import io
import json
import os
import sys
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("build_data", os.path.join(HERE, "build_data.py"))
bd = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bd)  # shared: download helpers and dev_counts

HIST_URL = "https://peter-tanner.com/moneypuck/downloads/historicalOneRowPerSeason/skaters_2008_to_2024.zip"
LAST = 2025  # the last complete season (2025-26); the current one comes daily from build_data.py
LAST_URL = f"{bd.BASE}/seasonSummary/{LAST}/regular/skaters.csv"
LOOKUP_URL = f"{bd.BASE}/playerBios/allPlayersLookup.csv"
# The NHL's stats API answers only queries in the form NHL.com's own stats pages send (see nhl_report_url in
# build_data.py): these parameters in this order, a JSON sort, and the season range written upper bound first.
BIOS_URL = ("https://api.nhle.com/stats/rest/en/skater/bios?isAggregate=true&isGame=false"
            "&sort=%5B%7B%22property%22:%22playerId%22,%22direction%22:%22ASC%22%7D%5D&start={start}&limit=100"
            "&cayenneExp=gameTypeId=2%20and%20seasonId%3C=20262027%20and%20seasonId%3E=20082009")
KEEP = ["playerId", "name", "position", "situation", "games_played", "icetime", "gameScore", "I_F_goals",
        "I_F_primaryAssists", "I_F_points", "I_F_xGoals", "OnIce_F_flurryScoreVenueAdjustedxGoals",
        "OnIce_A_flurryScoreVenueAdjustedxGoals", "OnIce_F_xGoals", "OnIce_A_xGoals", "OffIce_F_xGoals",
        "OffIce_A_xGoals", "season"]
# Games per team: the 2012-13 lockout, 2019-20 stopped by the pandemic (68 to 71 games), 2020-21's 56.
SEASON_GAMES = {2012: 48, 2019: 70, 2020: 56}
games_in = lambda s: SEASON_GAMES.get(s, 82)
teams_in = lambda s: 30 if s <= 2016 else 31 if s <= 2020 else 32
POOL_MIN = 200  # 5-on-5 minutes for a season to join the comparison pool


def age_on_feb1(birth, season):
    """Age on February 1 of the season (season 2025 = 2025-26, so February 1, 2026)."""
    y, m, d = (int(x) for x in birth.split("-"))
    return (season + 1) - y - (1 if (m, d) > (2, 1) else 0)


def read_rows(text_stream):
    reader = csv.reader(text_stream)
    head = next(reader)
    at = {c: head.index(c) for c in KEEP}
    for r in reader:
        if r[at["situation"]] in ("5on5", "all"):
            yield {c: r[i] for c, i in at.items()}


def season_parts():
    raw = bd.download(HIST_URL, 900, lambda b: b, raw=True)
    z = zipfile.ZipFile(io.BytesIO(raw))
    name = [n for n in z.namelist() if n.endswith(".csv")][0]
    rows = list(read_rows(io.TextIOWrapper(z.open(name), encoding="utf-8")))
    last = [{c: r[c] for c in KEEP} for r in bd.fetch(LAST_URL) if r["situation"] in ("5on5", "all")]
    parts = {}
    for r in rows + last:
        parts.setdefault((int(r["season"]), r["playerId"]), {})[r["situation"]] = r
    return parts


def nhl_bios():
    rows, start, total = [], 0, None
    while total is None or start < total:
        page = bd.fetch_json(BIOS_URL.format(start=start))
        total = page["total"]
        rows.extend(page["data"])
        start += 100
        time.sleep(1.0)  # be gentle with the NHL's API
    return {str(r["playerId"]): r for r in rows}


def main():
    out_dir = sys.argv[1]
    parts = season_parts()
    lookup = {r["playerId"]: r for r in bd.fetch(LOOKUP_URL)}
    nhl = nhl_bios()

    def birth_of(pid):
        b = (lookup.get(pid) or {}).get("birthDate") or ""
        return b or (nhl.get(pid) or {}).get("birthDate") or ""

    # Every season row with both 5-on-5 and all-situation lines.
    hist, names, positions, missing_birth = [], {}, {}, set()
    for (season, pid), sit in sorted(parts.items()):
        if "5on5" not in sit or "all" not in sit:
            continue
        birth = birth_of(pid)
        if not birth:
            missing_birth.add(pid)
            continue
        every = sit["all"]
        names[pid], positions[pid] = every["name"], every["position"]  # the latest season's
        hist.append({"playerId": pid, "season": season, "age": age_on_feb1(birth, season),
                     "position": every["position"], **bd.dev_counts(sit["5on5"], every)})

    # League averages by season and position group, over every skater (any minutes).
    group = lambda pos: "D" if pos == "D" else "F"
    tot = {}
    for r in hist:
        t = tot.setdefault((r["season"], group(r["position"])), {k: 0.0 for k in ("gp", "t5", "tA", "p1", "pA", "ix", "gs")})
        for k in t:
            t[k] += r[k]
    norms = {key: {"pp5": 60 * t["p1"] / t["t5"], "pAll": 60 * t["pA"] / t["tA"], "ixg": 60 * t["ix"] / t["t5"],
                   "toi": t["tA"] / t["gp"], "gs": t["gs"] / t["gp"]} for key, t in tot.items()}

    def idx(r, m):
        n = norms[(r["season"], group(r["position"]))][m]
        if m == "pp5":
            v = 60 * r["p1"] / r["t5"] if r["t5"] > 0 else None
        elif m == "gs":
            v = r["gs"] / r["gp"] if r["gp"] > 0 else None
        elif m == "pAll":
            v = 60 * r["pA"] / r["tA"] if r["tA"] > 0 else None
        else:
            raise ValueError(m)
        return None if v is None else 100 * v / n

    # Ice-time rank among regulars (half the season's games or more) in each season and position group:
    # top line = top 3 forwards per team by TOI per game, top six = top 6; top pair = top 2 D, top four = top 4.
    rank = {}
    for key in norms:
        s, g = key
        regs = [r for r in hist if r["season"] == s and group(r["position"]) == g and r["gp"] >= games_in(s) / 2]
        regs.sort(key=lambda r: r["tA"] / r["gp"], reverse=True)
        for i, r in enumerate(regs, 1):
            rank[(s, r["playerId"])] = i

    by_player = {}
    for r in hist:
        by_player.setdefault(r["playerId"], []).append(r)

    players = []
    every_id = set(by_player) | set(nhl)
    for pid in sorted(every_id, key=int):
        birth = birth_of(pid)
        if not birth:
            missing_birth.add(pid)
            continue
        bio = nhl.get(pid) or {}
        seasons = by_player.get(pid, [])
        pos = positions.get(pid) or bio.get("positionCode") or ""
        row = {
            "playerId": pid, "name": names.get(pid) or bio.get("skaterFullName") or "", "birthDate": birth,
            "position": pos, "draftYear": bio.get("draftYear"), "draftRound": bio.get("draftRound"),
            "draftPick": bio.get("draftOverall"),
            # Whole career in the data: age 18 or younger in 2008-09. Finished developing: 27 or older in 2025-26.
            "full": int(age_on_feb1(birth, 2008) <= 18), "finished": int(age_on_feb1(birth, LAST) >= 27),
            "careerGp": sum(r["gp"] for r in seasons),
        }
        if row["finished"] and seasons:
            mid = [r for r in seasons if 23 <= r["age"] <= 27]
            gp = sum(r["gp"] for r in mid)
            d = pos == "D"
            top = sum(1 for r in mid if rank.get((r["season"], pid), 999) <= (2 if d else 3) * teams_in(r["season"]))
            six = sum(1 for r in mid if rank.get((r["season"], pid), 999) <= (4 if d else 6) * teams_in(r["season"]))
            role = (("Top pair" if d else "Top line") if top >= 2 else ("Top four" if d else "Top six") if six >= 2
                    else ("Third pair" if d else "Bottom six") if gp >= 150 else "Part-time" if gp > 0 else "No games at 23–27")
            t5 = sum(r["t5"] for r in mid)
            xf, xa = sum(r["xf"] for r in mid), sum(r["xa"] for r in mid)
            gsi = [(r["gp"], idx(r, "gs")) for r in mid if r["gp"] > 0]
            ppi = [(r["t5"], idx(r, "pp5")) for r in mid if r["t5"] > 0]
            full_seasons = [r for r in seasons if r["gp"] >= games_in(r["season"]) / 2]
            peak = max(full_seasons, key=lambda r: idx(r, "gs"), default=None)
            row.update({
                "gp2327": gp,
                "p82": round(82 * sum(r["pA"] for r in mid) / gp, 1) if gp else None,
                "xgf2327": round(100 * xf / (xf + xa), 1) if xf + xa > 0 else None,
                "gsIdx2327": round(sum(w * v for w, v in gsi) / sum(w for w, _ in gsi)) if gsi else None,
                "pp5Idx2327": round(sum(w * v for w, v in ppi) / t5) if ppi and t5 > 0 else None,
                "role": role, "topLine": int(top >= 2), "topSeasons": top, "sixSeasons": six,
                "peakSeason": peak["season"] if peak else None, "peakAge": peak["age"] if peak else None,
                "peakGp": peak["gp"] if peak else None, "peakPts": peak["pA"] if peak else None,
                "peakGsIdx": round(idx(peak, "gs")) if peak else None,
            })
        players.append(row)

    # Sanity: the top same-age seasons at 19, by all-situation points per 60 (era index), forwards.
    at19 = sorted((r for r in hist if r["age"] == 19 and group(r["position"]) == "F" and r["t5"] >= POOL_MIN),
                  key=lambda r: idx(r, "pAll"), reverse=True)
    pool19 = len(at19)
    checks = [
        f"devHistory: {len(hist)} skater-seasons, {sum(1 for r in hist if r['t5'] >= POOL_MIN)} with {POOL_MIN}+ 5-on-5 minutes",
        f"devPlayers: {len(players)} skaters, {sum(p['finished'] and p['full'] for p in players)} with a whole career in the data and finished developing",
        f"skaters left out for want of a birth date: {len(missing_birth)}",
        "birth dates where MoneyPuck and the NHL disagree: " + ", ".join(
            f"{pid} ({lookup[pid]['birthDate']} vs {nhl[pid]['birthDate']})" for pid in sorted(lookup)
            if pid in nhl and lookup[pid].get("birthDate") and lookup[pid]["birthDate"] != nhl[pid]["birthDate"]),
        f"forward seasons at age 19 with {POOL_MIN}+ 5-on-5 minutes: {pool19}; top 8 by all-situation points per 60 (index): "
        + "; ".join(f"{names[r['playerId']]} {r['season']}-{str(r['season'] + 1)[-2:]} {idx(r, 'pAll'):.0f}" for r in at19[:8]),
    ]
    for line in checks:
        print(line)

    code = open(os.path.abspath(__file__), encoding="utf-8").read()
    built = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    rules = ("Age is age on February 1 of the season. Seasons: 2008-09 to 2025-26. Counts: 5-on-5 and all-situation "
             "lines of MoneyPuck's season summary (build_data.py dev_counts). League averages by season and position "
             "(forwards, defence) are totals over every skater: 5-on-5 primary points and ixG per 60 of 5-on-5 time, "
             "all-situation points per 60 of all time, TOI and Game Score per game played; an era index is "
             "100 x value / that average. Role at 23-27: ranked by all-situation TOI per game among skaters who played "
             "half the season's games or more (48 in 2012-13, 70 in 2019-20, 56 in 2020-21, 82 otherwise); top line = "
             "top 3 forwards per team (30 teams to 2016-17, 31 to 2020-21, 32 since), top six = top 6, top pair = top 2 "
             "D, top four = top 4; a role needs 2 or more such seasons at 23-27; otherwise 150+ games at 23-27 is "
             "bottom six / third pair, fewer is part-time, none is 'No games at 23–27'. Peak season: the highest Game Score per game (era index) among seasons with "
             "half the season's games or more.")
    norm_rows = [[s, g, *(round(v[m], 4) for m in ("pp5", "pAll", "ixg", "toi", "gs"))] for (s, g), v in sorted(norms.items())]
    files = {
        "devHistory": (hist, f"{HIST_URL} (2008-09 to 2024-25) and {LAST_URL}; ages from devPlayers' birth dates"),
        "devPlayers": (players, f"{LOOKUP_URL} for birth date and position, the NHL's skater bios for anyone it lacks and "
                                f"for draft year, round and pick ({BIOS_URL.replace('{start}', '<start>')}), and "
                                "devHistory for the outcome columns"),
    }
    os.makedirs(out_dir, exist_ok=True)
    for name, (rows, source) in files.items():
        columns = []
        for row in rows:
            for c in row:
                if c not in columns:
                    columns.append(c)
        meta = [
            {"label": "build_dev.py", "value": code, "type": "code", "lang": "python"},
            {"label": "Input", "value": source},
            {"label": "Rules", "value": rules},
            {"label": "League averages (season, group, pp5, pAll, ixg, toi, gs)", "value": json.dumps(norm_rows)},
            {"label": "Checks", "value": "\n".join(checks)},
            {"label": "Built", "value": built},
        ]
        payload = {"columns": columns, "rows": [[row.get(c) for c in columns] for row in rows], "meta": meta}
        with open(os.path.join(out_dir, f"{name}.json"), "w", encoding="utf-8") as f:
            json.dump(payload, f, separators=(",", ":"))
        print(f"{name}: {len(rows)} rows")


if __name__ == "__main__":
    main()
