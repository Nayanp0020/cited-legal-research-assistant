"""Runs without a Groq key or the search model:  python -m unittest discover -s tests -v"""
import os, tempfile, time, unittest
from contextlib import closing
from unittest import mock
from app import evaluation, qa, search, store
from app.db import connect

class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"LEGAL_DB": os.path.join(self.tmp.name, "t.db")})
        self.env.start()
        store._failures.clear()
        with closing(connect()) as con, con:
            con.execute("INSERT INTO documents VALUES(1,'it_act_2000.pdf')")
            con.execute("INSERT INTO sections VALUES(1,1,'43A','Compensation','Where a body corporate is negligent it shall pay damages.',1)")

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

class Accounts(Base):
    def test_login_logout_and_lockout(self):
        store.set_user("Admin", "password123", "admin", first_only=True)
        with self.assertRaises(ValueError):
            store.set_user("other", "password123", first_only=True)
        token = store.login("admin", "password123")
        self.assertEqual(store.session_user(token)["role"], "admin")
        store.logout(token)
        self.assertIsNone(store.session_user(token))
        for _ in range(5):
            self.assertIsNone(store.login("admin", "wrong-password"))
        self.assertIsNone(store.login("admin", "password123"))

class SettingsAndLogs(Base):
    def test_endpoint_rules(self):
        for bad in ("http://example.com", "ftp://x", "nonsense"):
            with self.assertRaises(ValueError):
                store.save_settings("m", bad, 0.4)
        store.save_settings("m", "http://localhost:11434", 0.4)
        self.assertEqual(store.settings()["GROQ_MODEL"], "m")

    def test_usage_summary(self):
        for ms in (10, 30):
            store.log("request", "a", "GET /api/x", 200, ms)
        self.assertEqual(store.usage()["summary"]["request"], {"count": 2, "avg_ms": 20, "p95_ms": 30})

class Citations(Base):
    def check(self, quote, answer="Section 43A applies."):
        with closing(connect()) as con:
            source = dict(con.execute("SELECT * FROM sections").fetchone())
            return qa.verify({"answer": answer, "citations": [{"id": 1, "quote": quote}]}, [source], con)

    def test_verify(self):
        self.assertTrue(self.check("body corporate is negligent"))
        self.assertFalse(self.check("body corporate is careless"))
        self.assertFalse(self.check("body corporate is negligent", "Section 99 applies."))

class Evaluations(Base):
    def test_question_set_is_40(self):
        items = evaluation.parse("questions.json", evaluation.BUILTIN.read_bytes())
        self.assertEqual((len(items), sum(i["answerable"] for i in items)), (40, 35))
        from_csv = evaluation.parse("q.csv", evaluation.BUILTIN.with_suffix(".csv").read_bytes())
        self.assertEqual(from_csv, items)

    def test_bad_file(self):
        with self.assertRaises(ValueError):
            evaluation.parse("q.csv", b"question,answerable\nWhat is this?,true\n")

    def test_full_run_and_report(self):
        items = evaluation.parse("q.csv", b"question,answerable,document,sections\n"
                                 b"What does section 43A say?,true,it_act,43A\nWhat is the GST rate?,false,,\n")
        reply = {"supported": True, "answer": "=Section 43A applies.",
                 "citations": [{"id": 1, "quote": "body corporate is negligent"}]}
        with mock.patch.dict(search.STATE, {"ready": True}), mock.patch.object(qa.llm, "generate", return_value=reply), \
             mock.patch.object(qa.search, "hybrid", return_value=([1], 0.0)):
            run_id = evaluation.start(items, "test")
            for _ in range(200):
                if evaluation.runs()[0]["state"] != "running":
                    break
                time.sleep(0.02)
        data = evaluation.report(run_id)
        s = data["summary"]
        self.assertEqual((s["passed"], s["citation_accuracy"], s["refusal_rate"], s["correct_refusal"]),
                         (2, 100.0, 50.0, 100.0))
        self.assertIn("'=Section", evaluation.to_csv(data))

    def test_errors_are_not_refusals(self):
        item = {"question": "q", "answerable": False, "sections": [], "document": ""}
        result = evaluation.score(item, {"supported": False, "error": True}, [])
        self.assertEqual(result["status"], "error")
        summary = evaluation.summarize([(item, {**result, "latency_ms": 1})], 1)
        self.assertIsNone(summary["refusal_rate"])

if __name__ == "__main__":
    unittest.main()