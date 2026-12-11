import json
import shutil
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import desk
from clips import Clip, LEVELS, SECONDS, Segment, read_clips
from policy import baseline, explain_step, make_policy
from score import summarize
from sim import replay
from trace import Trace, read_trace


class SimAndTraceEdgeTests(unittest.TestCase):
    def test_conservation_and_determinism_across_all_clips_and_traces(self):
        clips = read_clips(Path("data/clips.json"))
        for trace_name in ("mobile", "home", "evening"):
            trace = read_trace(Path(f"data/traces/{trace_name}.csv"))
            for clip in clips.values():
                for make_fn in (
                    lambda: baseline,
                    lambda: make_policy("live"),
                    lambda: make_policy("balanced"),
                    lambda: make_policy("saver"),
                    lambda n=len(clip.segments): make_policy("balanced", data_cap_mb=80.0, total_segments=n),
                ):
                    p1 = replay(clip, trace, make_fn())
                    p2 = replay(clip, trace, make_fn())
                    self.assertEqual(p1, p2)
                    stall_sum = sum(step.stall_s for step in p1.steps)
                    expected_end = p1.playback_start + len(clip.segments) * SECONDS + stall_sum
                    self.assertAlmostEqual(p1.ended_at, expected_end, places=6)
                    self.assertEqual([s.index for s in p1.steps], list(range(len(clip.segments))))
                    for step in p1.steps:
                        self.assertGreaterEqual(step.buffer_s, 0.0)
                        self.assertGreaterEqual(step.stall_s, 0.0)
                        self.assertGreater(step.finished_at, step.started_at)

    def test_extreme_high_bandwidth_does_not_divide_by_zero(self):
        clip = Clip("fast", tuple(Segment(0.5, (40.0, 60.0, 75.0, 88.0, 95.0)) for _ in range(5)))
        trace = Trace(times=(0.0,), rates=(1e25,))
        play = replay(clip, trace, make_policy("balanced"))
        self.assertEqual(len(play.steps), 5)
        self.assertTrue(all(s.stall_s == 0.0 for s in play.steps))

    def test_trace_csv_validation_rejects_malformed_inputs(self):
        bad_csvs = [
            "time_s,bitrate\n0,1000\n",
            "time_s,kbps\n1,1000\n",
            "time_s,kbps\n0,1000\n0,2000\n",
            "time_s,kbps\n0,1000\n5,2000\n3,1500\n",
            "time_s,kbps\n0,0\n",
            "time_s,kbps\n0,-500\n",
            "time_s,kbps\n0,nan\n",
            "time_s,kbps\n0,abc\n",
            "time_s,kbps\n0\n",
        ]
        with tempfile.TemporaryDirectory() as tmp:
            for idx, content in enumerate(bad_csvs):
                p = Path(tmp) / f"bad_{idx}.csv"
                p.write_text(content, encoding="utf-8")
                with self.assertRaises(ValueError, msg=f"Did not reject case {idx}: {content!r}"):
                    read_trace(p)

            empty = Path(tmp) / "empty.csv"
            empty.write_text("", encoding="utf-8")
            self.assertIsNone(read_trace(empty))


class PolicyAuditTests(unittest.TestCase):
    def test_tight_feasible_caps_never_exceed_budget(self):
        clips = read_clips(Path("data/clips.json"))
        trace = read_trace(Path("data/traces/home.csv"))
        for cap in (22.5, 25.0, 50.0, 80.0):
            for clip in clips.values():
                ctrl = make_policy("balanced", data_cap_mb=cap, total_segments=len(clip.segments))
                play = replay(clip, trace, ctrl)
                self.assertLessEqual(summarize(play).transferred_mb, cap + 1e-6)

    def test_feasible_counterfactual_margins_are_non_negative(self):
        clips = read_clips(Path("data/clips.json"))
        trace = read_trace(Path("data/traces/mobile.csv"))
        for mode in ("live", "balanced", "saver"):
            ctrl = make_policy(mode)
            replay(clips["football"], trace, ctrl)
            for rec in ctrl.history:
                exp = explain_step(rec, mode=mode)
                cf = exp["counterfactual"]
                if cf is not None:
                    cf_lvl = LEVELS.index(cf["vs_bitrate_kbps"])
                    if cf_lvl in rec.context.feasible_levels:
                        self.assertGreaterEqual(cf["margin"], -1e-6)


class DeskAuditTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), desk.Desk)
        self.server.traces = dict(desk.TRACES)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def _get_json(self, path):
        try:
            with urllib.request.urlopen(self.base + path) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8"))

    def _post_json(self, path, body, headers=None):
        req = urllib.request.Request(self.base + path, data=body, headers=headers or {}, method="POST")
        try:
            with urllib.request.urlopen(req) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8"))

    def test_replay_endpoint_valid_and_invalid_queries(self):
        code, options = self._get_json("/replay")
        self.assertEqual(code, 200)
        self.assertEqual(set(options.keys()), {"clips", "traces", "modes"})

        code, empty_clip = self._get_json("/replay?clip=")
        self.assertEqual(code, 400)
        self.assertIn("error", empty_clip)

        code, bad_mode = self._get_json("/replay?clip=football&trace=mobile&mode=turbo")
        self.assertEqual(code, 400)

        code, bad_cap = self._get_json("/replay?clip=football&trace=mobile&data_cap_mb=-10")
        self.assertEqual(code, 400)

        code, ok = self._get_json("/replay?clip=football&trace=mobile&mode=balanced&data_cap_mb=80")
        self.assertEqual(code, 200)
        self.assertEqual(ok["config"], {"mode": "balanced", "data_cap_mb": 80.0})
        self.assertLessEqual(ok["candidate"]["summary"]["transferred_mb"], 80.0 + 1e-6)
        self.assertEqual(len(ok["candidate"]["explanations"]), len(ok["candidate"]["steps"]))

    def test_cleanup_handles_non_string_and_invalid_bodies(self):
        for payload in (b'{"upload_id": 123}', b'{"upload_id": ["abc"]}', b'{"upload_id": null}', b'[]'):
            code, data = self._post_json("/upload-cleanup", payload, {"Content-Type": "application/json"})
            self.assertEqual(code, 200)
            self.assertFalse(data["cleaned"])

        code, bad_json = self._post_json("/upload-cleanup", b"{not-json", {"Content-Type": "application/json"})
        self.assertEqual(code, 400)
        self.assertIn("error", bad_json)

    def test_upload_validation_path_traversal_timeout_and_ogg_mime(self):
        with patch("desk.shutil.which", return_value="ffmpeg"):
            # Path traversal filename only extracts extension; bad extension still rejected
            code, _ = self._post_json(
                "/upload-video",
                b"hello",
                {"X-File-Name": "../../evil.txt", "Content-Type": "text/plain"},
            )
            self.assertEqual(code, 400)

            # Oversized body (> 100 MB) returns 413 cleanly
            req = urllib.request.Request(
                self.base + "/upload-video",
                data=b"x" * 64,
                headers={"X-File-Name": "big.mp4", "Content-Type": "video/mp4"},
                method="POST",
            )
            with patch.object(desk, "MAX_UPLOAD_BYTES", 32):
                try:
                    urllib.request.urlopen(req)
                    self.fail("Expected 413")
                except urllib.error.HTTPError as err:
                    self.assertEqual(err.code, 413)

            # Timeout returns 504 and cleans temp dir
            before = set(desk.UPLOAD_ROOT.iterdir())
            with patch(
                "desk.subprocess.run",
                side_effect=subprocess.TimeoutExpired(cmd=["ffmpeg"], timeout=120),
            ):
                code, payload = self._post_json(
                    "/upload-video",
                    b"fake-video-data",
                    {"X-File-Name": "slow.mp4", "Content-Type": "video/mp4"},
                )
            self.assertEqual(code, 504)
            self.assertIn("timed out", payload["error"])
            self.assertEqual(before, set(desk.UPLOAD_ROOT.iterdir()))

            # .ogg upload with application/ogg is accepted and served as video/ogg
            def fake_run(cmd, **kwargs):
                Path(cmd[-1]).write_bytes(b"mp4-low")
                return SimpleNamespace(returncode=0, stderr="")

            with patch("desk.subprocess.run", side_effect=fake_run):
                code, uploaded = self._post_json(
                    "/upload-video",
                    b"ogg-bytes",
                    {"X-File-Name": "../../clip.ogg", "Content-Type": "application/ogg"},
                )
            self.assertEqual(code, 200)
            with urllib.request.urlopen(self.base + uploaded["high_url"]) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("Content-Type"), "video/ogg")
                self.assertEqual(resp.read(), b"ogg-bytes")
            self._post_json(
                "/upload-cleanup",
                json.dumps({"upload_id": uploaded["upload_id"]}).encode("utf-8"),
                {"Content-Type": "application/json"},
            )

    def test_failed_replacement_preserves_existing_upload_and_range_edges(self):
        sample_low = Path("web/media/training-ground-low.mp4").read_bytes()

        def fake_run(cmd, **kwargs):
            Path(cmd[-1]).write_bytes(sample_low)
            return SimpleNamespace(returncode=0, stderr="")

        with patch("desk.shutil.which", return_value="ffmpeg"), patch("desk.subprocess.run", side_effect=fake_run):
            code, first = self._post_json(
                "/upload-video",
                b"0123456789ABCDEF",
                {"X-File-Name": "good.mp4", "Content-Type": "video/mp4"},
            )
            self.assertEqual(code, 200)

        # Failed replacement must not destroy existing successful upload
        with patch("desk.shutil.which", return_value=None):
            code, _ = self._post_json(
                "/upload-video",
                b"replacement",
                {
                    "X-File-Name": "new.mp4",
                    "X-Previous-Upload": first["upload_id"],
                    "Content-Type": "video/mp4",
                },
            )
            self.assertEqual(code, 503)

        # Existing upload still serves full & suffix range requests
        with urllib.request.urlopen(
            urllib.request.Request(self.base + first["high_url"], headers={"Range": "bytes=-4"})
        ) as resp:
            self.assertEqual(resp.status, 206)
            self.assertEqual(resp.headers.get("Content-Range"), "bytes 12-15/16")
            self.assertEqual(resp.read(), b"CDEF")

        # Invalid range returns 416
        try:
            urllib.request.urlopen(
                urllib.request.Request(self.base + first["high_url"], headers={"Range": "bytes=999-1000"})
            )
            self.fail("Expected 416")
        except urllib.error.HTTPError as err:
            self.assertEqual(err.code, 416)

        # Invalid upload token returns 404
        try:
            urllib.request.urlopen(self.base + "/uploaded/not-a-valid-token/high")
            self.fail("Expected 404")
        except urllib.error.HTTPError as err:
            self.assertEqual(err.code, 404)

        self._post_json(
            "/upload-cleanup",
            json.dumps({"upload_id": first["upload_id"]}).encode("utf-8"),
            {"Content-Type": "application/json"},
        )

    def test_concurrent_replay_and_media_serving_with_cleanup(self):
        sample_low = Path("web/media/training-ground-low.mp4").read_bytes()

        def fake_run(cmd, **kwargs):
            Path(cmd[-1]).write_bytes(sample_low)
            return SimpleNamespace(returncode=0, stderr="")

        with patch("desk.shutil.which", return_value="ffmpeg"), patch("desk.subprocess.run", side_effect=fake_run):
            code, up = self._post_json(
                "/upload-video",
                sample_low,
                {"X-File-Name": "conc.mp4", "Content-Type": "video/mp4"},
            )
            self.assertEqual(code, 200)

        def fetch_replay(idx):
            c, data = self._get_json("/replay?clip=news&trace=mobile&mode=balanced")
            return c, len(data.get("candidate", {}).get("steps", []))

        def fetch_media(idx):
            try:
                with urllib.request.urlopen(self.base + up["low_url"]) as r:
                    return r.status
            except urllib.error.HTTPError as err:
                return err.code

        with ThreadPoolExecutor(max_workers=6) as pool:
            replay_futures = [pool.submit(fetch_replay, i) for i in range(6)]
            media_futures = [pool.submit(fetch_media, i) for i in range(6)]
            cleanup_future = pool.submit(
                self._post_json,
                "/upload-cleanup",
                json.dumps({"upload_id": up["upload_id"]}).encode("utf-8"),
                {"Content-Type": "application/json"},
            )
            for f in replay_futures:
                self.assertEqual(f.result(), (200, 150))
            for f in media_futures:
                self.assertIn(f.result(), (200, 404))
            self.assertEqual(cleanup_future.result()[0], 200)

    def test_real_ffmpeg_end_to_end_when_installed(self):
        if not shutil.which("ffmpeg"):
            self.skipTest("ffmpeg not installed")
        sample_high = Path("web/media/training-ground.mp4").read_bytes()
        code, uploaded = self._post_json(
            "/upload-video",
            sample_high,
            {"X-File-Name": "training-ground.mp4", "Content-Type": "video/mp4"},
        )
        self.assertEqual(code, 200)
        self.assertGreater(uploaded["low_bytes"], 0)
        with urllib.request.urlopen(
            urllib.request.Request(self.base + uploaded["low_url"], headers={"Range": "bytes=0-1023"})
        ) as resp:
            self.assertEqual(resp.status, 206)
            self.assertEqual(len(resp.read()), 1024)
        self._post_json(
            "/upload-cleanup",
            json.dumps({"upload_id": uploaded["upload_id"]}).encode("utf-8"),
            {"Content-Type": "application/json"},
        )


if __name__ == "__main__":
    unittest.main()
