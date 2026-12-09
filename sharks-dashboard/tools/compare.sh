#!/bin/bash
# Render two copies of the page in every view and compare every figure: each season in Raw and in
# Adjusted, Last 10 on the Skaters tab, and every skater on the Player tab (for this season and the
# latest past one). A change that should move no number must print "a number moved in 0" on every
# line, with no errors and no stray writes.
#
# tools/compare.sh BEFORE_PAGE_DIR AFTER_PAGE_DIR DATA_DIR OUT_DIR [PARALLEL_RUNS]
set -euo pipefail
[ $# -ge 4 ] || { sed -n 2,7p "$0"; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
before=$(realpath "$1"); after=$(realpath "$2"); data=$(realpath "$3")
mkdir -p "$4"; out=$(realpath "$4"); parallel=${5:-4}

# The past seasons in the data, newest first (the page lists them from goaliesArchive as well).
past=$(python3 -I -c 'import json, sys
o = json.load(open(sys.argv[1])); i = o["columns"].index("season")
print(" ".join(sorted({r[i] for r in o["rows"]}, reverse=True)))' "$data/goaliesArchive.json")
latest=${past%% *}

job() { printf '%q ' node "$here/run.js" "$@"; echo; }
for v in before after; do
  dir=$before; [ "$v" = after ] && dir=$after
  for s in cur $past; do
    for x in raw adj; do
      p=(); [ "$s" != cur ] && p+=("\"season\":\"$s\""); [ "$x" = adj ] && p+=('"xg":"adj"')
      job "$dir" "$data" "$out/${v}_${s}_${x}.json" --params "{$(IFS=,; echo "${p[*]:-}")}"
    done
  done
  for s in cur "$latest"; do
    P='{}'; [ "$s" != cur ] && P="{\"season\":\"$s\"}"
    job "$dir" "$data" "$out/${v}_${s}_l10.json" --tabs skaters --params "$P" \
      --clicks '[{"sel":"#tab-skaters button[data-value=\"last10\"]","name":"l10"}]'
    job "$dir" "$data" "$out/${v}_${s}_each.json" --tabs player --params "$P" \
      --each '{"tab":"tabbtn-player","sel":"#player-pick","panel":"tab-player"}'
  done
done > "$out/jobs.txt"

xargs -d '\n' -P "$parallel" -n 1 bash -c 'eval "$1" > /dev/null 2>&1 || echo "FAILED: $1"' _ < "$out/jobs.txt"

for f in "$out"/before_*.json; do
  name=$(basename "$f" .json); name=${name#before_}
  printf '%-9s ' "$name"
  if [ -f "$out/after_$name.json" ]; then python3 -I "$here/figdiff.py" "$f" "$out/after_$name.json" --limit 0
  else echo "no snapshot of the after page"; fi
done
