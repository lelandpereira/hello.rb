"""Fit the Sea Lions dashboard's expected-goals (xG) model and freeze it to xg/model.json.

Offline, one-off: this script needs numpy and scikit-learn (the daily build_pwhl.py does not; it applies
the frozen coefficients with the standard library). It reads finished games from build_pwhl.py's cache,
builds every shot's features with build_pwhl.py's own code, and so trains on exactly what the build
applies the model to.

    python3 -I xg/train_xg.py CACHE_DIR [--fastrhockey DIR] [--out xg]

CACHE_DIR is the --cache directory of build_pwhl.py after it has built the training seasons (for example
`build_pwhl.py OUT 2023 2024 2025 --suffix Archive --cache CACHE_DIR`). --fastrhockey is a folder with
fastRhockey's pwhl_xg_pbp_<end year>.rds files (from the sportsdataverse-data release `pwhl_xg_pbp`) to
compare against; reading them needs the pyreadr package.

Which shots: shots on goal (goals included) with a location, at any strength except an empty net, from
every completed PWHL regular season. Blocked attempts are left out (the model is for unblocked shots), and
the feed records no missed shots, so "unblocked" here means on goal. Penalty shots and shootouts are out.
"""

import gzip
import json
import math
import os
import sys

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss, roc_auc_score

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import build_pwhl as B  # noqa: E402

TYPES = ["Wrist", "Snap", "Slap", "Backhand", "Tip", "Default"]  # Wrist is the reference level
STRENGTHS = ["5v5", "PP", "PK", "OTH"]                          # 5v5 is the reference level
SINCE_CAP, SINCE_FILL = 60, 30


def sched_from_entry(entry):
    box = entry["box"]
    return {"id": entry["game_id"], "home_team": box["homeTeam"]["info"]["id"],
            "visiting_team": box["visitingTeam"]["info"]["id"], "final": "1"}


def load_shots(cache_dir, season_ids):
    """Every shot attempt in the cached games, as build_pwhl.game_rows writes them (no model applied)."""
    rows = []
    for start, sid in season_ids.items():
        folder = os.path.join(cache_dir, f"season{sid}")
        for fn in sorted(os.listdir(folder)):
            with gzip.open(os.path.join(folder, fn), "rt", encoding="utf-8") as f:
                entry = json.load(f)
            g = B.parse_game(entry, sched_from_entry(entry))
            tl = B.build_timeline(g)
            for r in B.game_rows(g, tl, None, start)["shots"]:
                rows.append(r)
    return rows


def spline_terms(var, values, nknots=4):
    qs = [5, 35, 65, 95] if nknots == 4 else list(np.linspace(5, 95, nknots))
    knots = [round(float(np.percentile(values, q)), 2) for q in qs]
    lo, hi = round(float(np.percentile(values, 0.5)), 2), round(float(np.percentile(values, 99.5)), 2)
    return [{"name": f"{var}_s{i}", "kind": "spline", "var": var, "knots": knots, "lo": lo, "hi": hi, "index": i}
            for i in range(nknots - 1)]


def make_spec(train, full=True):
    terms = spline_terms("dist", [r["dist"] for r in train])
    if full:
        terms += spline_terms("angle", [r["angle"] for r in train])
        terms += [{"name": f"type_{t}", "kind": "level", "var": "type", "level": t} for t in TYPES[1:]]
        terms += [{"name": f"str_{s}", "kind": "level", "var": "strength", "level": s} for s in STRENGTHS[1:]]
        terms += [{"name": "rebound", "kind": "flag", "var": "rebound"}, {"name": "rush", "kind": "flag", "var": "rush"},
                  {"name": "since_log", "kind": "since_log", "cap": SINCE_CAP, "fill": SINCE_FILL}]
    return {"terms": terms}


def features_of(r):
    return {"dist": r["dist"], "angle": r["angle"], "type": r["type"] if r["type"] in TYPES else "Default",
            "rebound": bool(r["rebound"]), "rush": bool(r["rush"]), "since": r["since"]}


def matrix(rows, spec):
    names = [t["name"] for t in spec["terms"]]
    X = np.array([[B.design_row(features_of(r), r["bucket"], spec)[n] for n in names] for r in rows], dtype=float)
    y = np.array([r["goal"] for r in rows], dtype=int)
    return X, y, names


def fit(rows, spec):
    X, y, names = matrix(rows, spec)
    m = LogisticRegression(C=1e6, max_iter=5000, tol=1e-8)
    m.fit(X, y)
    return {"intercept": float(m.intercept_[0]), "coef": {n: float(c) for n, c in zip(names, m.coef_[0])}, "spec": spec}


def predict(model, rows):
    return np.array([B.xg_value(model, features_of(r) | {"x": 0}, r["bucket"]) for r in rows])


def calibration(p, y, bins=(0, .02, .04, .06, .08, .10, .15, .20, .30, 1.01)):
    out = []
    for lo, hi in zip(bins[:-1], bins[1:]):
        m = (p >= lo) & (p < hi)
        if m.sum():
            out.append({"bin": f"{lo:.2f}-{min(hi, 1):.2f}", "shots": int(m.sum()), "xg": round(float(p[m].sum()), 1),
                        "goals": int(y[m].sum()), "mean_xg": round(float(p[m].mean()), 4), "goal_rate": round(float(y[m].mean()), 4)})
    return out


def metrics(p, y):
    return {"shots": int(len(y)), "goals": int(y.sum()), "xg": round(float(p.sum()), 1),
            "log_loss": round(float(log_loss(y, p)), 4), "auc": round(float(roc_auc_score(y, p)), 4)}


def fastrhockey_xg(folder, shots):
    """fastRhockey's own xG for the same shots, matched on game, period, time and shooter."""
    import pyreadr
    keyed = {}
    for start in sorted({r["season"] for r in shots}):
        path = os.path.join(folder, f"pwhl_xg_pbp_{start + 1}.rds")
        if not os.path.exists(path):
            continue
        df = list(pyreadr.read_r(path).values())[0]
        for g, per, sfs, pid, xg in zip(df.game_id, df.period_of_game, df.sec_from_start, df.player_id, df.xg):
            try:
                keyed[(int(g), int(per), int(sfs), int(pid))] = float(xg)
            except (TypeError, ValueError):
                continue
    out = []
    for r in shots:
        sfs = (r["period"] - 1) * 1200 + r["t"]
        out.append(keyed.get((r["gameId"], r["period"], sfs, r["shooterId"] or -1)))
    return out


def main():
    args = sys.argv[1:]
    fr_dir, out_dir = None, HERE
    if "--fastrhockey" in args:
        i = args.index("--fastrhockey"); fr_dir = args[i + 1]; del args[i:i + 2]
    if "--out" in args:
        i = args.index("--out"); out_dir = args[i + 1]; del args[i:i + 2]
    cache_dir = args[0]
    client = B.Client(pause=1.0)
    seasons = B.season_table(client)
    current = B.default_season(seasons)
    training = sorted(y for y in seasons if y < current and os.path.isdir(os.path.join(cache_dir, f"season{seasons[y]['id']}")))
    season_ids = {y: seasons[y]["id"] for y in training}
    print("training seasons:", [B.season_label(y) for y in training])
    allshots = load_shots(cache_dir, season_ids)
    usable = [r for r in allshots if r["event"] != "block" and r["dist"] is not None and r["bucket"] != "EN"]
    print(f"{len(allshots)} shot attempts; {len(usable)} usable unblocked shots, {sum(r['goal'] for r in usable)} goals")

    fr = fastrhockey_xg(fr_dir, usable) if fr_dir else [None] * len(usable)
    folds = []
    for held in training:
        train = [r for r in usable if r["season"] != held]
        test = [r for r in usable if r["season"] == held]
        y = np.array([r["goal"] for r in test])
        res = {"held_out": B.season_label(held)}
        for name, full in (("model", True), ("distance_only", False)):
            m = fit(train, make_spec(train, full))
            p = predict(m, test)
            res[name] = metrics(p, y)
            if name == "model":
                res["calibration"] = calibration(p, y)
        idx = [i for i, r in enumerate(usable) if r["season"] == held and fr[i] is not None]
        if idx:
            pf = np.clip(np.array([fr[i] for i in idx]), 1e-6, 1 - 1e-6)
            yf = np.array([usable[i]["goal"] for i in idx])
            sub = [usable[i] for i in idx]
            # our held-out predictions on exactly the shots fastRhockey covers
            m = fit(train, make_spec(train, True))
            res["fastrhockey"] = metrics(pf, yf) | {"matched_share": round(len(idx) / len(test), 3)}
            res["model_on_matched"] = metrics(predict(m, sub), yf)
        folds.append(res)
        print(json.dumps(res, indent=None)[:600])

    final = fit(usable, make_spec(usable, True))
    p_all = predict(final, usable)
    y_all = np.array([r["goal"] for r in usable])
    per_season = {}
    for yr in training:
        m = np.array([r["season"] == yr for r in usable])
        per_season[B.season_label(yr)] = {"xg": round(float(p_all[m].sum()), 1), "goals": int(y_all[m].sum())}

    def pooled(key):
        tot = [f[key] for f in folds if key in f]
        n = sum(t["shots"] for t in tot)
        return {"shots": n, "log_loss": round(sum(t["log_loss"] * t["shots"] for t in tot) / n, 4),
                "auc_mean": round(sum(t["auc"] for t in tot) / len(tot), 4)} if tot else None

    model = {
        "name": "Sea Lions dashboard PWHL xG",
        "version": 1,
        "fitted_on": B.datetime.date.today().isoformat(),
        "training_seasons": training,
        "training_season_labels": [B.season_label(y) for y in training],
        "shots": int(len(usable)), "goals": int(y_all.sum()),
        "what": "Probability that a PWHL shot on goal is a goal. Logistic regression; shots on goal only (the feed has no missed shots), no empty nets, no penalty shots or shootouts.",
        "features": {
            "dist": "feet from the shot to the centre of the goal line (89 ft from centre ice); restricted cubic spline, 4 knots",
            "angle": "degrees off the line through the middle of the net (0 = straight on, 90 = from the goal line); restricted cubic spline, 4 knots",
            "type": "the feed's shot type: Wrist (reference), Snap, Slap, Backhand, Tip, or Default (not recorded)",
            "strength": "5v5 (reference), PP (more skaters), PK (fewer), OTH (4v4, 3v3)",
            "rebound": "the same team had a shot on goal within the previous 3 seconds",
            "rush": "the previous event, within 4 seconds, was outside the attacking zone (a proxy: the feed has no zone entries)",
            "since_log": f"log(1 + seconds since the previous event), capped at {SINCE_CAP}; {SINCE_FILL} when unknown",
        },
        "intercept": final["intercept"], "coef": final["coef"], "spec": final["spec"],
        "validation": {"method": "leave one season out", "pooled_model": pooled("model"),
                       "pooled_distance_only": pooled("distance_only"), "pooled_fastrhockey": pooled("fastrhockey"),
                       "pooled_model_on_fastrhockey_shots": pooled("model_on_matched"), "folds": folds},
        "in_sample_sum_check": per_season,
    }
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "model.json"), "w", encoding="utf-8") as f:
        json.dump(model, f, indent=1)
    print("pooled:", json.dumps(model["validation"]["pooled_model"]), json.dumps(model["validation"]["pooled_distance_only"]),
          json.dumps(model["validation"]["pooled_fastrhockey"]), json.dumps(model["validation"]["pooled_model_on_fastrhockey_shots"]))
    print("coefficients:", json.dumps({k: round(v, 3) for k, v in final["coef"].items()}), "intercept", round(final["intercept"], 3))
    print("in-sample sums:", per_season)


if __name__ == "__main__":
    main()
