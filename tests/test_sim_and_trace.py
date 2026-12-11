import unittest

from clips import Clip, LEVELS, SECONDS, Segment
from sim import START_BUFFER, replay
from trace import Trace


def make_clip(num_segments: int) -> Clip:
    segment = Segment(complexity=0.5, quality=(40.0, 60.0, 75.0, 88.0, 95.0))
    return Clip("test", tuple(segment for _ in range(num_segments)))


class TraceTests(unittest.TestCase):
    def test_rate_at_exact_transition_uses_new_rate(self):
        trace = Trace(times=(0.0, 10.0, 25.0), rates=(1000.0, 3000.0, 500.0))
        self.assertEqual(trace.rate_at(0.0), 1000.0)
        self.assertEqual(trace.rate_at(9.999), 1000.0)
        self.assertEqual(trace.rate_at(10.0), 3000.0)
        self.assertEqual(trace.rate_at(25.0), 500.0)
        self.assertEqual(trace.rate_at(100.0), 500.0)

    def test_finish_across_transition_boundary(self):
        # 1200 kb at 1000 kbps for 1s (=1000 kb), then 200 kb at 2000 kbps (=0.1s) -> 1.1s
        trace = Trace(times=(0.0, 1.0), rates=(1000.0, 2000.0))
        self.assertAlmostEqual(trace.finish(0.0, 1200.0), 1.1, places=6)


class SimTests(unittest.TestCase):
    def test_buffer_drains_at_1x_realtime_without_spurious_stalls(self):
        # Level 2 = 1500 kbps -> 6000 kb per 4s segment.
        # On a 3000 kbps trace, each download takes 2.0s (< 4.0s segment duration).
        # Startup fills 2 segments (8.0s): seg 0 at t=2.0s (buf=4), seg 1 at t=4.0s (buf=8, starts).
        # Seg 2 takes 2.0s -> drains 2.0s, adds 4.0s -> buf=10.0s, stall=0.0s.
        clip = make_clip(4)
        trace = Trace(times=(0.0,), rates=(3000.0,))
        play = replay(clip, trace, lambda _state: 2)

        self.assertEqual(len(play.steps), 4)
        self.assertAlmostEqual(play.startup, 4.0, places=6)
        self.assertAlmostEqual(play.playback_start, 4.0, places=6)
        self.assertEqual([s.stall_s for s in play.steps], [0.0, 0.0, 0.0, 0.0])
        self.assertAlmostEqual(play.steps[2].buffer_s, 10.0, places=6)
        self.assertAlmostEqual(play.steps[3].buffer_s, 12.0, places=6)

    def test_stall_calculation_when_download_exceeds_buffer(self):
        # Level 1 = 750 kbps -> 3000 kb per 4s segment.
        # At 300 kbps, each segment takes 10.0s.
        # Seg 0: arrival=10s, buf=4s. Seg 1: arrival=20s, buf=8s (playback starts, startup=20s).
        # Seg 2: elapsed=10s > buf=8s -> stall=2.0s, buf=0+4=4.0s.
        clip = make_clip(3)
        trace = Trace(times=(0.0,), rates=(300.0,))
        play = replay(clip, trace, lambda _state: 1)

        self.assertAlmostEqual(play.startup, 20.0, places=6)
        self.assertAlmostEqual(play.playback_start, 20.0, places=6)
        self.assertAlmostEqual(play.steps[2].stall_s, 2.0, places=6)
        self.assertAlmostEqual(play.steps[2].buffer_s, 4.0, places=6)

    def test_short_clip_starts_after_first_segment(self):
        # 1 segment = 4s < START_BUFFER (8s), so target = 4s.
        clip = make_clip(1)
        self.assertLess(len(clip.segments) * SECONDS, START_BUFFER)
        trace = Trace(times=(0.0,), rates=(1200.0,))  # level 0 = 1200 kb -> 1.0s
        play = replay(clip, trace, lambda _state: 0)

        self.assertAlmostEqual(play.startup, 1.0, places=6)
        self.assertAlmostEqual(play.playback_start, 1.0, places=6)
        self.assertEqual(play.steps[0].stall_s, 0.0)


if __name__ == "__main__":
    unittest.main()
