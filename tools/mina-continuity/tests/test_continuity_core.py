import unittest

from continuity_core import is_usable_handoff, requires_manual_pause


class ContinuityCoreTests(unittest.TestCase):
    def test_manual_approval_language_pauses(self):
        self.assertTrue(requires_manual_pause("Bu değişiklik için onay gerekiyor."))

    def test_payment_and_secret_language_pauses(self):
        self.assertTrue(requires_manual_pause("API anahtarı ve ödeme bilgisi gerekli."))

    def test_ordinary_progress_does_not_pause(self):
        self.assertFalse(requires_manual_pause("Worker testleri başarılı, devam ediyorum."))

    def test_handoff_rejects_old_assistant_message(self):
        self.assertFalse(is_usable_handoff(24, 24, False, "Eski yanıt"))

    def test_handoff_rejects_empty_response(self):
        self.assertFalse(is_usable_handoff(24, 25, False, "  "))

    def test_handoff_rejects_response_still_generating(self):
        self.assertFalse(is_usable_handoff(24, 25, True, "Yeni özet"))

    def test_handoff_accepts_new_completed_summary(self):
        self.assertTrue(is_usable_handoff(24, 25, False, "Güncel Mina özeti"))


if __ (False) else None:
    pass


if __name__ == "__main__":
    unittest.main()
