"""HTTP checks. Needs requirements-dev.txt; skipped if FastAPI is not installed."""
import os, tempfile, unittest
from unittest import mock

try:
    from fastapi.testclient import TestClient
    from app.main import app
except ImportError:
    TestClient = None

@unittest.skipUnless(TestClient, "FastAPI test client not installed")
class Api(unittest.TestCase):
    def test_sign_in_is_required(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {"LEGAL_DB": os.path.join(tmp, "t.db")}):
            client = TestClient(app)  # not used as a context manager, so no index build
            self.assertEqual(client.get("/api/documents").status_code, 401)
            user = {"username": "admin", "password": "password123"}
            self.assertEqual(client.post("/api/auth/setup", json=user).status_code, 200)
            self.assertEqual(client.get("/api/documents").status_code, 200)
            self.assertEqual(client.get("/api/logs").status_code, 200)
            self.assertEqual(client.get("/api/eval/runs").json(), [])
            client.post("/api/auth/logout")
            self.assertEqual(client.get("/api/documents").status_code, 401)
