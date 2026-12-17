"""Check that a redesign kept every figure: compare the marked figures in two snapshots from run.js, wherever they are.

python3 -I inventory.py BEFORE.json AFTER.json [-v]

A figure is its source (a calc's past-season twin counts as the same), field, row and the text shown. It is kept if
AFTER shows it in any tab or view (run.js saves every combination of a tab's view switches). Prints how many figures
BEFORE showed, how many of them AFTER lost and how many it adds, then the lost ones by source and field (-v: each one).
A Team tile figure (summary, standing, stTeam) counts as kept when a league strip shows the same text for that measure.
"""
import json
import re
import sys
from collections import Counter

args = [a for a in sys.argv[1:] if not a.startswith('-')]
verbose = '-v' in sys.argv
base = lambda src: ' '.join(re.sub(r'Past$', '', t) for t in src.split())


def figures(path):
    d = json.load(open(path))
    out = set()
    for view in d['tabs'].values():
        for m in view.get('marks', []):
            out.add((base(m['src']), m['field'], m['where'] or m['row'], m['text']))
    return out, d


before, _ = figures(args[0])
after, d = figures(args[1])
lost, new = before - after, after - before


# The Team tab's tiles showed a team measure and its rank that the league strips show too, under the strips' own
# source: a lost tile figure counts as kept when a strip shows the same text for the same measure.
def in_strips(f):
    src, field, _, text = f
    if src not in ('summary', 'standing', 'stTeam'):
        return False
    metric, kind = (field[:-len('RankLabel')], 'rank') if field.endswith('RankLabel') else (field, 'value')
    return any(a[0] == 'leagueStrip' and a[1] == kind and a[2].startswith(f'rowId={metric}-') and a[3] == text for a in after)


moved = {f for f in lost if in_strips(f)}
lost -= moved
print(f'figures before {len(before)}, lost {len(lost)}, new {len(new)}, shown by the league strips instead {len(moved)} | errors {len(d.get("errors", []))}, stray writes {len(d.get("stray", []))}')
for (src, field), n in Counter((f[0], f[1]) for f in lost).most_common(40):
    print(f'  lost {n:4}  {src} . {field}')
if verbose:
    for f in sorted(lost)[:300]:
        print('  -', f)
    for f in sorted(new)[:100]:
        print('  +', f)
