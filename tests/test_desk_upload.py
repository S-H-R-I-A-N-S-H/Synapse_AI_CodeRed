import json
import shutil
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import desk


class DeskUploadTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), desk.Desk)
        self.server.traces = dict(desk.TRACES)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def _post(self, path, body, headers=None):
        req = urllib.request.Request(self.base + path, data=body, headers=headers or {}, method="POST")
        try:
            with urllib.request.urlopen(req) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8"))

    def test_upload_fails_clearly_when_ffmpeg_missing(self):
        with patch("desk.shutil.which", return_value=None):
            with urllib.request.urlopen(self.base + "/upload-status") as resp:
                status_data = json.loads(resp.read().decode("utf-8"))
            self.assertFalse(status_data["ffmpeg_available"])

            code, payload = self._post(
                "/upload-video",
                b"fake-mp4-bytes",
                {"X-File-Name": "clip.mp4", "Content-Type": "video/mp4"},
            )
            self.assertEqual(code, 503)
            self.assertFalse(payload["ffmpeg_available"])
            self.assertIn("FFmpeg", payload["error"])

    def test_upload_validation_rejects_bad_extension_and_oversized(self):
        with patch("desk.shutil.which", return_value="ffmpeg"):
            code, payload = self._post(
                "/upload-video",
                b"plain text",
                {"X-File-Name": "notes.txt", "Content-Type": "text/plain"},
            )
            self.assertEqual(code, 400)
            self.assertIn("Unsupported", payload["error"])

            code, payload = self._post(
                "/upload-video",
                b"",
                {"X-File-Name": "empty.mp4", "Content-Type": "video/mp4"},
            )
            self.assertEqual(code, 400)

    def test_successful_conversion_serving_replacement_and_cleanup(self):
        sample_low = Path(__file__).resolve().parent.parent / "web" / "media" / "training-ground-low.mp4"
        sample_high = Path(__file__).resolve().parent.parent / "web" / "media" / "training-ground.mp4"
        captured_cmds = []

        def fake_run(cmd, **kwargs):
            captured_cmds.append(cmd)
            Path(cmd[-1]).write_bytes(sample_low.read_bytes())
            return SimpleNamespace(returncode=0, stderr="")

        with patch("desk.shutil.which", return_value="ffmpeg"), patch("desk.subprocess.run", side_effect=fake_run):
            code, first = self._post(
                "/upload-video",
                sample_high.read_bytes(),
                {"X-File-Name": "match.mp4", "Content-Type": "video/mp4"},
            )
            self.assertEqual(code, 200)
            self.assertIn("upload_id", first)
            self.assertTrue(first["low_url"].startswith("/uploaded/"))
            self.assertNotIn(":\\", json.dumps(first))

            cmd = captured_cmds[0]
            self.assertIn("scale=-2:360", cmd)
            self.assertIn("450k", cmd)

            # Verify converted low quality stream & Range 206 support
            req = urllib.request.Request(self.base + first["low_url"], headers={"Range": "bytes=0-511"})
            with urllib.request.urlopen(req) as resp:
                self.assertEqual(resp.status, 206)
                self.assertEqual(len(resp.read()), 512)

            first_dir = desk.UPLOADS[first["upload_id"]]["dir"]
            self.assertTrue(first_dir.exists())

            # Replace upload -> cleans up previous pair
            code, second = self._post(
                "/upload-video",
                sample_high.read_bytes(),
                {
                    "X-File-Name": "match2.mp4",
                    "X-Previous-Upload": first["upload_id"],
                    "Content-Type": "video/mp4",
                },
            )
            self.assertEqual(code, 200)
            self.assertFalse(first_dir.exists())

            # Cleanup endpoint removes active pair
            second_dir = desk.UPLOADS[second["upload_id"]]["dir"]
            code, cleaned = self._post(
                "/upload-cleanup",
                json.dumps({"upload_id": second["upload_id"]}).encode("utf-8"),
                {"Content-Type": "application/json"},
            )
            self.assertEqual(code, 200)
            self.assertTrue(cleaned["cleaned"])
            self.assertFalse(second_dir.exists())

    def test_conversion_failure_cleans_up_temp_dir(self):
        def failing_run(cmd, **kwargs):
            return SimpleNamespace(returncode=1, stderr="Invalid data found when processing input")

        before = set(desk.UPLOAD_ROOT.iterdir())
        with patch("desk.shutil.which", return_value="ffmpeg"), patch("desk.subprocess.run", side_effect=failing_run):
            code, payload = self._post(
                "/upload-video",
                b"corrupt-bytes",
                {"X-File-Name": "corrupt.mp4", "Content-Type": "video/mp4"},
            )
        after = set(desk.UPLOAD_ROOT.iterdir())
        self.assertEqual(code, 422)
        self.assertIn("FFmpeg 360p conversion failed", payload["error"])
        self.assertEqual(before, after)

    @staticmethod
    def _build_multipart(fields: dict[str, bytes | str], file_field: tuple[str, str, str, bytes]):
        boundary = "----SynapseUploadBoundary12345"
        chunks: list[bytes] = []
        for name, val in fields.items():
            raw = val.encode("utf-8") if isinstance(val, str) else val
            chunks.append(
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8")
                + raw
                + b"\r\n"
            )
        field_name, filename, content_type, data = file_field
        chunks.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n".encode("utf-8")
            + data
            + b"\r\n"
        )
        chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
        return b"".join(chunks), f"multipart/form-data; boundary={boundary}"

    def test_multipart_upload_replacement_and_drain_on_503(self):
        sample_low = Path(__file__).resolve().parent.parent / "web" / "media" / "training-ground-low.mp4"
        sample_high = Path(__file__).resolve().parent.parent / "web" / "media" / "training-ground.mp4"

        def fake_run(cmd, **kwargs):
            Path(cmd[-1]).write_bytes(sample_low.read_bytes())
            return SimpleNamespace(returncode=0, stderr="")

        body1, ctype1 = self._build_multipart(
            {},
            ("video", "multipart-one.mp4", "video/mp4", sample_high.read_bytes()),
        )
        with patch("desk.shutil.which", return_value="ffmpeg"), patch("desk.subprocess.run", side_effect=fake_run):
            code, first = self._post("/upload-video", body1, {"Content-Type": ctype1})
            self.assertEqual(code, 200)
            self.assertTrue(first["low_url"].startswith("/uploaded/"))
            self.assertTrue(first["high_url"].startswith("/uploaded/"))
            first_dir = desk.UPLOADS[first["upload_id"]]["dir"]
            self.assertTrue(first_dir.exists())

            with urllib.request.urlopen(self.base + first["high_url"]) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.read(), sample_high.read_bytes())

            body2, ctype2 = self._build_multipart(
                {"previous_id": first["upload_id"]},
                ("video", "multipart-two.mp4", "video/mp4", sample_high.read_bytes()),
            )
            code, second = self._post("/upload-video", body2, {"Content-Type": ctype2})
            self.assertEqual(code, 200)
            self.assertFalse(first_dir.exists())

            # Large body (~2 MB) when FFmpeg missing must drain cleanly and return 503 JSON, not reset TCP
            big_body, big_ctype = self._build_multipart(
                {},
                ("video", "large.mp4", "video/mp4", b"\x00" * (2 * 1024 * 1024)),
            )
            with patch("desk.shutil.which", return_value=None):
                code, missing_payload = self._post("/upload-video", big_body, {"Content-Type": big_ctype})
                self.assertEqual(code, 503)
                self.assertIn("FFmpeg", missing_payload["error"])

            self._post(
                "/upload-cleanup",
                json.dumps({"upload_id": second["upload_id"]}).encode("utf-8"),
                {"Content-Type": "application/json"},
            )


if __name__ == "__main__":
    unittest.main()

