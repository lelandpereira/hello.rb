# Sharks Player Dashboard data

`build_data.py` pulls the San Jose Sharks' season data from [MoneyPuck](https://moneypuck.com/data.htm)
and writes the five JSON files the dashboard reads: skaters, goalies, the game log, all 32 teams at
5-on-5 (for league ranks), and lines and pairings.

```bash
python3 sharks-dashboard/build_data.py OUT_DIR 2026
```

`2026` is MoneyPuck's label for the 2026-27 season. The script only filters to the Sharks and keeps
the columns the dashboard uses; every percentage and rate is worked out on the dashboard itself, so
each number there traces back to MoneyPuck's own counts.
