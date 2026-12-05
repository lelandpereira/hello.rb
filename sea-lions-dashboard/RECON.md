# Recon: PWHL data for a Sea Lions dashboard (Dec 5, 2026)

**Source.** The PWHL's own stats run on HockeyTech: `https://lscluster.hockeytech.com/feed/index.php`, `client_code=pwhl`. The public keys are the ones thepwhl.com's pages send, which fastRhockey also uses: `446521baf8c38984` (modulekit/gc) and `694cfeed58c932ee` (statviewfeed). Some answers come wrapped in parentheses and are unwrapped before parsing. That host is the only one the build needs.

**Environment change made.** This cloud environment ("hello.rb NHL data", personal) did not allow `lscluster.hockeytech.com`, so requests got 403s from the proxy. I added that one host to its allowlist after your approval. The Sharks sessions use the same environment, and their other hosts are unchanged.

**Seasons and ids.**
- Regular seasons: 2023-24 = `season_id` 1, 2024-25 = 5, 2025-26 = 8, 2026-27 = 11. Playoffs have their own ids and are not built.
- 2026-27 has 12 teams and 180 scheduled games. San Jose is team 13 (`SJ`).
- The opener is game 367, home vs Minnesota, today, listed as `2026-12-05T19:00:00-05:00`. The feed gives start times in Eastern, so that is 4:00 PM Pacific.
- 2025-26 had 8 teams and 120 games.

**What a finished game gives** (3 requests):
- Play-by-play (`gameCenterPlayByPlay`): shots on goal, goals, blocked shots, penalties, faceoffs and hits, with x/y on a 600 × 300 grid. That grid is scaled to feet (200 × 85) and turned so every shot attacks the goal on the right, with the goal line at 89 ft.
- Shift chart (`gameshifts`): summed shift time equals the official TOI (2025-26: median gap 0 s, max 20 s).
- Box score (`gameSummary`): official shots by period, power plays and the goalie log, which gives empty nets.

**Gaps that shape the dashboard.**
- **No missed shots.** "Shot share" is on-goal + blocked, a Corsi stand-in. On-goal alone stands in for Fenwick.
- **Blocked shots** were recorded in only 47 of 72 games in 2023-24.
- **Shot type:** 31% of shots have none.
- **Not in the feed:** passes, zone entries and tracking.
- **Double minors:** none in three seasons (the code handles them; the tests cover them).

**Strength.** No per-event skater counts are published. The build replays penalties and the goalie log second by second under PWHL rules, including the "jailbreak" rule. Against the league's own PP/SH/EN goal flags it agrees on 98.8% (2023-24), 99.1% (2024-25) and 98.5% (2025-26) of goals.

**Rules kept.**
- The daily script is stdlib-only and runs as `python3 -I build_pwhl.py OUT_DIR [SEASON ...] [--suffix Archive]`.
- numpy and scikit-learn are used only offline, in `xg/train_xg.py`, which writes the frozen `xg/model.json`.
- No R was written.
- Nothing was read from hockey-statistics.com, InStat or any Substack.
- fastRhockey's *published* PWHL xG values (its GitHub data release) were used only to benchmark the model.
- HockeyTech client behaviour:
  - one request at a time, ≥ 1 s apart;
  - exponential backoff that honours Retry-After;
  - a descriptive User-Agent;
  - every finished game cached on disk and refetched only if the league revises it.
- The three past seasons took 282 game downloads once. The archive builds are fixed and never refetched.

**Open question: the cache in the daily task.** A scheduled run starts in a fresh container, so the on-disk cache is empty each time. Refetching everything costs 3 requests per finished game: ~560 requests, ~10 minutes, by season's end. The alternative is to keep the cache (~18 KB a game, ~3.3 MB a season) on a separate git branch that the task pulls and pushes. That needs your OK, because the task would push. See `REFRESH_TASK.md`.

**Noted, not fixed: the Sharks dashboard's rollover gap.** Its daily task runs `build_data.py` with no season argument. When the NHL season turns over, its current files switch to the new season, and the finished season isn't in its `*Archive` files until someone rebuilds them. The Sea Lions task pins its season to avoid this (`README.md`, "Season rollover").
