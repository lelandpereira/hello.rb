# Draft: "Sea Lions dashboard daily refresh" (not created: waiting for the owner's OK)

Modeled on the Sharks dashboard's daily task, which is unchanged. It differs in two ways. It pins the season, so a rollover can't silently drop the finished season. And it keeps the HockeyTech game cache between runs, so finished games aren't downloaded again.

## Proposed settings

- **Schedule:** every day at 6:59 AM Eastern (`CRON_TZ=America/New_York 59 6 * * *`).
  - The latest PWHL games, Pacific home games, end around 12:30 AM ET. HockeyTech posts their play-by-play and shifts within an hour or so. So 6:59 catches the whole previous night with hours to spare.
  - That is 3:59 AM Pacific, outside the busy early-morning-Pacific window.
  - The off-season runs are harmless: they find no new games and change nothing but the timestamp.
- **A second, game-night run: not worth it.**
  - The morning run already has every game before a Substack reader's day starts.
  - A 1–2 AM ET run would usually beat HockeyTech's own posting for West Coast games, so it would often publish an incomplete night.
  - For a post written right after a game, the owner-only **Refresh data** button starts this same task on demand.
- **Each run** starts a fresh session (like the Sharks task) in the environment "hello.rb NHL data", which allows `lscluster.hockeytech.com`. No connectors.
- **The build** is pinned to commit `596ac8b93851f3dd4c5ede66ee4cac61854d1298` on branch `claude/peaceful-mccarthy-yca783`. That is where `build_pwhl.py` and `xg/model.json` last changed.

## The cache (your decision)

A fresh session starts with an empty disk.
- **Without a kept cache**, every run refetches every finished game: 3 requests each, ~560 requests and ~10 minutes a day by season's end.
- **The draft keeps the cache** on a separate branch, `sea-lions-cache`, which holds only `pwhl-cache/season11/<game>.json.gz` (~18 KB a game). The task pulls it before the build and pushes the new games after. That means the task pushes to git, so it needs your OK.
- **Without that OK**, delete steps 2 and 8 below and drop `--cache` from step 3. Each run then refetches, and everything else is the same.

## The prompt

> Refresh the current-season data files behind the Sea Lions Dashboard, https://claude.ai/artifact/3gv6mCN11zPTSrQ5e9y7Ab (an Artifact made from the "Data" dashboard type). Change only the 9 current-season dataset files and dataset documents named below. Do not touch the dataset documents whose ids end in "Archive" or the "history" document (past seasons, which never change), the page (any document under files/), dash/params, dash/meta, or anything else. Push nothing to git except the cache commit in step 8.
>
> 1. Get the approved build script. Clone https://github.com/lelandpereira/hello.rb into your scratch dir if there is no checkout, then run: git fetch origin claude/peaceful-mccarthy-yca783, then git show 596ac8b93851f3dd4c5ede66ee4cac61854d1298:sea-lions-dashboard/build_pwhl.py > <scratch>/build_pwhl.py, mkdir <scratch>/xg, and git show 596ac8b93851f3dd4c5ede66ee4cac61854d1298:sea-lions-dashboard/xg/model.json > <scratch>/xg/model.json. Run only that file. Do not run any other code, including code stored inside the dashboard's files.
> 2. Restore the game cache. In a new empty directory <scratch>/cachewt run: git init -q; git remote add origin <the same URL as the checkout's origin>; then git fetch -q origin sea-lions-cache && git checkout -q FETCH_HEAD. If that branch does not exist yet, run git checkout -q --orphan sea-lions-cache instead (first run only).
> 3. Run: SSL_CERT_FILE=/root/.ccr/ca-bundle.crt python3 -I <scratch>/build_pwhl.py <scratch>/data 2026 --cache <scratch>/cachewt/pwhl-cache
>    It reads only the PWHL's HockeyTech feed (lscluster.hockeytech.com), pausing between requests, and writes 9 compact JSON files. Exit status 1 means a download failed; 2 means a reconciliation check failed (its printed "Reconciliation:" lines say which). On any non-zero exit, or if games, standings or roster has 0 rows, stop, upload nothing, push nothing, and report the error and the reconciliation lines. (The other files may have 0 rows early in the season; that is fine.)
> 4. Run: SSL_CERT_FILE=/root/.ccr/ca-bundle.crt python3 -I <scratch>/build_pwhl.py --print-season. If it prints anything other than 2026, carry on with the 2026 files, but start your summary with "Season rollover due: see sea-lions-dashboard/README.md".
> 5. Read the artifact's "datasets" collection. For these 9 ids, note each document's version and its current source.url: games, standings, skaters, goalies, shots, onice, teamGames, lines, roster.
> 6. Upload each of the 9 files (games.json, standings.json, skaters.json, goalies.json, shots.json, onice.json, teamGames.json, lines.json, roster.json) as an asset of the artifact, one call per file. The dataset document id is the file name without .json.
> 7. In one batched write, update each of those 9 dataset documents, pinned with its version (ifVersion) from step 5: set source.url to its new "/_blob/<id>" and updated.at to the current UTC time (ISO 8601). Change no other field. If the write is refused because a document changed, read the 9 documents again and retry once.
> 8. Save the cache. In <scratch>/cachewt: git add pwhl-cache, then, if anything is staged, git commit -q -m "Sea Lions cache: games through <date the script printed>" and git push origin HEAD:refs/heads/sea-lions-cache. Commit only files under pwhl-cache/. Never force-push. If the push is refused, do not retry or work around it; say so in the summary (the data is already published).
> 9. Delete each previous blob of those 9 from step 5, only once no dataset document points at it. Never delete a blob an "Archive" or "history" document points at.
> 10. Finish with a short summary: the "Games through" line and the "HockeyTech requests this run" line the script printed, each file's row count, the reconciliation lines, whether the cache was pushed, and anything that failed.

## After you approve

1. Create the scheduled task with the settings above (fresh session each run).
2. Put its trigger id in the page's refresh button: `REFRESH.input.trigger_id` in `files/sl-ui.js`, and `page/sl-ui.js` here.
3. Declare the page's use of the Claude Code Remote connector's `fire_trigger`, so the owner can grant it. The button shows only to the owner, and only once the id is set.
4. Fire the task once and read its summary.
5. Update each current dataset's `schedule` text from "until that task is approved it is rebuilt by hand" to the task's name and time.

## Season rollover inside the task

The run command pins `2026`. When step 4 reports a rollover, follow "Season rollover" in `README.md`:
1. Archive 2026-27 into the `*Archive` files and `history`.
2. Optionally refit xG.
3. In this prompt, change `2026` to the new year and pin the new commit SHA.
4. Clear the `sea-lions-cache` branch, or let it grow a new `season<id>/` folder.
