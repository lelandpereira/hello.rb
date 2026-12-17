# Sharks dashboard data

Three scripts write the JSON files the dashboard reads. Files are compact JSON (column names once, then
a list of values per row), which the dashboard turns back into rows. The scripts filter and count;
every percentage, rate, index, percentile and shrunk estimate is worked out on the dashboard itself,
so each number there traces back to the source's own counts. Data: MoneyPuck.com.

## Where everything lives

- **The dashboard**: https://claude.ai/artifact/4aLUep1TV94d9jt84sPyHs, made from the "Data" dashboard
  type. Its page code (`index.html`, `calcs.js`, `shots.js`, `mix.js`, `dev.js`, `overview.js`, `danger.js`, `linegames.js`, `competition.js`, `sj.css`) and a note
  for each data file (what it is, where it comes from, how often it changes) live in the artifact.
- **A copy of the page code**: `page/`, the ten files as the artifact serves them, so the page has a
  history to compare against and restore from. Refresh it whenever the page changes, and name the
  artifact's version of each file in the commit message.
- **Test tools**: `tools/`, which render a copy of the page locally against the data files, so a
  change can be checked before it is published: every printed figure before and after, what each
  tab downloads, and the tooltips. `tools/README.md` says how to run them.
- **The data files**: 42, uploaded to the artifact. Each one carries, in its own notes, the script
  that built it (or, for all but the `games` file of a `build_data.py` run, its name and sha256,
  with the code itself in that `games` file's notes), its inputs, its seasons and when it was built.
  - Rebuilt every morning by the daily refresh (21): `skaters`, `goalies`, `games`, `league`, `lines`,
    `leagueSkaters`, `skaterGames`, `goalieGames`, `nhlTeams`, `edge`, `shots`, `shotGrid`,
    `shotTeams`, `shotGames`, `shotSkaters`, `competition`, `lineGames`, `specialGames`, `devNow`,
    `standingsNow` and `schedule`, all from `build_data.py`.
  - Built once (20): the first 18 of those again with `Archive` on the end, for 2021-22 through
    2025-26 (`build_data.py`), and `devHistory` and `devPlayers` (`build_dev.py`).
  - Refit by hand (1): `kValues` (`fit_k.py`).
- **The daily refresh**: a scheduled task, "Sharks dashboard daily refresh", at 6:59 AM Eastern. It
  runs `build_data.py` from the branch and commit its prompt names,
  uploads only the files whose bytes changed, points their notes at the new uploads and deletes the
  old ones. It touches nothing else. After changing `build_data.py`, point the task at the new
  commit, or it keeps running the old script.
- **Credit**: MoneyPuck's data is free for non-commercial use as long as it is credited, so every
  view built on it shows "Data: MoneyPuck.com".

## build_data.py: the season files

```bash
python3 sharks-dashboard/build_data.py OUT_DIR
python3 sharks-dashboard/build_data.py OUT_DIR 2021 2022 2023 2024 2025 --suffix Archive
python3 sharks-dashboard/build_data.py OUT_DIR 2021 2022 2023 2024 2025 --suffix Archive --only specialGames
```

The first builds the season under way (MoneyPuck labels seasons by their start year, so 2026 is
2026-27); the daily refresh runs this. The second builds the past seasons the dashboard's season
selector offers, into files ending in `Archive`, once. The dashboard downloads the `Archive` files
only once a past season is picked. Its list of past seasons comes from `goaliesArchive` alone (the
smallest of them), so build every `Archive` file for the same seasons.

Downloads ask for gzip, which makes MoneyPuck's CSVs about six times smaller on the wire. The rows of
files whose sources list players or teams in no fixed order are sorted (`ROW_ORDER`), and only the
`games` file carries the build time (`Built`, which the dashboard shows as "Updated"), so a file whose
numbers did not change comes out byte for byte the same and the daily refresh can skip uploading it.
The script's own code goes in the `games` file's notes only; every other file names the script and
its sha256. (Until December 2026 every file carried the whole script, over 80 KB each: more than half
of what the dashboard downloaded.)

From [MoneyPuck](https://moneypuck.com/data.htm): skaters, goalies, the team game log, all 32 teams
at 5-on-5 (for league ranks), lines and pairings, every NHL skater at 5-on-5 (for league
percentiles) and each Sharks skater's and goalie's game log. From MoneyPuck's shot file (past
seasons from the peter-tanner.com mirror): the Sharks' shots with who was on the ice (`shots`), a
league-wide grid of every unblocked attempt per 60 of team time, the maps' NHL baseline (`shotGrid`), every team's shots by zone and by class (`shotTeams`), each
game's 5-on-5 attempts and expected goals by class (`shotGames`) and each Sharks skater's own
shots by class (`shotSkaters`). Who was on the ice comes from the NHL's shift charts on
`api.nhle.com`. For a game that API has nothing for, the build reads the team's HTML time-on-ice
report on `www.nhl.com` instead (`/scores/htmlreports/<season>/TH` or `TV` + game number, for home
or visitors) and turns sweater numbers into player ids with the game's roster from the
play-by-play on `api-web.nhle.com`; where both exist they give the same shifts. Every run asks
again for every game, and a game neither source covers is left out of the on-ice files. The
`Checks` note on the shot files counts the games covered and names those that came from the
reports. Each shot's class (rebound, rush, off a faceoff, other in-zone) is set in `shot_class`.

The same shift charts hold both teams, and the build keeps the opponents' shifts too (for a game the
API has nothing for, it reads both teams' time-on-ice reports) to tell who each Sharks unit played
against (`competition`, in `build_competition`). Each team's forwards are ranked by 5-on-5 minutes a
game in MoneyPuck's season totals: the top three are its top line, the next three its middle line,
the rest depth (`forward_tiers`). Every second of 5-on-5 (five skaters and a goalie a side) counts
as against a top line when two or more of the opposing forwards are top-line forwards, depth when
two or more are depth, middle otherwise (`line_tier`). Each Sharks skater, each line and pairing in
MoneyPuck's lines file and the team get their minutes against each, the opposing forwards' average
minutes a game, and the 5-on-5 attempts, expected goals (raw and flurry-discounted) and goals for
and against in each. Its `Checks` note gives the team's split and how far each line's minutes are
from MoneyPuck's.

`lineGames` splits the same line and pairing minutes by game: for each game a line or pairing
played together at 5-on-5, its minutes, attempts, expected goals (raw and flurry-discounted) and
goals for and against. Its `Checks` note says how closely its minutes and counts add up to
`competition`'s. A game with a 5-on-5 shot in the shot file but no 5-on-5 second together in the shift
charts (a line change) is kept with 0 minutes.

Also from the NHL: the official team summary (record, power play, penalty kill, faceoffs) from
`api.nhle.com`, and from NHL EDGE on `api-web.nhle.com` each team's even-strength zone time and
each Sharks skater's tracking numbers (speed, bursts, distance skated and miles per 60, shot speed and
zone time).

EDGE publishes no burst rate, so `edge` also carries `bursts20Per60` (EDGE's burst count over
MoneyPuck's all-situations ice time, which matches EDGE's own to within a couple of seconds for 95%
of skaters)
and `bursts20Per60Pct`, ranked against the league. That takes EDGE's skater detail for every NHL
skater, about 830 requests, four at a time: roughly a minute of the morning build. The ranking follows
EDGE's for its own per-60 numbers: forwards and defensemen apart, against the skaters with at least
4.9 minutes of ice time per game their team has played, as the share of that pool below the skater
over its size less one. Fitted on every NHL skater's miles per 60, that rule reproduces EDGE's own
percentiles to an average of 0.07 points in December 2026 and 0.24 points over 2025-26, and gives
EDGE's own pool sizes. `edgeArchive` got the same two columns from a one-time backfill
(`add_bursts_per60.py`, kept in the file's notes).

`specialGames` holds the Sharks' power play and penalty kill game by game (opportunities, power-play
goals, times shorthanded, power-play goals against, short-handed goals and time on ice) from the NHL's
per-game `powerplay` and `penaltykill` reports on `api.nhle.com`, plus one `NHL` row per season: all
32 teams' season counts summed, for the league average. The Team tab's power play and penalty kill
tiles draw the 10-game rolling PP% and PK% from it. Summed over a season, the Sharks' rows give the
NHL's own season PP% and PK% (checked for 2021-22 through 2026-27). `--only specialGames` builds this
file from the NHL alone, without the MoneyPuck seasons, as the third command above does for the
`Archive`. If a download fails, the build prints why and skips this file only.

The current-season build also writes `standingsNow` (today's NHL standings: points, games played and the
NHL's conference, division and wild-card order, for the Overview's playoff line) and `schedule` (the
Sharks' regular-season games with puck drop in UTC and the venue's time zone, for the next game), from
`api-web.nhle.com/v1/standings/now` and `/v1/club-schedule-season/SJS/<seasonId>`. They have no
`Archive` versions. If either download fails, the build prints why and skips that file only.

The current-season build also writes `devNow`: this season's counts for every NHL skater, with a
birth date from MoneyPuck's player list (the NHL's player record for anyone it lacks), for the
Development tab.

## fit_k.py: shrinkage constants (by hand)

```bash
python3 sharks-dashboard/fit_k.py kValues.json seasonPlayersSummary_skaters_2023.zip \
  seasonPlayersSummary_skaters_2024.zip seasonPlayersSummary_skaters_2025.zip
```

Fits, for each stat the dashboard shrinks and for forwards and defencemen, the noise constant k and
the per-minute noise variance from split-half reliability (odd against even games) in MoneyPuck's
league game-by-game files (mirrored at peter-tanner.com). In Adjusted mode the dashboard pulls a
skater's rate toward the position average by (n x observed + k x average) / (n + k), with a 90%
range of ±1.645 x sqrt(sigma2 / (n + k)); lines and pairings are pulled toward 50% the same way.
Raw mode pulls nothing in and shows every number as it happened. In both modes the noise variance
decides whether a last-10 change counts as more than noise. The method is in the script's
docstring; `kValues` is fixed.

## build_dev.py: Development tab history (once)

```bash
python3 sharks-dashboard/build_dev.py OUT_DIR
```

Writes two fixed files: `devHistory`, every NHL skater-season from 2008-09 to 2025-26 with age on
February 1 of the season and the season's counts, from MoneyPuck's season summaries; and
`devPlayers`, one row per skater with birth date, draft (NHL), whether the whole career is in the
data, and for those 27 or older by 2025-26, what they became at ages 23 to 27. The rules, the league
averages and sanity checks (the top seasons at 19, for one) go in each file's meta along with the
script. Past seasons don't change, so the daily refresh never runs it.

Run each with `SSL_CERT_FILE` pointing at the proxy's CA bundle where a proxy intercepts TLS, and
with `python3 -I`; `build_dev.py` loads `build_data.py` from its own folder.
