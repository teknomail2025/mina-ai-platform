from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import mina_continuity as continuity


class FakeMessage:
    def __init__(self, role=None, message_id=None, body=""):
        self.role = role
        self.message_id = message_id
        self.body = body

    def get_attribute(self, name, timeout=None):
        if name == "data-message-author-role":
            return self.role
        if name == "data-message-id":
            return self.message_id
        return None

    def inner_text(self, timeout=None):
        return self.body


class FakeCollection:
    def __init__(self, items):
        self.items = items

    def count(self):
        return len(self.items)

    @property
    def last(self):
        return self.items[-1]


class FakePage:
    def __init__(self, messages):
        self.messages = messages

    def locator(self, selector):
        if selector == '[data-message-author-role]':
            return FakeCollection(self.messages)
        if selector == continuity.ASSISTANT:
            return FakeCollection([m for m in self.messages if m.role == "assistant"])
        raise AssertionError(f"Unexpected selector: {selector}")


class ContinuityUnitTests(unittest.TestCase):
    def make_runner(self):
        return continuity.Runner(Mock(), Mock())

    def test_signature_uses_message_id_and_body(self):
        runner = self.make_runner()
        signature = runner.signature(FakeMessage(message_id="msg-123", body="Yanıt"))
        self.assertEqual(signature, ("msg-123", "Yanıt"))

    def test_signature_uses_stable_hash_when_message_id_is_missing(self):
        runner = self.make_runner()
        message = FakeMessage(body="Türkçe yanıt ✓")
        first = runner.signature(message)
        second = runner.signature(message)
        self.assertEqual(first, second)
        self.assertEqual(first[1], "Türkçe yanıt ✓")
        self.assertEqual(len(first[0]), 64)

    def test_latest_message_role_reports_assistant(self):
        runner = self.make_runner()
        runner.page = FakePage([FakeMessage(role="user"), FakeMessage(role="assistant")])
        self.assertEqual(runner.latest_message_role(), "assistant")

    def test_latest_message_role_reports_user_when_user_is_last(self):
        runner = self.make_runner()
        runner.page = FakePage([FakeMessage(role="assistant"), FakeMessage(role="user")])
        self.assertEqual(runner.latest_message_role(), "user")

    def test_latest_message_role_returns_none_for_empty_conversation(self):
        runner = self.make_runner()
        runner.page = FakePage([])
        self.assertIsNone(runner.latest_message_role())

    def test_handoff_baseline_counts_only_assistant_messages_in_selected_chat(self):
        runner = self.make_runner()
        runner.page = FakePage([
            FakeMessage(role="user", body="Eski soru"),
            FakeMessage(role="assistant", body="Eski yanıt"),
            FakeMessage(role="user", body="Yeni soru"),
            FakeMessage(role="assistant", body="Yeni yanıt"),
        ])
        runner.capture_handoff_baseline()
        self.assertEqual(runner.handoff_assistant_baseline, 2)

    def test_resume_requests_owner_thread_to_resume_without_clearing_pause(self):
        runner = self.make_runner()
        runner.paused_event.set()
        runner.resume()
        self.assertTrue(runner.paused_event.is_set())
        self.assertTrue(runner.resume_event.is_set())

    def test_resume_outside_pause_does_not_queue_a_future_resume(self):
        runner = self.make_runner()
        runner.resume()
        self.assertFalse(runner.resume_event.is_set())

    def test_stop_clears_pause_and_wakes_wait_loop(self):
        runner = self.make_runner()
        runner.paused_event.set()
        runner.stop()
        self.assertTrue(runner.stop_event.is_set())
        self.assertTrue(runner.armed_event.is_set())
        self.assertFalse(runner.paused_event.is_set())

    def test_handoff_timeout_never_writes_the_previous_assistant_answer(self):
        runner = self.make_runner()
        old_answer = FakeMessage(role="assistant", message_id="old-message", body="Önceki yanıt")
        runner.page = FakePage([old_answer])
        runner.send = Mock()
        runner.generating = Mock(return_value=False)
        runner.wait = Mock()
        with tempfile.TemporaryDirectory() as directory:
            handoff_path = Path(directory) / "SESSION_HANDOFF.md"
            with patch.object(continuity, "HANDOFF", handoff_path), patch.object(
                continuity.time, "time", side_effect=[100.0, 281.0]
            ):
                self.assertFalse(runner.rotate())
            self.assertFalse(handoff_path.exists())
        runner.send.assert_called_once()


if __name__ == "__main__":
    unittest.main()
