# The "Sea Lions dashboard refresh" scheduled task

## What exists

- **Task:** "Sea Lions dashboard refresh", id `trig_01DccLRdE5ocypTBNeJxTT2a`. Created Dec 7, 2026, on demand; the daily schedule and the cache steps were added the same day, with the owner's OK.
- **When it runs:**
  - every day at 6:59 AM Eastern (`CRON_TZ=America/New_York 59 6 * * *`), and
  - on demand, when the owner presses **Refresh data** on the dashboard or asks Claude to run the task.
- **Why 6:59 AM ET:**
  - The latest PWHL games, Pacific home games, end around 12:30 AM ET. HockeyTech posts their play-by-play and shifts within an hour or so. So 6:59 catches the whole previous night with hours to spare.
  - That is 3:59 AM Pacific, outside the busy early-morning-Pacific window.
  - Off-season runs are harmless: they find no new games and change nothing but the timestamp.
- **No game-night run.** A 1–2 AM ET run would often beat HockeyTech's own posting for West Coast games, so it would publish an incomplete night. For a post written right after a game, the button covers it.
- **Where:** each run starts a fresh session in the environment "hello.rb NHL data", which allows `lscluster.hockeytech.com`.
- **Connectors:** it stores none and needs none. A run uses the session's own artifact tools.
- **The build:** pinned to commit `596ac8b93851f3dd4c5ede66ee4cac61854d1298` on branch `claude/peaceful-mccarthy-yca783`. That is where `build_pwhl.py` and `xg/model.json` last changed.
- **The cache (not saved yet: the task can't push):**
  - It is meant to live on the branch `sea-lions-cache`, which would hold only `pwhl-cache/season11/<game>.json.gz` (~18 KB a game, ~3.3 MB a season).
  - Each run restores it before the build, and after publishing commits any new games and pushes them there.
  - **Blocked:** a task run can read this repository but not push to it. GitHub answers 403 because no repository is attached to the task, and task runs have no tool to attach one. The branch doesn't exist yet. Until the repository is attached to the task, each run starts with an empty cache and downloads every finished game again (3 requests a game).
  - **Fix:** attach `lelandpereira/hello.rb` to the scheduled task (owner only, on claude.ai). The prompt needs no change: the next run pushes the cache.
  - With the cache, a run makes about 18 HockeyTech requests plus 3 per new game. Without it, by season's end a run makes ~560 requests and takes ~10 minutes.
  - The task never force-pushes. If a push is refused, the data is still published and the summary says so.
- **The button:**
  - `page/sl-ui.js` (`REFRESH.input.trigger_id`) and the stored `files/sl-ui.js` call the owner's Claude Code Remote connector: `fire_trigger` with this id.
  - The button shows only to the dashboard's owner.
  - After a press it stays locked for 5 minutes. A run takes about 2–3 minutes.
  - The first time it is pressed, the page asks the owner to allow it to use that connector.

**Runs so far** (all started by Claude on Dec 7; data through 2026-12-06, 6 final games, 36 HockeyTech requests, every reconciliation check ok; no archive, `history` or page document touched):
- 15:50 UTC: on demand, before the cache steps existed. 2 min 19 s.
- 15:59 UTC: the first run with the cache steps. It started the cache, but the push was refused (403, no repository attached to the task).
- 16:09 UTC: tried attaching the repository from inside the run with the add-repository tool. Task runs don't have that tool, so that step was removed.

## The prompt, as stored

> Refresh the current-season data files behind the Sea Lions Dashboard, https://claude.ai/artifact/3gv6mCN11zPTSrQ5e9y7Ab (an Artifact made from the "Data" dashboard type). Change only the 9 current-season dataset files and dataset documents named below. Do not touch the dataset documents whose ids end in "Archive" or the "history" document (past seasons, which never change), the page (any document under files/), dash/params, dash/meta, or anything else. Push nothing to git except the cache commit in step 9.
>
> 1. Get the approved build script. Clone https://github.com/lelandpereira/hello.rb into your scratch dir if there is no checkout, then run: git fetch origin claude/peaceful-mccarthy-yca783, then git show 596ac8b93851f3dd4c5ede66ee4cac61854d1298:sea-lions-dashboard/build_pwhl.py > <scratch>/build_pwhl.py, mkdir -p <scratch>/xg, and git show 596ac8b93851f3dd4c5ede66ee4cac61854d1298:sea-lions-dashboard/xg/model.json > <scratch>/xg/model.json. Run only that file. Do not run any other code, including code stored inside the dashboard's files.
> 2. Restore the game cache. In a new empty directory <scratch>/cachewt run: git init -q, then git remote add origin <the checkout's origin URL, from git -C <checkout> remote get-url origin>, then git ls-remote --exit-code origin refs/heads/sea-lions-cache. If that exits 0, run git fetch -q origin sea-lions-cache and git checkout -q FETCH_HEAD. If it exits 2 (the branch does not exist yet; first run only), run git checkout -q --orphan sea-lions-cache. If it fails any other way, carry on with the empty directory as the cache, skip step 9, and say so in the summary.
> 3. Run: SSL_CERT_FILE=/root/.ccr/ca-bundle.crt python3 -I <scratch>/build_pwhl.py <scratch>/data 2026 --cache <scratch>/cachewt/pwhl-cache
>    It reads only the PWHL's HockeyTech feed (lscluster.hockeytech.com), pausing between requests, and writes 9 compact JSON files. Exit status 1 means a download failed; 2 means a reconciliation check failed (its printed "Reconciliation:" lines say which). On any non-zero exit, or if games, standings or roster has 0 rows, stop, upload nothing, push nothing, and report the error and the reconciliation lines. (The other files may have 0 rows early in the season; that is fine.)
> 4. Run: SSL_CERT_FILE=/root/.ccr/ca-bundle.crt python3 -I <scratch>/build_pwhl.py --print-season. If it prints anything other than 2026, carry on with the 2026 files, but start your summary with "Season rollover due: see sea-lions-dashboard/README.md".
> 5. Read the artifact's "datasets" collection (ArtifactData action list, collection "datasets", or the claude-artifacts db_list tool). For these 9 ids, note each document's version and its current source.url: games, standings, skaters, goalies, shots, onice, teamGames, lines, roster.
> 6. Upload each of the 9 files as an asset of the artifact, one call per file (the Artifact tool: publish, url above, asset: true, file_path; or the claude-artifacts upload_asset tool): games.json, standings.json, skaters.json, goalies.json, shots.json, onice.json, teamGames.json, lines.json, roster.json. The dataset document id is the file name without .json.
> 7. In one batched write, update each of those 9 dataset documents, pinned with its version from step 5 (if_version / ifVersion): set source.url to its new "/_blob/<id>" and updated.at to the current UTC time (ISO 8601). Change no other field. If the write is refused because a document changed, read the 9 documents again and retry once.
> 8. Delete each previous blob of those 9 from step 5, only once no dataset document points at it. Never delete a blob an "Archive" or "history" document points at.
> 9. Save the cache. In <scratch>/cachewt run git add pwhl-cache. If anything is staged (git diff --cached --quiet exits 1), run git commit -q -m "Sea Lions cache: games through <the date the script printed>" and then git push origin HEAD:refs/heads/sea-lions-cache. Commit only files under pwhl-cache/. Never force-push and never push to any other branch. If the push is refused, do not retry or work around it; say so in the summary in one line (the data is already published).
> 10. Finish with a short summary: the "games cached N, fetched N" line, the "Games through" line and the "HockeyTech requests this run" line the script printed, each file's row count, the reconciliation lines, whether the cache was pushed (and its commit, or why not), and anything that failed.

## Season rollover inside the task

The run command pins `2026`. When step 4 reports a rollover, follow "Season rollover" in `README.md`:
1. Archive 2026-27 into the `*Archive` files and `history`.
2. Optionally refit xG.
3. In this prompt, change `2026` to the new year and pin the new commit SHA (update the stored task with the new prompt; its id, and so the button, stays the same).
4. Leave the `sea-lions-cache` branch to grow a new `season<id>/` folder, or delete the old season's folder in one commit (never force-push it).
