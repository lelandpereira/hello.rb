"""Compare two snapshots from run.js: every marked figure and every drawing's text, old -> new.

python3 -I figdiff.py BEFORE.json AFTER.json [--tabs team,shots] [--limit 80] [-v]

Prints one summary line: how many figures and drawings changed, disappeared or appeared, in how
many of the changes a number moved (a change of words alone moves none), and the errors, stray
writes and drawings with no code in AFTER. Then up to --limit changes; -v also lists what
disappeared and appeared. A calc id ending in "Past" (the past-season version of a calc) counts
as the same figure as its this-season version.
"""
import json
import re
import sys

args = sys.argv[1:]
flag = lambda k, d: args[args.index(k) + 1] if k in args else d
before, after = json.load(open(args[0])), json.load(open(args[1]))
only = [t for t in flag('--tabs', '').split(',') if t]
limit = int(flag('--limit', '80'))
numbers = lambda s: re.findall(r'\d+(?:[.,]\d+)*', s)


def items(snap):
    out = {}
    for tab, view in snap['tabs'].items():
        if tab == '_initial' or (only and not any(o in tab for o in only)):
            continue
        seen = {}
        for m in view['marks']:
            src = ' '.join(t[:-4] if t.endswith('Past') else t for t in m['src'].split())
            k = (tab, src, m['field'], m['where'], m['row'])
            seen[k] = seen.get(k, 0) + 1
            out[k + (seen[k],)] = m['text']
        for d in view['draws']:
            if d['name'] in ('sum', 'updateLine'):  # time-stamped, differs on every run
                continue
            out[(tab, 'draw', d['name'], d.get('id') or '', d['i'])] = d['text']
    return out


A, B = items(before), items(after)
changed = [(k, A[k], B[k]) for k in A if k in B and A[k] != B[k]]
gone = [k for k in A if k not in B]
new = [k for k in B if k not in A]
moved = [c for c in changed if numbers(c[1]) != numbers(c[2])]
health = {k: len(after.get(k) or []) for k in ('errors', 'stray', 'marksBad')}
print(f"changed {len(changed)} (a number moved in {len(moved)}), gone {len(gone)}, new {len(new)} | "
      f"errors {health['errors']}, stray writes {health['stray']}, drawings with no code {health['marksBad']}")
for k, x, y in (moved + [c for c in changed if c not in moved])[:limit]:
    if len(x) > 100:
        lines = sum(p != q for p, q in zip(x.split('\n'), y.split('\n')))
        print('~', k, f'[long: {lines} lines differ]')
    else:
        print('~', k, repr(x), '->', repr(y))
if '-v' in args:
    for k in gone[:40]:
        print('-', k, repr(A[k][:80]))
    for k in new[:60]:
        print('+', k, repr(B[k][:80]))
