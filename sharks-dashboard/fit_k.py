#!/usr/bin/env python3
"""Estimate how hard to shrink each skater rate toward its position average.

For every skater-season in the given MoneyPuck league game-by-game files (5-on-5, regular
season), split their games into odd and even (by date) and measure each metric in both halves.
Halves of the same player share their true rate but not their luck, so across players:

    covariance of the two halves                    = tau2     (spread of true rates)
    sum of (half1 - half2)^2 / sum of (1/m1 + 1/m2) = sigma2   (luck: noise variance of one minute)

where m1, m2 are each half's 5-on-5 minutes (games, for Game Score per game). Then for a
player with n minutes,

    reliability r = n / (n + k),  k = sigma2 / tau2
    shrunk        = (n * observed + k * prior) / (n + k)
    90% interval  = shrunk +/- 1.645 * sqrt(sigma2 / (n + k))

As a check, the script also bins players by half minutes and fits r = m / (m + k) to the
correlation of halves within each bin (Spearman-Brown style); both k values are written.

Usage: fit_k.py OUT.json ZIP_OR_CSV [ZIP_OR_CSV ...]
"""
import io
import json
import os
import sys
import zipfile
from datetime import datetime, timezone

import numpy as np
import pandas as pd

COLS = [
    "playerId", "gameId", "season", "position", "situation", "icetime", "I_F_points", "I_F_xGoals",
    "OnIce_F_xGoals", "OnIce_A_xGoals", "OnIce_F_flurryScoreVenueAdjustedxGoals",
    "OnIce_A_flurryScoreVenueAdjustedxGoals", "OffIce_F_xGoals", "OffIce_A_xGoals",
    # The page also tests these for a real change between the last 10 games and the rest:
    # there their noise per minute (per game for Game Score) is what counts.
    "gameScore", "OnIce_F_shotAttempts", "OnIce_A_shotAttempts", "OnIce_F_unblockedShotAttempts",
    "OnIce_A_unblockedShotAttempts", "OnIce_F_scoreAdjustedShotsAttempts", "OnIce_A_scoreAdjustedShotsAttempts",
    "OnIce_F_scoreAdjustedUnblockedShotAttempts", "OnIce_A_scoreAdjustedUnblockedShotAttempts",
    "OnIce_F_mediumDangerShots", "OnIce_F_highDangerShots", "OnIce_A_mediumDangerShots",
    "OnIce_A_highDangerShots", "OnIce_F_goals", "OnIce_A_goals", "I_F_mediumDangerShots", "I_F_highDangerShots",
    # For the Development tab: 5-on-5 primary points, and all-situation points per all-situation minute.
    "I_F_goals", "I_F_primaryAssists",
]
MIN_HALF = 30.0  # minutes of 5-on-5 in each half for a player-season to count


def read(path):
    if path.endswith(".zip"):
        z = zipfile.ZipFile(path)
        name = [n for n in z.namelist() if n.endswith(".csv")][0]
        return pd.read_csv(io.TextIOWrapper(z.open(name), encoding="utf-8"), usecols=COLS)
    return pd.read_csv(path, usecols=COLS)


def halves(df):
    df = df[df.gameId.astype(str).str[4:6] == "02"]
    # Game Score, all-situation points and all-situation minutes: carry each game's onto its 5-on-5 row.
    every = df[df.situation == "all"].set_index(["playerId", "gameId"])
    df = df[df.situation == "5on5"].copy()
    at = pd.MultiIndex.from_frame(df[["playerId", "gameId"]])
    df["gameScore"] = every["gameScore"].reindex(at).to_numpy()
    df["ptsAll"] = every["I_F_points"].reindex(at).to_numpy()
    df["minAll"] = every["icetime"].reindex(at).to_numpy() / 60.0
    df["gp"] = 1.0
    df["pos"] = np.where(df.position == "D", "D", "F")
    df = df.sort_values(["season", "playerId", "gameId"])
    df["half"] = df.groupby(["season", "playerId"]).cumcount() % 2
    df["min"] = df.icetime / 60.0
    keep = ["min", "gp", "ptsAll", "minAll"] + [c for c in COLS if c not in ("playerId", "gameId", "season", "position", "situation", "icetime")]
    g = df.groupby(["season", "playerId", "pos", "half"])[keep].sum().reset_index()
    a = g[g.half == 0].drop(columns="half").set_index(["season", "playerId", "pos"])
    b = g[g.half == 1].drop(columns="half").set_index(["season", "playerId", "pos"])
    a, b = a.align(b, join="inner", axis=0)
    ok = (a["min"] >= MIN_HALF) & (b["min"] >= MIN_HALF)
    return a[ok], b[ok]


def metrics(h):
    m = h["min"]
    out = {}
    for mode, f, a in (("raw", "OnIce_F_xGoals", "OnIce_A_xGoals"),
                       ("adj", "OnIce_F_flurryScoreVenueAdjustedxGoals", "OnIce_A_flurryScoreVenueAdjustedxGoals")):
        out[("xgf", mode)] = 100 * h[f] / (h[f] + h[a])
        out[("xgf60", mode)] = 60 * h[f] / m
        out[("xga60", mode)] = 60 * h[a] / m
    off = 100 * h.OffIce_F_xGoals / (h.OffIce_F_xGoals + h.OffIce_A_xGoals)
    out[("relxgf", "raw")] = out[("xgf", "raw")] - off
    out[("p60", "")] = 60 * h.I_F_points / m
    out[("ixg60", "")] = 60 * h.I_F_xGoals / m
    out[("cf", "raw")] = 100 * h.OnIce_F_shotAttempts / (h.OnIce_F_shotAttempts + h.OnIce_A_shotAttempts)
    out[("cf", "adj")] = 100 * h.OnIce_F_scoreAdjustedShotsAttempts / (h.OnIce_F_scoreAdjustedShotsAttempts + h.OnIce_A_scoreAdjustedShotsAttempts)
    out[("ff", "raw")] = 100 * h.OnIce_F_unblockedShotAttempts / (h.OnIce_F_unblockedShotAttempts + h.OnIce_A_unblockedShotAttempts)
    out[("ff", "adj")] = 100 * h.OnIce_F_scoreAdjustedUnblockedShotAttempts / (h.OnIce_F_scoreAdjustedUnblockedShotAttempts + h.OnIce_A_scoreAdjustedUnblockedShotAttempts)
    scf_f = h.OnIce_F_mediumDangerShots + h.OnIce_F_highDangerShots
    scf_a = h.OnIce_A_mediumDangerShots + h.OnIce_A_highDangerShots
    out[("scf", "")] = 100 * scf_f / (scf_f + scf_a)
    out[("gf", "")] = 100 * h.OnIce_F_goals / (h.OnIce_F_goals + h.OnIce_A_goals)
    out[("isc60", "")] = 60 * (h.I_F_mediumDangerShots + h.I_F_highDangerShots) / m
    out[("gsgp", "")] = h.gameScore / h.gp
    out[("pp60", "")] = 60 * (h.I_F_goals + h.I_F_primaryAssists) / m
    out[("p60all", "")] = 60 * h.ptsAll / h.minAll
    return out


def fit(x1, x2, m1, m2, season):
    # Centre each half on its season's mean so year-to-year scoring levels don't count as talent.
    d1 = x1 - x1.groupby(season).transform("mean")
    d2 = x2 - x2.groupby(season).transform("mean")
    tau2 = float((d1 * d2).mean())
    sigma2 = float(((x1 - x2) ** 2).sum() / (1 / m1 + 1 / m2).sum())
    k = sigma2 / tau2 if tau2 > 0 else float("inf")
    # Check: correlation of halves in bins of half minutes, fit r = m / (m + k_bins).
    mh = (m1 + m2) / 2
    bins = pd.qcut(mh, 8, duplicates="drop")
    pts = []
    for _, idx in mh.groupby(bins, observed=True).groups.items():
        if len(idx) < 30:
            continue
        r = np.corrcoef(d1.loc[idx], d2.loc[idx])[0, 1]
        pts.append((float(mh.loc[idx].mean()), float(r), len(idx)))
    grid = np.arange(0.5, 5000, 0.5)
    err = [sum(n * (r - m / (m + kk)) ** 2 for m, r, n in pts) for kk in grid]
    k_bins = float(grid[int(np.argmin(err))]) if pts else float("nan")
    return tau2, sigma2, k, k_bins, pts


def main():
    out_path, paths = sys.argv[1], sys.argv[2:]
    frames = [read(p) for p in paths]
    a, b = halves(pd.concat(frames, ignore_index=True))
    ma, mb = metrics(a), metrics(b)
    rows = []
    for (metric, mode) in ma:
        for pos in ("F", "D"):
            sel = a.index.get_level_values("pos") == pos
            x1, x2 = ma[(metric, mode)][sel], mb[(metric, mode)][sel]
            unit = {"gsgp": "gp", "p60all": "minAll"}.get(metric, "min")
            m1, m2 = a[unit][sel], b[unit][sel]
            season = pd.Series(a.index.get_level_values("season")[sel], index=x1.index)
            good = np.isfinite(x1) & np.isfinite(x2)
            tau2, sigma2, k, k_bins, pts = fit(x1[good], x2[good], m1[good], m2[good], season[good])
            rows.append([metric, mode, pos, {"gp": "games", "minAll": "minutes, all situations"}.get(unit, "minutes"), round(k, 1), round(k_bins, 1), round(tau2, 5), round(sigma2, 4),
                         int(good.sum()), round(500 / (500 + k), 3),
                         " ".join(f"{m:.0f}:{r:.2f}" for m, r, _ in pts)])
            print(metric, mode or "-", pos, "k", round(k), "k_bins", round(k_bins), "r@500", round(500 / (500 + k), 2))
    here = os.path.abspath(__file__)
    with open(here, encoding="utf-8") as f:
        code = f.read()
    meta = [
        {"label": "fit_k.py", "value": code, "type": "code", "lang": "python"},
        {"label": "Input", "value": "MoneyPuck league game-by-game skater files (5-on-5, regular season): "
                                    + ", ".join(os.path.basename(p) for p in paths)
                                    + " from peter-tanner.com/moneypuck/downloads/seasonPlayersSummary/skaters/"},
        {"label": "Seasons", "value": ", ".join(sorted({str(s) for s in a.index.get_level_values('season')}))},
        {"label": "Built", "value": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")},
    ]
    cols = ["metric", "xg", "pos", "per", "k", "kBins", "tau2", "sigma2", "players", "rAt500", "halfCorrByMinutes"]
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({"columns": cols, "rows": rows, "meta": meta}, f, separators=(",", ":"))


if __name__ == "__main__":
    main()
