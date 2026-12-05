"""Unit tests for the strength-state machine in build_pwhl.py (standard library only).

    python3 -m unittest discover -s sea-lions-dashboard/tests

The synthetic games below each isolate one rule. Times are seconds elapsed in the period, as in the
feed's play-by-play. State tuples are (home skaters, away skaters, home net empty, away net empty).
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import build_pwhl as B  # noqa: E402

HOME, AWAY = 1, 2


def pen(period, t, team, minutes, desc="Tripping"):
    return {"kind": "penalty", "period": period, "t": t, "team": team, "minutes": minutes, "desc": desc}


def goal(period, t, team, **kw):
    return {"kind": "goal", "period": period, "t": t, "team": team, **kw}


def game(events, goalie_log=None):
    for i, e in enumerate(events):
        e["i"] = i
    # A faceoff at the start of every period so that period_lengths sees periods 1-3.
    return {"gameId": 1, "home": HOME, "away": AWAY, "events": events, "players": {},
            "goalies": {HOME: {901}, AWAY: {902}}, "goalie_log": goalie_log or [], "shifts": {}, "has_shifts": False}


def states(events, goalie_log=None):
    g = game(events, goalie_log)
    return B.build_timeline(g)["state"], g


def counts(st, period, t):
    return st[period][t][:2]


class PenaltyRules(unittest.TestCase):

    def test_even_strength_with_no_penalties(self):
        st, _ = states([])
        self.assertEqual(sorted(st), [1, 2, 3])
        self.assertTrue(all(s == (5, 5, False, False) for p in st for s in st[p]))

    def test_minor_runs_two_minutes(self):
        st, _ = states([pen(1, 300, HOME, 2)])
        self.assertEqual(counts(st, 1, 299), (5, 5))
        self.assertEqual(counts(st, 1, 300), (4, 5))
        self.assertEqual(counts(st, 1, 419), (4, 5))
        self.assertEqual(counts(st, 1, 420), (5, 5))
        self.assertEqual(B.strength_for(st[1][350], HOME, HOME), ("4v5", "PK"))
        self.assertEqual(B.strength_for(st[1][350], AWAY, HOME), ("5v4", "PP"))

    def test_power_play_goal_ends_the_minor(self):
        st, _ = states([pen(1, 300, HOME, 2), goal(1, 360, AWAY)])
        self.assertEqual(counts(st, 1, 359), (4, 5))
        self.assertEqual(counts(st, 1, 360), (5, 5))

    def test_jailbreak_shorthanded_goal_ends_the_minor(self):
        # PWHL rule: a goal by the shorthanded team also releases its penalized player.
        st, _ = states([pen(1, 300, HOME, 2), goal(1, 360, HOME)])
        self.assertEqual(counts(st, 1, 360), (5, 5))

    def test_major_runs_its_full_time_despite_goals(self):
        st, _ = states([pen(1, 300, HOME, 5, "Fighting"), goal(1, 360, AWAY), goal(1, 400, AWAY)])
        self.assertEqual(counts(st, 1, 360), (4, 5))
        self.assertEqual(counts(st, 1, 599), (4, 5))
        self.assertEqual(counts(st, 1, 600), (5, 5))

    def test_double_minor_without_a_goal(self):
        st, _ = states([pen(1, 300, HOME, 4, "High-sticking - double minor")])
        self.assertEqual(counts(st, 1, 539), (4, 5))
        self.assertEqual(counts(st, 1, 540), (5, 5))

    def test_goal_in_first_half_of_double_minor_starts_the_second_half(self):
        st, _ = states([pen(1, 300, HOME, 4), goal(1, 360, AWAY)])
        self.assertEqual(counts(st, 1, 360), (4, 5))   # the second minor starts at the goal
        self.assertEqual(counts(st, 1, 479), (4, 5))
        self.assertEqual(counts(st, 1, 480), (5, 5))

    def test_goal_in_second_half_of_double_minor_ends_it(self):
        st, _ = states([pen(1, 300, HOME, 4), goal(1, 450, AWAY)])
        self.assertEqual(counts(st, 1, 449), (4, 5))
        self.assertEqual(counts(st, 1, 450), (5, 5))

    def test_goal_on_a_five_on_three_frees_only_the_first_penalty(self):
        st, _ = states([pen(1, 300, HOME, 2), pen(1, 330, HOME, 2), goal(1, 360, AWAY)])
        self.assertEqual(counts(st, 1, 359), (3, 5))
        self.assertEqual(counts(st, 1, 360), (4, 5))
        self.assertEqual(counts(st, 1, 449), (4, 5))   # the second runs to 330 + 120
        self.assertEqual(counts(st, 1, 450), (5, 5))

    def test_coincidental_single_minors_play_four_on_four(self):
        st, _ = states([pen(1, 300, HOME, 2, "Roughing"), pen(1, 300, AWAY, 2, "Roughing")])
        self.assertEqual(counts(st, 1, 300), (4, 4))
        self.assertEqual(B.strength_for(st[1][300], HOME, HOME), ("4v4", "OTH"))
        self.assertEqual(counts(st, 1, 420), (5, 5))

    def test_coincidental_majors_cancel(self):
        st, _ = states([pen(1, 300, HOME, 5, "Fighting"), pen(1, 300, AWAY, 5, "Fighting")])
        self.assertEqual(counts(st, 1, 300), (5, 5))

    def test_misconduct_changes_no_ones_numbers(self):
        st, _ = states([pen(1, 300, HOME, 10, "Misconduct")])
        self.assertEqual(counts(st, 1, 300), (5, 5))

    def test_two_man_maximum_and_the_queue(self):
        st, _ = states([pen(1, 300, HOME, 2), pen(1, 310, HOME, 2), pen(1, 320, HOME, 2)])
        self.assertEqual(counts(st, 1, 305), (4, 5))
        self.assertEqual(counts(st, 1, 315), (3, 5))
        self.assertEqual(counts(st, 1, 325), (3, 5))   # never fewer than three skaters
        self.assertEqual(counts(st, 1, 425), (3, 5))   # the third penalty began when the first ended (420)
        self.assertEqual(counts(st, 1, 430), (4, 5))   # the second ended at 430
        self.assertEqual(counts(st, 1, 539), (4, 5))
        self.assertEqual(counts(st, 1, 540), (5, 5))

    def test_penalty_carries_into_the_next_period(self):
        st, _ = states([pen(1, 1140, AWAY, 2)])
        self.assertEqual(counts(st, 1, 1199), (5, 4))
        self.assertEqual(counts(st, 2, 0), (5, 4))
        self.assertEqual(counts(st, 2, 59), (5, 4))
        self.assertEqual(counts(st, 2, 60), (5, 5))


class Overtime(unittest.TestCase):

    def test_overtime_is_three_on_three_and_ends_at_the_winning_goal(self):
        st, _ = states([goal(4, 125, HOME)])
        self.assertEqual(len(st[4]), 125)
        self.assertEqual(counts(st, 4, 0), (3, 3))
        self.assertEqual(B.strength_for(st[4][0], HOME, HOME), ("3v3", "OTH"))

    def test_overtime_penalty_adds_a_skater_to_the_other_side(self):
        st, _ = states([pen(4, 60, HOME, 2), goal(4, 250, AWAY)])
        self.assertEqual(counts(st, 4, 59), (3, 3))
        self.assertEqual(counts(st, 4, 60), (3, 4))
        self.assertEqual(B.strength_for(st[4][100], AWAY, HOME), ("4v3", "PP"))
        self.assertEqual(counts(st, 4, 180), (3, 3))

    def test_regulation_penalty_carrying_into_overtime(self):
        st, _ = states([pen(3, 1140, HOME, 2), goal(4, 200, AWAY)])
        self.assertEqual(counts(st, 3, 1199), (4, 5))
        self.assertEqual(counts(st, 4, 0), (3, 4))
        self.assertEqual(counts(st, 4, 60), (3, 3))


class EmptyNet(unittest.TestCase):

    def test_pulled_goalie_from_the_goalie_log(self):
        log = [{"team": HOME, "player": 901, "p0": 1, "t0": 0, "p1": 3, "t1": 1140},
               {"team": AWAY, "player": 902, "p0": 1, "t0": 0, "p1": 3, "t1": 1200}]
        st, _ = states([], log)
        self.assertEqual(st[3][1139], (5, 5, False, False))
        self.assertEqual(st[3][1140], (6, 5, True, False))
        self.assertEqual(B.strength_for(st[3][1150], HOME, HOME), ("6v5", "EN"))
        self.assertEqual(B.strength_for(st[3][1150], AWAY, HOME), ("5v6", "EN"))

    def test_delayed_penalty_extra_attacker_returns_to_net(self):
        # A goalie off for a delayed penalty for 20 s, then back: the log has two stints.
        log = [{"team": AWAY, "player": 902, "p0": 1, "t0": 0, "p1": 2, "t1": 500},
               {"team": AWAY, "player": 902, "p0": 2, "t0": 520, "p1": 3, "t1": 1200},
               {"team": HOME, "player": 901, "p0": 1, "t0": 0, "p1": 3, "t1": 1200}]
        st, _ = states([pen(2, 520, HOME, 2)], log)
        self.assertEqual(st[2][510], (5, 6, False, True))
        self.assertEqual(st[2][520], (4, 5, False, False))


class Timing(unittest.TestCase):

    def test_in_play_events_take_the_second_before_and_faceoffs_take_their_own(self):
        st, g = states([pen(1, 300, HOME, 2)])
        tl = B.build_timeline(g)
        shot = {"kind": "shot", "period": 1, "t": 300}
        faceoff = {"kind": "faceoff", "period": 1, "t": 300}
        self.assertEqual(B.second_of(shot, tl), 299)
        self.assertEqual(B.second_of(faceoff, tl), 300)
        self.assertEqual(B.second_of({"kind": "shot", "period": 1, "t": 0}, tl), 0)
        self.assertEqual(B.second_of({"kind": "shot", "period": 1, "t": 5000}, tl), 1199)
        self.assertIsNone(B.second_of({"kind": "shot", "period": 9, "t": 10}, tl))

    def test_goal_scored_on_the_power_play_is_labelled_from_the_second_before(self):
        g = game([pen(1, 300, HOME, 2), goal(1, 360, AWAY, plus=[], minus=[])])
        tl = B.build_timeline(g)
        gs = B.goal_states(g, tl)
        self.assertEqual(gs[1]["label"], "5v4")
        self.assertEqual(gs[1]["bucket"], "PP")


class Labels(unittest.TestCase):

    def test_label_bucket(self):
        self.assertEqual(B.label_bucket(5, 5, False, False), ("5v5", "5v5"))
        self.assertEqual(B.label_bucket(5, 3, False, False), ("5v3", "PP"))
        self.assertEqual(B.label_bucket(4, 5, False, False), ("4v5", "PK"))
        self.assertEqual(B.label_bucket(4, 4, False, False), ("4v4", "OTH"))
        self.assertEqual(B.label_bucket(3, 3, False, False), ("3v3", "OTH"))
        self.assertEqual(B.label_bucket(6, 5, True, False), ("6v5", "EN"))
        self.assertEqual(B.label_bucket(5, 6, False, True), ("5v6", "EN"))

    def test_goal_with_plus_and_minus_lists_uses_their_counts(self):
        plus = [11, 12, 13, 14, 15, 16]          # six skaters: the scoring team's net was empty
        minus = [21, 22, 23, 24, 25]
        g = game([goal(3, 1180, HOME, plus=plus, minus=minus)])
        gs = B.goal_states(g, B.build_timeline(g))
        self.assertEqual((gs[0]["label"], gs[0]["bucket"]), ("6v5", "EN"))


if __name__ == "__main__":
    unittest.main()
