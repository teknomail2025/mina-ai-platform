import hashlib
import hmac
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path


VALID_PATCH = (
    "diff --git a/app.js b/app.js\n"
    "--- a/app.js\n"
    "+++ b/app.js\n"
    "@@ -1 +1 @@\n"
    "-const oldValue = 1;\n"
    "+const newValue = 2;\n"
)
PROPOSAL_ID = "123e4567-e89b-42d3-a456-426614174000"
BASE_SHA = "a" * 40
SECRET = "test-only-self-healing-approval-secret-32"


class ValidatorTests(unittest.TestCase):
    def run_validator(self, patch, issued_at=None, secret=SECRET, signature=None, base_sha=BASE_SHA):
        issued_at = issued_at or str(int(time.time() * 1000))
        digest = hashlib.sha256(patch.encode("utf-8")).hexdigest()
        message = "\n".join((PROPOSAL_ID, base_sha, digest, issued_at)).encode("utf-8")
        signature = signature or hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
        with tempfile.TemporaryDirectory() as runner_temp:
            env = os.environ.copy()
            env.update({
                "BASE_SHA": base_sha,
                "PATCH_JSON": json.dumps(patch),
                "PROPOSAL_ID": PROPOSAL_ID,
                "APPROVAL_ISSUED_AT": issued_at,
                "APPROVAL_SIGNATURE": signature,
                "APPROVAL_SECRET": secret,
                "RUNNER_TEMP": runner_temp,
            })
            script = Path(__file__).with_name("validate_self_healing_patch.py")
            result = subprocess.run(
                [sys.executable, str(script)],
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            artifact = Path(runner_temp) / "mina-repair.patch"
            return result, artifact.exists()

    def test_accepts_well_formed_allowlisted_patch(self):
        result, artifact_exists = self.run_validator(VALID_PATCH)
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)
        self.assertTrue(artifact_exists)

    def test_rejects_path_traversal(self):
        patch = VALID_PATCH.replace("a/app.js b/app.js", "a/../../secrets b/../../secrets")
        patch = patch.replace("--- a/app.js", "--- a/../../secrets").replace("+++ b/app.js", "+++ b/../../secrets")
        result, artifact_exists = self.run_validator(patch)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_mode_and_binary_metadata(self):
        patch = VALID_PATCH.replace("--- a/app.js", "new file mode 100644\n--- a/app.js")
        result, artifact_exists = self.run_validator(patch)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_hunk_line_count_mismatch(self):
        patch = VALID_PATCH.replace("@@ -1 +1 @@", "@@ -1 +1,2 @@")
        result, artifact_exists = self.run_validator(patch)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_overlapping_or_out_of_order_hunks(self):
        patch = VALID_PATCH + (
            "@@ -1 +1 @@\n"
            "-const secondOld = 1;\n"
            "+const secondNew = 2;\n"
        )
        result, artifact_exists = self.run_validator(patch)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_dangerous_added_code(self):
        patch = VALID_PATCH.replace("+const newValue = 2;", '+eval("process.env.SECRET");')
        result, artifact_exists = self.run_validator(patch)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_paths_outside_the_worker_allowlist(self):
        patch = VALID_PATCH.replace("app.js", "media.js")
        result, artifact_exists = self.run_validator(patch)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_tampered_approval_signature(self):
        result, artifact_exists = self.run_validator(VALID_PATCH, signature="0" * 64)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_expired_approval_signature(self):
        expired_at = str(int(time.time() * 1000) - 700000)
        result, artifact_exists = self.run_validator(VALID_PATCH, issued_at=expired_at)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_future_dated_approval_signature(self):
        future_at = str(int(time.time() * 1000) + 60000)
        result, artifact_exists = self.run_validator(VALID_PATCH, issued_at=future_at)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)

    def test_rejects_short_approval_secret_and_invalid_base_sha(self):
        short_secret, secret_artifact = self.run_validator(VALID_PATCH, secret="short")
        self.assertNotEqual(short_secret.returncode, 0)
        self.assertFalse(secret_artifact)
        bad_sha, sha_artifact = self.run_validator(VALID_PATCH, base_sha="not-a-commit")
        self.assertNotEqual(bad_sha.returncode, 0)
        self.assertFalse(sha_artifact)

    def test_rejects_duplicate_file_entries(self):
        patch = VALID_PATCH + VALID_PATCH
        result, artifact_exists = self.run_validator(patch)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(artifact_exists)


if __name__ == "__main__":
    unittest.main()
