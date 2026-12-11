import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from desk import Desk, TRACES


class DeskServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Desk)
        cls.server.traces = dict(TRACES)
        cls.port = cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def _get(self, path, headers=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as err:
            return err.code, dict(err.headers), err.read()

    def test_favicon_returns_204_no_content(self):
        status, _, body = self._get("/favicon.ico")
        self.assertEqual(status, 204)
        self.assertEqual(body, b"")

    def test_media_range_requests_stream_exact_bytes(self):
        status_full, _, full_body = self._get("/media/training-ground.mp4")
        self.assertEqual(status_full, 200)

        status_part, hdrs, part_body = self._get("/media/training-ground.mp4", {"Range": "bytes=0-1023"})
        self.assertEqual(status_part, 206)
        self.assertEqual(len(part_body), 1024)
        self.assertEqual(part_body, full_body[:1024])
        self.assertEqual(hdrs.get("Content-Range"), f"bytes 0-1023/{len(full_body)}")

        status_bad, _, _ = self._get("/media/training-ground.mp4", {"Range": "bytes=99999999-"})
        self.assertEqual(status_bad, 416)

    def test_replay_endpoint_validates_inputs_and_returns_explanations(self):
        status_ok, _, body_ok = self._get("/replay?clip=football&trace=mobile&mode=balanced&data_cap_mb=80")
        self.assertEqual(status_ok, 200)
        payload = json.loads(body_ok)
        self.assertEqual(len(payload["candidate"]["steps"]), 150)
        self.assertEqual(len(payload["candidate"]["explanations"]), 150)

        status_bad, _, body_bad = self._get("/replay?clip=football&trace=mobile&data_cap_mb=-5")
        self.assertEqual(status_bad, 400)
        self.assertIn("error", json.loads(body_bad))


if __name__ == "__main__":
    unittest.main()
