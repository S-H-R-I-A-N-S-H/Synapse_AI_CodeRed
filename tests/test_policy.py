import json
from pathlib import Path
import unittest

from clips import LEVELS, read_clips
from policy import (
    LAVAController,
    State,
    choose_level,
    decide_level,
    estimate_safe_bandwidth,
    explain_step,
    get_mode_params,
    make_policy,
)
from score import summarize
from sim import replay
from trace import read_trace


class PolicyTests(unittest.TestCase):
    def test_cold_start_selects_safe_initial_level(self):
        state = State(
            segment_index=0,
            complexity=0.5,
            quality=(35.0, 58.0, 76.0, 88.0, 94.0),
            buffer_s=0.0,
            recent_kbps=(),
            previous_level=None,
        )
        level, ctx = decide_level(state, mode="balanced")
        self.assertEqual(level, 0)
        self.assertTrue(ctx.cold_start_capped)
        self.assertEqual(ctx.feasible_levels, (0, 1, 2))

    def test_bandwidth_cliff_triggers_emergency_downshift(self):
        state = State(
            segment_index=10,
            complexity=0.6,
            quality=(35.0, 58.0, 76.0, 88.0, 94.0),
            buffer_s=7.5,
            recent_kbps=(6000.0, 5800.0, 1100.0),
            previous_level=4,
        )
        level, ctx = decide_level(state, mode="balanced")
        self.assertTrue(ctx.cliff_active)
        self.assertLess(ctx.c_safe_kbps, 1100.0)
        self.assertLessEqual(level, 1)

    def test_content_awareness_differentiates_calm_vs_action(self):
        calm_state = State(
            segment_index=5,
            complexity=0.10,
            quality=(75.0, 88.0, 95.0, 96.5, 97.2),
            buffer_s=12.0,
            recent_kbps=(8000.0, 8200.0, 7900.0),
            previous_level=2,
        )
        action_state = State(
            segment_index=5,
            complexity=0.95,
            quality=(30.0, 52.0, 72.0, 88.0, 96.0),
            buffer_s=12.0,
            recent_kbps=(8000.0, 8200.0, 7900.0),
            previous_level=2,
        )
        calm_level = choose_level(calm_state)
        action_level = choose_level(action_state)
        self.assertLess(calm_level, action_level)

    def test_edge_cases_never_raise_and_return_valid_int(self):
        extreme_states = [
            State(0, 0.0, (50.0, 50.0, 50.0, 50.0, 50.0), 0.0, (), None),
            State(1, 1.0, (0.0, 10.0, 20.0, 30.0, 40.0), 0.0, (10.0,), 4),
            State(2, 0.5, (40.0, 60.0, 75.0, 88.0, 95.0), 30.0, (100000.0, 100000.0), 0),
        ]
        for state in extreme_states:
            level = choose_level(state)
            self.assertIs(type(level), int)
            self.assertTrue(0 <= level < len(LEVELS))

    def test_invalid_mode_raises_value_error(self):
        with self.assertRaises(ValueError):
            get_mode_params("turbo")

    def test_bandwidth_estimator_handles_zero_samples_and_single_sample(self):
        params = get_mode_params("balanced")
        c0, cv0, cliff0 = estimate_safe_bandwidth((), params)
        self.assertGreater(c0, 0.0)
        self.assertEqual(cv0, 0.50)
        self.assertFalse(cliff0)

        c1, cv1, cliff1 = estimate_safe_bandwidth((1000.0,), params)
        self.assertAlmostEqual(c1, 780.0)
        self.assertEqual(cv1, 0.35)
        self.assertFalse(cliff1)

    def test_viewer_modes_order_data_consumption_and_work_with_replay(self):
        clip = read_clips(Path("data/clips.json"))["football"]
        trace = read_trace(Path("data/traces/home.csv"))

        live_play = replay(clip, trace, make_policy("live"))
        bal_play = replay(clip, trace, make_policy("balanced"))
        saver_play = replay(clip, trace, make_policy("saver"))

        live_sum = summarize(live_play)
        bal_sum = summarize(bal_play)
        saver_sum = summarize(saver_play)

        self.assertEqual(live_sum.rebuffer_ratio, 0.0)
        self.assertEqual(bal_sum.rebuffer_ratio, 0.0)
        self.assertEqual(saver_sum.rebuffer_ratio, 0.0)
        self.assertGreaterEqual(live_sum.transferred_mb, bal_sum.transferred_mb)
        self.assertGreater(bal_sum.transferred_mb, saver_sum.transferred_mb)
        self.assertGreater(saver_sum.quality_per_mb, live_sum.quality_per_mb)

    def test_data_cap_pacing_respects_budget_and_prioritizes_complex_segments(self):
        clip = read_clips(Path("data/clips.json"))["football"]
        trace = read_trace(Path("data/traces/home.csv"))

        cap_mb = 120.0
        controller = make_policy("balanced", data_cap_mb=cap_mb, total_segments=len(clip.segments))
        play = replay(clip, trace, controller)
        summary = summarize(play)

        self.assertLessEqual(summary.transferred_mb, cap_mb + 1e-6)
        self.assertEqual(summary.rebuffer_ratio, 0.0)
        self.assertEqual(len(controller.history), len(clip.segments))

    def test_tight_data_cap_below_minimum_falls_back_to_level_zero(self):
        clip = read_clips(Path("data/clips.json"))["news"]
        trace = read_trace(Path("data/traces/home.csv"))

        # 150 segments * 0.15 MB = 22.5 MB irreducible minimum; 10 MB cap must safely pick 0
        controller = LAVAController("balanced", data_cap_mb=10.0, total_segments=len(clip.segments))
        play = replay(clip, trace, controller)
        self.assertTrue(all(step.level == 0 for step in play.steps))

    def test_invalid_controller_args_raise_value_error(self):
        with self.assertRaises(ValueError):
            make_policy("balanced", data_cap_mb=0.0, total_segments=10)
        with self.assertRaises(ValueError):
            make_policy("balanced", data_cap_mb=-5.0, total_segments=10)
        with self.assertRaises(ValueError):
            make_policy("balanced", data_cap_mb=50.0, total_segments=None)

    def test_explain_step_generates_valid_counterfactual_json(self):
        ctrl = make_policy("balanced")
        calm_state = State(
            segment_index=5,
            complexity=0.10,
            quality=(75.0, 88.0, 95.0, 96.5, 97.2),
            buffer_s=12.0,
            recent_kbps=(8000.0, 8200.0, 7900.0),
            previous_level=2,
        )
        ctrl(calm_state)
        exp = explain_step(ctrl.history[0], mode="balanced")
        encoded = json.dumps(exp, allow_nan=False)
        self.assertIn("reason_code", encoded)
        self.assertEqual(exp["selected_level"], 2)
        self.assertEqual(exp["reason_code"], "MARGINAL_UTILITY_CAP")
        self.assertIsNotNone(exp["counterfactual"])
        self.assertEqual(exp["counterfactual"]["vs_bitrate_kbps"], 3000)

    def test_explain_step_covers_cold_start_optimal_and_cap_mask(self):
        ctrl = make_policy("balanced", data_cap_mb=10.0, total_segments=100)
        ctrl(State(0, 0.5, (35.0, 58.0, 76.0, 88.0, 94.0), 0.0, (), None))
        exp0 = explain_step(ctrl.history[0], mode="balanced")
        self.assertEqual(exp0["reason_code"], "DATA_BUDGET_CAP_MASK")

        ctrl_cold = make_policy("balanced")
        ctrl_cold(State(0, 0.5, (35.0, 58.0, 76.0, 88.0, 94.0), 0.0, (), None))
        exp_cold = explain_step(ctrl_cold.history[0], mode="balanced")
        self.assertIn(exp_cold["reason_code"], ("STALL_RISK_GUARD", "VOLATILITY_HEADROOM"))

        ctrl_top = make_policy("live")
        ctrl_top(State(5, 0.95, (30.0, 52.0, 72.0, 88.0, 98.0), 15.0, (12000.0, 12000.0, 12000.0), 4))
        exp_top = explain_step(ctrl_top.history[0], mode="live")
        self.assertEqual(exp_top["selected_level"], 4)
        self.assertEqual(exp_top["reason_code"], "OPTIMAL_QUALITY")
        self.assertIsNone(exp_top["counterfactual"])


if __name__ == "__main__":
    unittest.main()
