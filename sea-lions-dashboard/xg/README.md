# The dashboard's expected-goals (xG) model

**What it is.** For every PWHL shot on goal, the chance that it goes in, given where it was taken from and
how. A shot from the slot on a rebound might be worth 0.25 goals and a wrist shot from the point 0.02.
Adding those up over a game, a player or a season gives the goals you'd expect from the shots taken,
which is less noisy than goals themselves and says something about who is creating chances.

**Files.**

- `train_xg.py` fits the model. It runs once, offline, and needs numpy and scikit-learn (and pyreadr for
  the comparison with fastRhockey). It builds every shot's features with `build_pwhl.py`'s own code, so
  the model is trained on exactly what the dashboard applies it to.
- `model.json` is the frozen result: the coefficients, the spline knots, the feature definitions and the
  validation numbers below. `build_pwhl.py` reads it and applies it with nothing but the standard library.

```bash
python3 -I sea-lions-dashboard/build_pwhl.py OUT 2023 2024 2025 --suffix Archive --cache CACHE
python3 -I sea-lions-dashboard/xg/train_xg.py CACHE --fastrhockey RDS_DIR --out sea-lions-dashboard/xg
```

## What goes in

Trained on **15,405 shots on goal and 1,208 goals** from the three finished regular seasons, 2023-24,
2024-25 and 2025-26. Left out: blocked shots (the model is for shots that reach the net), shots into an
empty net, penalty shots and shootouts, and the 1% of shots with no location.

| Feature | In plain words |
|---|---|
| Distance | Feet from the shot to the middle of the goal line. A smooth curve (a restricted cubic spline, 4 knots), not a straight line, so it can flatten out far away. |
| Angle | How far off straight-on, 0° in front of the net to 90° from the goal line. Also a smooth curve. |
| Shot type | Wrist, snap, slap, backhand, tip, or "Default". Default means the scorer didn't record a type: 31% of shots. |
| Strength | 5-on-5, power play, shorthanded, or other (4-on-4, 3-on-3 overtime), from the dashboard's strength-state machine. |
| Rebound | The same team had a shot on goal in the previous 3 seconds. |
| Rush | The event just before, within 4 seconds, was outside the attacking zone. A stand-in: the feed records no zone entries. |
| Time since the previous event | log(1 + seconds), capped at 60. |

What it can't see, because the feed doesn't record it: missed shots, passes before the shot (a
cross-crease pass is worth far more than its location says), screens, deflection points, and shot speed.

## How good is it

Checked by **leaving one season out**: fit on two seasons, predict the third, three times over. Lower
log loss is better; AUC is how often a goal gets a higher xG than a save (0.5 is a coin flip).

| Held-out season | Shots | Goals | Model log loss | Model AUC | Distance-only log loss | Distance-only AUC | fastRhockey log loss | fastRhockey AUC |
|---|---|---|---|---|---|---|---|---|
| 2023-24 | 4,067 | 311 | 0.2535 | 0.697 | 0.2612 | 0.659 | 0.2528 | 0.693 |
| 2024-25 | 4,805 | 411 | 0.2687 | 0.719 | 0.2776 | 0.675 | 0.2698 | 0.711 |
| 2025-26 | 6,533 | 486 | 0.2411 | 0.740 | 0.2473 | 0.705 | 0.2400 | 0.742 |
| **All three** | 15,405 | 1,208 | **0.2530** | **0.719** (mean) | 0.2604 | 0.680 | 0.2527 | 0.715 |

- It clearly beats a **distance-only** model (the same spline on distance alone).
- It is about as good as **fastRhockey's** `pwhl_xg_pbp` values on the very same shots (all 15,405
  matched on game, period, second and shooter): slightly better AUC, the same log loss to the third
  decimal. fastRhockey's numbers were not held out the way ours were (we don't know which games its model
  was fitted on), so if anything that comparison flatters fastRhockey.
- AUC around 0.72 is typical for a model of shots on goal: without missed shots, the easy separation
  between hopeless long shots and good ones is partly gone already.

**Calibration** (the three held-out seasons together): do shots rated x% go in x% of the time?

| xG range | Shots | Mean xG | Actual goal rate |
|---|---|---|---|
| 0–2% | 1,361 | 1.4% | 1.2% |
| 2–4% | 3,356 | 3.0% | 2.8% |
| 4–6% | 2,756 | 5.0% | 4.4% |
| 6–8% | 2,111 | 6.9% | 7.2% |
| 8–10% | 1,656 | 9.0% | 9.8% |
| 10–15% | 2,350 | 12.2% | 13.3% |
| 15–20% | 991 | 17.1% | 16.1% |
| 20–30% | 610 | 24.1% | 21.1% |
| 30%+ | 214 | 36.1% | 29.4% |

Well calibrated up to about 20%. **The top end runs hot**: the 214 shots rated above 30% scored 29% of the
time. Those are mostly rebounds and rush chances in close, where the flags stack up, so a single big
chance can be overstated by a few hundredths of a goal.

**Season to season**, summed xG against actual goals (in-sample, with the final model): 2023-24 319 vs 311,
2024-25 375 vs 411, 2025-26 514 vs 486; all three together 1,208.0 vs 1,208 exactly, as a logistic
regression with an intercept must. The 2024-25 shortfall is a season of real hot shooting, or a change in
how scorers recorded locations, that the model can't know about. The daily build checks the three-season
total and fails if it drifts more than 2% (that would mean the build computes a feature differently from
this script).

## Coefficients

Log-odds, from `model.json` (5-on-5 wrist shot, no rebound or rush, is the reference):

| Term | Coefficient | Reads as |
|---|---|---|
| Rebound | +0.90 | about 2.5× the odds |
| Rush | +0.85 | about 2.3× the odds |
| Slap shot | +0.56 | vs wrist |
| Power play | +0.42 | |
| 4-on-4 / 3-on-3 | +0.39 | open ice |
| Snap shot | +0.33 | |
| Shorthanded | +0.33 | short-handed chances are often breakaways and odd-man rushes |
| Default (unrecorded) type | +0.22 | |
| Tip | +0.14 | |
| Backhand | −0.25 | |
| Time since previous event | +0.03 per log-second | almost nothing |

Distance and angle enter as splines, so their coefficients don't read alone. For a 5-on-5 wrist shot with
no rebound or rush: 14% at 10 feet straight on, 9% at 20 feet, 4% at 40 feet; from 45° off-centre,
9%, 6% and 3%.

## When to refit

Once a season, at the rollover: add the season just finished, rerun `train_xg.py`, and rebuild every
archive with the new `model.json` so that all seasons are on one model. Between refits the current
season is scored with frozen coefficients, and its summed xG is shown beside its goals as information.
