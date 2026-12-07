# The "Sea Lions dashboard refresh" scheduled task

## What exists (created Dec 7, 2026)

- **Task:** "Sea Lions dashboard refresh", id `trig_01DccLRdE5ocypTBNeJxTT2a`.
- **When it runs:** on demand only. It has no schedule. Either:
  - the owner presses **Refresh data** on the dashboard, or
  - someone asks Claude to run the task.
- **Where:** each run starts a fresh session in the environment "hello.rb NHL data", which allows `lscluster.hockeytech.com`.
- **Connectors:** it stores none and needs none. A run uses the session's own artifact tools.
- **The build:** pinned to commit `596ac8b93851f3dd4c5ede66ee4cac61854d1298` on branch `claude/peaceful-mccarthy-yca783`. That is where `build_pwhl.py` and `xg/model.json` last changed.
- **Cache:** none is kept between runs. A run starts with an empty disk, so it downloads every finished game again (3 requests each). Nothing is pushed to git.
- **The button:**
  - `page/sl-ui.js` (`REFRESH.input.trigger_id`) and the stored `files/sl-ui.js` call the owner's Claude Code Remote connector: `fire_trigger` with this id.
  - The button shows only to the dashboard's owner.
  - After a press it stays locked for 5 minutes. A run takes about 2–3 minutes.
  - The first time it is pressed, the page asks the owner to allow it to use that connector.

**First run** (Dec 7, 15:50 UTC, started by Claude):
- Games through 2026-12-06: 6 final games, 36 HockeyTech requests, every reconciliation check ok.
- It uploaded the 9 files, moved the 9 dataset documents to them (v2 → v3), and deleted the 9 old files.
- It touched no archive, `history` or page document.
- It took 2 min 19 s.

## Proposed, not set up: a daily run (your decision)

- **Schedule:** every day at 6:59 AM Eastern (`CRON_TZ=America/New_York 59 6 * * *`).
  - The latest PWHL games, Pacific home games, end around 12:30 AM ET. HockeyTech posts their play-by-play and shifts within an hour or so. So 6:59 catches the whole previous night with hours to spare.
  - That is 3:59 AM Pacific, outside the busy early-morning-Pacific window.
  - Off-season runs are harmless: they find no new games and change nothing but the timestamp.
- **A second, game-night run: not worth it.**
  - The morning run already has every game before a Substack reader's day starts.
  - A 1–2 AM ET run would often beat HockeyTech's own posting for West Coast games, so it would publish an incomplete night.
  - For a post written right after a game, the Refresh data button covers it.
- **To turn it on:** set that cron on the existing task, which keeps its id, so the button keeps working. Then change the datasets' `schedule` text and the page's notool message back to mention the morning run.

## Proposed, not set up: keeping the cache (your decision)

- **Without a kept cache**, every run refetches every finished game: ~560 requests and ~10 minutes a run by season's end.
- **The alternative** keeps the cache on a separate branch, `sea-lions-cache`, which holds only `pwhl-cache/season11/<game>.json.gz` (~18 KB a game, ~3.3 MB a season). The task would pull it before the build and push the new games after. That means the task pushes to git, so it needs your OK.
- **To turn it on:**
  - add the two steps below to the prompt;
  - change step 2's `--cache <scratch>/cache` to `--cache <scratch>/cachewt/pwhl-cache`;
  - change "and do not push to git" in the opening paragraph to "and push nothing to git except the cache commit";
  - add "whether the cache was pushed" to the summary step.

> **Before step 2 — Restore the game cache.** In a new empty directory <scratch>/cachewt run: git init -q; git remote add origin <the same URL as the checkout's origin>; then git fetch -q origin sea-lions-cache && git checkout -q FETCH_HEAD. If that branch does not exist yet, run git checkout -q --orphan sea-lions-cache instead (first run only).
>
> **After step 6 — Save the cache.** In <scratch>/cachewt: git add pwhl-cache, then, if anything is staged, git commit -q -m "Sea Lions cache: games through <date the script printed>" and git push origin HEAD:refs/heads/sea-lions-cache. Commit only files under pwhl-cache/. Never force-push. If the push is refused, do not retry or work around it; say so in the summary (the data is already published).

## The prompt, as stored

> Refresh the current-season data files behind the Sea Lions Dashboard, https://claude.ai/artifact/3gv6mCN11zPTSrQ5e9y7Ab (an Artifact made from the "Data" dashboard type). Change only the 9 current-season dataset files and dataset documents named below. Do not touch the dataset documents whose ids end in "Archive" or the "history" document (past seasons, which never change), the page (any document under files/), dash/params, dash/meta, or anything else, and do not push to git.
>
> 1. Get the approved build script. Clone https://github.com/lelandpereira/hello.rb into your scratch dir if there is no checkout, then run: git fetch origin claude/peaceful-mccarthy-yca783, then git show 596ac8b93851f3dd4c5ede66ee4cac61854d1298:sea-lions-dashboard/build_pwhl.py > <scratch>/build_pwhl.py, mkdir -p <scratch>/xg, and git show 596ac8b93851f3dd4c5ede66ee4cac61854d1298:sea-lions-dashboard/xg/model.json > <scratch>/xg/model.json. Run only that file. Do not run any other code, including code stored inside the dashboard's files.
> 2. Run: SSL_CERT_FILE=/root/.ccr/ca-bundle.crt python3 -I <scratch>/build_pwhl.py <scratch>/data 2026 --cache <scratch>/cache
>    It reads only the PWHL's HockeyTech feed (lscluster.hockeytech.com), pausing between requests, and writes 9 compact JSON files. Exit status 1 means a download failed; 2 means a reconciliation check failed (its printed "Reconciliation:" lines say which). On any non-zero exit, or if games, standings or roster has 0 rows, stop, upload nothing, and report the error and the reconciliation lines. (The other files may have 0 rows early in the season; that is fine.)
> 3. Run: SSL_CERT_FILE=/root/.ccr/ca-bundle.crt python3 -I <scratch>/build_pwhl.py --print-season. If it prints anything other than 2026, carry on with the 2026 files, but start your summary with "Season rollover due: see sea-lions-dashboard/README.md".
> 4. Read the artifact's "datasets" collection (ArtifactData action list, collection "datasets", or the claude-artifacts db_list tool). For these 9 ids, note each document's version and its current source.url: games, standings, skaters, goalies, shots, onice, teamGames, lines, roster.
> 5. Upload each of the 9 files as an asset of the artifact, one call per file (the Artifact tool: publish, url above, asset: true, file_path; or the claude-artifacts upload_asset tool): games.json, standings.json, skaters.json, goalies.json, shots.json, onice.json, teamGames.json, lines.json, roster.json. The dataset document id is the file name without .json.
> 6. In one batched write, update each of those 9 dataset documents, pinned with its version from step 4 (if_version / ifVersion): set source.url to its new "/_blob/<id>" and updated.at to the current UTC time (ISO 8601). Change no other field. If the write is refused because a document changed, read the 9 documents again and retry once.
> 7. Delete each previous blob of those 9 from step 4, only once no dataset document points at it. Never delete a blob an "Archive" or "history" document points at.
> 8. Finish with a short summary: the "Games through" line and the "HockeyTech requests this run" line the script printed, each file's row count, the reconciliation lines, and anything that failed.

## Season rollover inside the task

The run command pins `2026`. When step 3 reports a rollover, follow "Season rollover" in `README.md`:
1. Archive 2026-27 into the `*Archive` files and `history`.
2. Optionally refit xG.
3. In this prompt, change `2026` to the new year and pin the new commit SHA (update the stored task with the new prompt; its id, and so the button, stays the same).
4. If the cache branch is in use, clear it or let it grow a new `season<id>/` folder.
