# Sharks Player Dashboard data

`build_data.py` pulls the San Jose Sharks' season data from [MoneyPuck](https://moneypuck.com/data.htm)
and writes the JSON files the dashboard reads: skaters, goalies, the team game log, all 32 teams at
5-on-5 (for league ranks), lines and pairings, every NHL skater at 5-on-5 (for league percentiles),
and each Sharks skater's game log (for last-10-game splits and the player page). It also pulls the
NHL's official team summary (record, power play, penalty kill, faceoffs) from `api.nhle.com`, and
from NHL EDGE on `api-web.nhle.com` each team's even-strength zone time and each Sharks skater's
tracking numbers (speed, distance, shot speed, even-strength zone time and zone starts).

```bash
python3 sharks-dashboard/build_data.py OUT_DIR
python3 sharks-dashboard/build_data.py OUT_DIR 2021 2022 2023 2024 2025 --suffix Archive
```

The first builds the season under way (MoneyPuck labels seasons by their start year, so 2026 is
2026-27); the daily refresh runs this. The second builds the past seasons the dashboard's season
selector offers, into files ending in `Archive`. Files are compact JSON (column names once, then a
list of values per row), which the dashboard turns back into rows. The script only filters to the Sharks and keeps
the columns the dashboard uses; every percentage and rate is worked out on the dashboard itself, so
each number there traces back to MoneyPuck's own counts.
