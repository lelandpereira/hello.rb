"""Hand-checked real games: the strength timeline and the reconciliation on two finished PWHL games.

The fixtures are build_pwhl.py's own cache entries (play-by-play, shifts and box score as HockeyTech
served them), so these tests need no network:

  game215  2025-26, Ottawa (home, id 5) 5-1 Vancouver (id 9). A 5-minute major plus game misconduct that a
           power-play goal does not end; a minor that carries into the 2nd; a power-play goal that ends a
           minor; Vancouver's goalie pulled from 15:26 of the 3rd, then an Ottawa minor (4 v 6); Ottawa's
           shorthanded empty-net goal at 18:12, which also frees its penalized player (the PWHL's
           "jailbreak" rule); a late delay-of-game minor.
  game161  2024-25, New York (home, id 4) 3-2 Montreal (id 3) in overtime. Coincidental single minors
           (4 v 4) carrying across the 2nd intermission; a 5-minute major that a power-play goal does not
           end; coincidental minors at 18:42 of the 3rd running into overtime (still 3 v 3); an overtime
           slashing minor (4 v 3) and the power-play winner at 1:54.

Every expected state below was worked out by hand from the penalty list, the goals and the goalie log,
following the PWHL rulebook, before it was compared with the code.
"""

import gzip
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import build_pwhl as B  # noqa: E402


def load(name):
    with gzip.open(os.path.join(HERE, "fixtures", f"{name}.json.gz"), "rt", encoding="utf-8") as f:
        entry = json.load(f)
    box = entry["box"]
    sg = {"id": entry["game_id"], "home_team": box["homeTeam"]["info"]["id"],
          "visiting_team": box["visitingTeam"]["info"]["id"], "final": "1"}
    g = B.parse_game(entry, sg)
    return g, B.build_timeline(g), box


def changes(tl):
    """[(period, second, state)] wherever the state changes, and at the start of each period."""
    out = []
    for p in sorted(tl["state"]):
        prev = None
        for s, st in enumerate(tl["state"][p]):
            if st != prev:
                out.append((p, s, st))
                prev = st
    return out


def mm(m, s):
    return 60 * m + s


EVEN, F = (5, 5, False, False), False

GAME215 = [
    (1, 0, EVEN),
    (1, mm(2, 11), (5, 4, F, F)),     # VAN major (check to the head) + game misconduct: 5 minutes
    (1, mm(7, 11), EVEN),             # ...not ended by OTT's power-play goal at 2:25
    (1, mm(18, 2), (4, 5, F, F)),     # OTT cross-checking
    (2, 0, (4, 5, F, F)),
    (2, mm(0, 2), EVEN),              # carries 2 seconds into the 2nd
    (2, mm(6, 55), (4, 5, F, F)),     # OTT tripping
    (2, mm(8, 55), EVEN),
    (3, 0, EVEN),
    (3, mm(6, 18), (4, 5, F, F)),     # OTT tripping
    (3, mm(7, 12), EVEN),             # VAN power-play goal ends it
    (3, mm(15, 26), (5, 6, F, True)), # VAN goalie pulled (goalie log)
    (3, mm(16, 47), (4, 6, F, True)), # OTT hooking, VAN still with the extra attacker
    (3, mm(18, 12), EVEN),            # OTT shorthanded empty-net goal: jailbreak frees the penalty; VAN goalie back
    (3, mm(19, 31), (5, 4, F, F)),    # VAN delay of game, to the end
]

GAME161 = [
    (1, 0, EVEN),
    (1, mm(19, 25), (5, 4, F, F)),    # MTL high-sticking
    (2, 0, (5, 4, F, F)),
    (2, mm(1, 25), EVEN),
    (2, mm(7, 27), (4, 5, F, F)),     # NY roughing
    (2, mm(9, 27), EVEN),
    (2, mm(18, 20), (4, 4, F, F)),    # coincidental roughing minors: 4 on 4
    (3, 0, (4, 4, F, F)),
    (3, mm(0, 20), EVEN),
    (3, mm(5, 10), (4, 5, F, F)),     # NY major (check to the head)
    (3, mm(10, 10), EVEN),            # ...not ended by MTL's power-play goal at 7:38
    (3, mm(13, 40), (5, 4, F, F)),    # MTL interference
    (3, mm(15, 40), EVEN),
    (3, mm(18, 42), (4, 4, F, F)),    # coincidental minors
    (4, 0, (3, 3, F, F)),             # overtime is 3 on 3 even with them still running
    (4, mm(1, 10), (4, 3, F, F)),     # MTL slashing: NY gets a fourth skater
]


class HandCheckedGames(unittest.TestCase):

    def test_game215_strength_timeline(self):
        g, tl, _ = load("game215")
        self.assertEqual((g["home"], g["away"]), (5, 9))
        self.assertEqual(changes(tl), GAME215)

    def test_game161_strength_timeline(self):
        g, tl, _ = load("game161")
        self.assertEqual((g["home"], g["away"]), (4, 3))
        self.assertEqual(tl["lengths"][4], (300, 114))   # overtime ends at the winning goal, 1:54
        self.assertEqual(changes(tl), GAME161)

    def test_every_goal_matches_the_leagues_flags(self):
        for name in ("game215", "game161"):
            g, tl, _ = load(name)
            flags = B.game_rows(g, tl, None, 2025)["goal_flags"]
            self.assertTrue(flags)
            for used, from_timeline, truth in flags:
                self.assertEqual(from_timeline, truth, name)
                self.assertEqual(used, truth, name)

    def test_shorthanded_empty_net_goal_is_labelled_from_the_scorers_side(self):
        g, tl, _ = load("game215")
        gs = B.goal_states(g, tl)
        en = [x for x in gs.values() if x["ev"]["en"]]
        self.assertEqual(len(en), 1)
        self.assertEqual((en[0]["label"], en[0]["bucket"]), ("4v6", "EN"))


class Reconciliation(unittest.TestCase):

    def test_fixture_games_reconcile(self):
        for name in ("game215", "game161"):
            g, tl, box = load(name)
            hg, ag = box["homeTeam"]["stats"]["goals"], box["visitingTeam"]["stats"]["goals"]
            m = B.game_recon(g, hg, ag, "OT" if name == "game161" else "REG")
            self.assertIsNone(m["score"], name)
            # game161 has the one shots-by-period difference in all of 2024-25: New York's 1st period has 10
            # shots in the play-by-play and 11 in the box score. The season check tolerates a few of these.
            self.assertEqual(m["periods"], [(161, 1, 4, 10, 11)] if name == "game161" else [], name)
            self.assertTrue(m["toi"])
            self.assertEqual(max(d[0] for d in m["toi"]), 0, name)   # shift TOI equals official TOI
            official = {B.as_id(s["info"]["id"]): (s["stats"]["goals"], s["stats"]["assists"])
                        for side in ("homeTeam", "visitingTeam") for s in box[side]["skaters"]}
            self.assertTrue(B.check_points(official, m["points"])["ok"])
            self.assertIn("0 of", B.check_points(official, m["points"])["detail"])

    def test_wrong_final_score_is_caught(self):
        g, _, box = load("game215")
        m = B.game_recon(g, 4, 1, "REG")
        self.assertIsNotNone(m["score"])
        self.assertFalse(B.check_scores([m["score"]], 1)["ok"])

    def test_shootout_winner_gets_one_goal(self):
        g, _, _ = load("game161")
        # 3-2 in the play-by-play; had it gone to a shootout, the final would read 4-2.
        self.assertIsNone(B.game_recon(g, 4, 2, "SO")["score"])
        self.assertIsNotNone(B.game_recon(g, 3, 2, "SO")["score"])

    def test_points_tolerance(self):
        official = {i: (1, 1) for i in range(300)}
        pbp = {i: [1, 1] for i in range(300)}
        self.assertTrue(B.check_points(official, pbp)["ok"])
        for i in range(10):
            pbp[i] = [0, 1]
        self.assertFalse(B.check_points(official, pbp)["ok"])   # 10 of 600 cells > tolerance 6

    def test_goalies_are_left_out_of_the_points_check(self):
        self.assertTrue(B.check_points({}, {7: [0, 5]}, goalie_ids={7})["ok"])
        self.assertIn("0 of 0", B.check_points({}, {7: [0, 5]}, goalie_ids={7})["detail"])

    def test_toi_check(self):
        self.assertTrue(B.check_toi([(0, 1, 1, 600, 600)] * 100)["ok"])
        self.assertFalse(B.check_toi([(90, 1, i, 600, 510) for i in range(5)] + [(0, 1, 1, 600, 600)] * 100)["ok"])
        self.assertTrue(B.check_toi([])["ok"])

    def test_strength_check_needs_95_percent_once_there_are_20_goals(self):
        good = [("EVEN", "EVEN", "EVEN")] * 19
        self.assertFalse(B.check_strength(good + [("PP", "PP", "EVEN")] * 5)["ok"])
        self.assertTrue(B.check_strength([("PP", "PP", "EVEN")] * 5)["ok"])   # too few goals to judge
        self.assertIsNone(B.check_strength([]))

    def test_xg_sum_must_match_goals_over_the_training_seasons(self):
        model = {"training_seasons": [2023, 2024, 2025]}
        shots = [{"xg": 0.1, "goal": 1 if i % 10 == 0 else 0, "season": 2023 + i % 3} for i in range(3000)]
        self.assertTrue(B.check_xg_pooled(shots, model, [2023, 2024, 2025])["ok"])
        hot = [dict(s, xg=0.11) for s in shots]
        self.assertFalse(B.check_xg_pooled(hot, model, [2023, 2024, 2025])["ok"])
        self.assertIsNone(B.check_xg_pooled(hot, model, [2025]))          # not every training season built
        self.assertIsNone(B.check_xg_pooled(hot, None, [2023, 2024, 2025]))
        self.assertTrue(B.check_xg_sum(hot, model, 2024)["ok"])          # one season alone: information
        self.assertIsNone(B.check_xg_sum([{"xg": None, "goal": 0}], model, 2024))

if __name__ == "__main__":
    unittest.main()
