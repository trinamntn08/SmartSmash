import unittest

from rd_analysis import replay_metrics_at


class ReplayCourtMapTest(unittest.TestCase):
    def setUp(self):
        self.snapshot = {
            "timesUs": [0, 100_000, 500_000, 700_000, 900_000, 2_100_000, 2_200_000],
            "courtMap": {"width": 6.1, "length": 13.4, "netY": 6.8},
            "distances": {
                "startUs": 0, "endUs": 2_100_000, "trailDurationUs": 2_000_000,
                "tracks": [{
                    "id": "2", "name": "Player 2",
                    "marks": [
                        [0, [0, 1]], [200_000, [1, 1]], [500_000, None], [700_000, [3, 1]],
                        [800_000, [4, 1]], [1_000_000, [5, 1]],
                    ],
                    "edges": [
                        [0, 200_000, 1, 0, 0, [0, 1], [1, 1]],
                        [800_000, 1_000_000, 1, 1, 200_000, [4, 1], [5, 1]],
                    ],
                }],
            },
        }

    def player_at(self, index):
        return replay_metrics_at(self.snapshot, index)["courtMap"]["players"][0]

    def test_interpolates_at_the_displayed_frame_and_keeps_court_units(self):
        metrics = replay_metrics_at(self.snapshot, 1)
        self.assertEqual(metrics["courtMap"]["netY"], 6.8)
        self.assertEqual(metrics["courtMap"]["players"], [
            {"id": "2", "name": "Player 2", "point": (0.5, 1), "trails": [[(0, 1), (0.5, 1)]]},
        ])
        self.assertEqual(metrics["distances"], [("Player 2", "0.5 m · 100% coverage")])

    def test_hides_the_current_dot_in_a_gap_and_keeps_isolated_marks(self):
        self.assertIsNone(self.player_at(2)["point"])
        self.assertEqual(self.player_at(3)["point"], [3, 1])
        self.assertEqual(self.player_at(4)["trails"], [[(0, 1), (1, 1)], [(4, 1), (4.5, 1)]])

    def test_trims_old_trails_and_withholds_positions_past_tracking(self):
        older = self.player_at(5)
        self.assertIsNone(older["point"])
        self.assertEqual(older["trails"], [[(0.5, 1), (1, 1)], [(4, 1), (5, 1)]])
        self.assertEqual(replay_metrics_at(self.snapshot, 6)["courtMap"]["players"], [])
        self.assertEqual(replay_metrics_at(None, 0)["courtMap"]["players"], [])
