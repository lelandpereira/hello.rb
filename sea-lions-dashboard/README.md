# Sea Lions Dashboard: data build

The data behind the **Sea Lions Dashboard** (https://claude.ai/artifact/3gv6mCN11zPTSrQ5e9y7Ab) is built here. It is an analytics dashboard for the San Jose Sea Lions (PWHL, first season 2026-27). The dashboard is an Artifact made from the "Data" dashboard type. Its page lives in the artifact's own database (`files/<name>` documents), and `page/` here is the source copy of those files.

| Path | What it is |
|---|---|
| `build_pwhl.py` | The refresh build. Standard-library Python only. It downloads from the PWHL's HockeyTech feed and writes one compact JSON file per dataset. |
| `xg/` | The expected-goals model: `train_xg.py` (offline, uses numpy/scikit-learn), the frozen `model.json` that `build_pwhl.py` applies, and a README with the validation. |
| `tests/` | Unit tests for the strength state machine and the reconciliation checks, plus two real games as fixtures. |
| `page/` | `index.html`, `sl.css`, `sl-data.js` (loaders and calculations), `sl-draw.js` (everything the data decides), `sl-ui.js` (tabs, controls, the owner's refresh button). |
| `RECON.md` | The one-page recon of the feed done before building. |
| `REFRESH_TASK.md` | The "Sea Lions dashboard refresh" scheduled task: runs every day at 6:59 AM Eastern, and on demand from the owner's Refresh data button. It is set to keep the game cache on the `sea-lions-cache` branch, which needs this repository attached to the task first (see that file). |

## Running it

```bash
python3 -I build_pwhl.py OUT_DIR                                   # the current season (today: 2026-27)
python3 -I build_pwhl.py OUT_DIR 2023 2024 2025 --suffix Archive   # past seasons, plus history.json
python3 -I build_pwhl.py --print-season                            # which season a bare run would build
python3 -I -m unittest discover -s tests                           # 35 tests
```

In a cloud session, add `SSL_CERT_FILE=/root/.ccr/ca-bundle.crt` before `python3`. The only host needed is `lscluster.hockeytech.com`.

- **Exit status.** 0: files written. 1: a download or parse failed. 2: a reconciliation check failed, and nothing is written unless `--no-recon-fail` is given.
- **Seasons.** A season is named by its start year. The script maps each to HockeyTech's `season_id`: 2023 → 1, 2024 → 5, 2025 → 8, 2026 → 11. Only regular seasons are built.
- **Politeness.** One request at a time, at least `--pause` seconds apart (default 1.0). Retries back off on errors and 429/5xx. The User-Agent names the project.
- **Cache.** Each finished game's three answers (play-by-play, shift chart, box score) are cached gzipped in `--cache DIR` (default `~/.cache/pwhl-sea-lions/season<id>/<game>.json.gz`, about 18 KB a game). A cached game is fetched again only if the schedule's `last_modified` stamp for it moves, which means the league revised it. A run with a warm cache makes about 18 requests: seasons, teams, schedule, standings, skater and goalie stats, and 12 rosters. A cold run adds 3 per finished game. The refresh task is set to keep this cache between runs on the `sea-lions-cache` branch of this repository (only `pwhl-cache/season<id>/<game>.json.gz`), once the repository is attached to the task; until then each run starts cold.

## Datasets

Each file is `{"columns": [...], "rows": [[...]], "meta": [...]}`. `meta` carries the script's own source, the feed URLs it read, the seasons, the "games through" date and every reconciliation result. The dashboard's Sources panel shows these. A file with no rows still names its columns.

| Dataset | One row per | From |
|---|---|---|
| `games` | game in the schedule: status, final score, decision, official shots and power plays | schedule + box score |
| `standings` | team (3-2-1-0 points) | league standings |
| `skaters`, `goalies` | player: the league's own season stats | league stats |
| `shots` | shot on goal, goal or blocked shot: feet, attacking right; strength; rebound and rush flags; xG | play-by-play + strength + `xg/model.json` |
| `onice` | skater × game × strength: TOI; shots, blocks, goals and xG for and against on ice; individual counts | shifts + play-by-play |
| `teamGames` | team × game × strength: the same counts | shifts + play-by-play |
| `lines` | forward trio or defence pair with ≥ 5 min at 5-on-5 together | shifts |
| `roster` | player on a team's current roster | roster feed |
| `history` (archive build only) | player × past season × team: skater counts, or for goalies the shots, goals and xG faced | the archive seasons' rows |

The dashboard keeps the current season in the unsuffixed files and past seasons in `*Archive` files, plus `history`. The refresh never touches the archive files or `history`.

## Strength, and what the build checks

The feed doesn't say how many skaters each side had. The script replays the penalty record second by second under PWHL rules:
- Minors end on a power-play goal, and also on a shorthanded goal (the "jailbreak" rule).
- Majors run their full time.
- A double minor ends its current half on a goal.
- At most two penalties per side run at once, and the rest wait in a queue.
- Coincidental minors play 4-on-4.
- Overtime is 3-on-3, and a penalty there adds a skater to the other side.

Empty nets come from the box score's goalie log. Against the league's own PP/SH/EN goal flags, the replay agrees on 98.8% of goals in 2023-24, 99.1% in 2024-25 and 98.5% in 2025-26.

Before writing anything, `build_pwhl.py` checks:
- **Score:** goals per game from the play-by-play equal the final score (shootout winner +1).
- **Points:** each skater's goals and assists summed from the play-by-play match the league's season stats. At most max(2, 1%) of the player-stat cells may differ, since the league sometimes revises credit after a game.
- **Time on ice:** shift time matches the official TOI. At most max(3, 0.5%) of player-games may be off by more than 60 s.
- **Period shots:** shots per team per period match the box score. At most max(2, 1%) of team-periods may differ; one known 1-shot difference is in game 161.
- **Strength agreement:** the replay agrees with the league's goal flags on at least 95% of goals (seasons with 20 or more goals).
- **xG total:** when every season the model was trained on is in the run, summed xG is within 2% of goals.

It also reports, without failing:
- xG against goals per season (0.91 to 1.06 is normal season-to-season variation);
- how well shift time agrees with official time;
- games without shifts.

All checks pass for 2023-24, 2024-25, 2025-26 and the (so far empty) 2026-27.

## Updating the page

The page's files are documents in the artifact's database (`files/index.html`, `files/sl.css`, `files/sl-data.js`, `files/sl-draw.js`, `files/sl-ui.js`, each `{text}`). Edit the copy in `page/`, then write the changed file to its document (with `ifVersion`), and write `index.html` last. The page follows the type's one-writer rule:
- Text the data decides is drawn into elements stored empty.
- Outside drawings, scripts only set class, `hidden`, value, checked, disabled and aria-*.

`index.html` is ~35 KB, and no file exceeds 40 KB.

## Season rollover (do this before the first refresh of a new season)

The refresh task pins the season (`2026`) in its run command, so it never switches seasons on its own. It reports when `--print-season` says a new season is due. That happens from 60 days before the next regular season starts. Then:

1. **Archive the finished season.** Run `python3 -I build_pwhl.py OUT 2023 2024 2025 2026 --suffix Archive`. Upload the eight `*Archive.json` files and `history.json` as assets. Point the eight `datasets/*Archive` documents and `datasets/history` at them (one batch, `ifVersion`). Update their descriptions to the new range. Delete the old blobs once nothing points at them. Until this is done the dashboard still shows 2026-27 as the current season, so nothing goes missing.
2. **Consider refitting xG** with the new season added (`xg/README.md`, "When to refit"). If refit, commit the new `model.json`. The pooled ΣxG check then expects all four seasons in an archive run.
3. **Point the refresh at the new season:**
   - change `2026` to the new start year in the task's run command;
   - pin the new commit SHA;
   - leave the `sea-lions-cache` branch alone (the new season gets its own `season<id>/` folder) or delete its old folder;
   - update the current datasets' titles (e.g. "…, 2027-28").
4. **Check the page:**
   - the season picker reads seasons from `games` plus `gamesArchive`, so the finished season appears under its own label;
   - "Before San Jose" reads `history` and needs nothing else;
   - the zero state shows until the Sea Lions' first game of the new season.

(The Sharks dashboard has the same gap without step 1's safeguard. Its task runs `build_data.py` with no season argument, so when the NHL season turns over, its current files switch to the new season and the finished one disappears until someone archives it. Nothing here changes that dashboard.)

## Known limits

- **What the feed lacks:**
  - no missed shots, so shot share is on-goal + blocked;
  - no passes;
  - no deflection locations;
  - no zone entries;
  - no tracking.
- **Blocks** were recorded in only 47 of 72 games in 2023-24.
- **Shot types:** 31% of shots have no recorded type.
- **Playoffs** are not built (HockeyTech gives them a separate season id).
- **Brand colours** are approximations, stated on the page.
