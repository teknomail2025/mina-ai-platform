import hashlib
import hmac
import json
import os
import pathlib
import re
import sys
import time


def fail(message):
    sys.exit(message)


def validate_unified_diff(patch):
    allowed = {"worker/src/index.js", "app.js", "media.js", "auth.js", "voice.js", "i18n.js"}
    forbidden_metadata = (
        "new file mode ", "deleted file mode ", "old mode ", "new mode ",
        "rename from ", "rename to ", "copy from ", "copy to ",
        "GIT binary patch", "Binary files ", "similarity index ", "dissimilarity index "
    )
    dangerous_added = re.compile(
        r"(?:\\b(?:eval|Function)\\s*\\(|child_process|process\\.env|"
        r"localStorage\\.(?:setItem|removeItem)|document\\.cookie|"
        r"(?:DROP|ALTER)\\s+TABLE|\\b(?:INSERT|UPDATE|DELETE)\\s+(?:INTO|FROM)\\b|"
        r"wrangler\\s+deploy|git\\s+push|Bearer\\s+|AIza[0-9A-Za-z_-]{20,}|"
        r"gh[pousr]_[A-Za-z0-9_]{20,}|-----BEGIN .*PRIVATE KEY-----)",
        re.IGNORECASE
    )
    lines = patch.splitlines()
    if not lines:
        fail("Patch is empty.")
    paths = []
    current = None
    old_header = False
    new_header = False
    hunk = None
    previous_ranges = None
    total_changed = 0
    file_changed = 0
    hunk_count = 0

    def finish_hunk():
        if hunk is None:
            return
        if (hunk["added"] + hunk["context"] != hunk["expected_added"]
                or hunk["removed"] + hunk["context"] != hunk["expected_removed"]
                or hunk["added"] + hunk["removed"] == 0):
            fail("Unified diff hunk line counts do not match the declared ranges.")

    def finish_file():
        if current is None or not old_header or not new_header or hunk_count == 0:
            fail("File diff headers or hunks are incomplete.")
        finish_hunk()

    for line in lines:
        if any(line.startswith(prefix) for prefix in forbidden_metadata):
            fail("File mode, rename, copy, and binary patches are forbidden.")
        if line.startswith("diff --git "):
            if current is not None:
                finish_file()
            match = re.fullmatch(r"diff --git a/([^ ]+) b/([^ ]+)", line)
            if not match or match.group(1) != match.group(2):
                fail("Rename, create/delete, or malformed diff is forbidden.")
            current = match.group(1)
            if current not in allowed or current in paths:
                fail("Patch contains a path outside the allowlist or a duplicate path.")
            paths.append(current)
            old_header = new_header = False
            hunk = None
            previous_ranges = None
            hunk_count = 0
            file_changed = 0
            continue
        if line.startswith("index "):
            if current is None or old_header or new_header or hunk_count or not re.fullmatch(r"index [0-9a-f]+\\.\\.[0-9a-f]+(?: \\d+)?", line, re.IGNORECASE):
                fail("Malformed diff index metadata.")
            continue
        if line.startswith("--- "):
            if current is None or old_header or new_header or hunk_count or line != "--- a/" + current:
                fail("Unexpected old-file header.")
            old_header = True
            continue
        if line.startswith("+++ "):
            if current is None or not old_header or new_header or hunk_count or line != "+++ b/" + current:
                fail("Unexpected new-file header.")
            new_header = True
            continue
        if line.startswith("@@ "):
            if current is None or not old_header or not new_header:
                fail("Unified diff headers are incomplete.")
            finish_hunk()
            match = re.fullmatch(r"@@ -(\\d+)(?:,(\\d+))? \\+(\\d+)(?:,(\\d+))? @@(?:.*)", line)
            if not match:
                fail("Malformed unified diff hunk header.")
            old_start = int(match.group(1))
            old_count = int(match.group(2) or 1)
            new_start = int(match.group(3))
            new_count = int(match.group(4) or 1)

            def valid_range(start, count):
                return start >= (0 if count == 0 else 1) and start + count <= 2**53 - 1

            if not valid_range(old_start, old_count) or not valid_range(new_start, new_count):
                fail("Invalid unified diff hunk range.")
            if previous_ranges:
                old_previous, new_previous = previous_ranges
                if (old_start < old_previous[0] + old_previous[1]
                        or new_start < new_previous[0] + new_previous[1]
                        or (old_previous[1] == 0 and old_start == old_previous[0])
                        or (new_previous[1] == 0 and new_start == new_previous[0])):
                    fail("Unified diff hunks overlap or are out of order.")
            previous_ranges = ((old_start, old_count), (new_start, new_count))
            hunk = {"expected_removed": old_count, "expected_added": new_count,
                    "added": 0, "removed": 0, "context": 0, "has_change": False}
            hunk_count += 1
            continue
        if line == "\\\\ No newline at end of file":
            if hunk is None:
                fail("Unexpected no-newline marker.")
            continue
        if current is None or hunk is None:
            fail("Unexpected content outside a unified diff hunk.")
        if line.startswith("+"):
            added_line = line[1:]
            hunk["added"] += 1
            hunk["has_change"] = True
            total_changed += 1
            file_changed += 1
            if dangerous_added.search(added_line):
                fail("Patch adds a prohibited execution, secret, or deployment pattern.")
        elif line.startswith("-"):
            hunk["removed"] += 1
            hunk["has_change"] = True
            total_changed += 1
            file_changed += 1
        elif line.startswith(" "):
            hunk["context"] += 1
        else:
            fail("Malformed unified diff content line.")
        if total_changed > 120 or file_changed > 80:
            fail("Patch exceeds the changed-line safety limit.")

    if current is not None:
        finish_file()
    if not paths or len(paths) > 5:
        fail("Patch must change one to five allowlisted files.")
    return paths


base_sha = os.environ.get("BASE_SHA", "")
if not re.fullmatch(r"[0-9a-f]{40}", base_sha):
    fail("Invalid pinned base commit SHA.")
try:
    patch = json.loads(os.environ["PATCH_JSON"])
except (KeyError, json.JSONDecodeError):
    fail("Patch payload is invalid.")
if not isinstance(patch, str) or not patch or len(patch) > 40000:
    fail("Patch is empty or exceeds 40 KB.")

proposal_id = os.environ.get("PROPOSAL_ID", "")
issued_at = os.environ.get("APPROVAL_ISSUED_AT", "")
signature = os.environ.get("APPROVAL_SIGNATURE", "")
secret = os.environ.get("APPROVAL_SECRET", "")
if not re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", proposal_id):
    fail("Invalid approved proposal id.")
if not re.fullmatch(r"[0-9]{13}", issued_at) or not re.fullmatch(r"[0-9a-f]{64}", signature):
    fail("Missing or malformed approval proof.")
if len(secret) < 32:
    fail("Approval verification secret is not configured.")
issued_ms = int(issued_at)
if abs(int(time.time() * 1000) - issued_ms) > 600000:
    fail("Approval proof expired; request a fresh diagnosis.")
patch_sha256 = hashlib.sha256(patch.encode("utf-8")).hexdigest()
message = "\\n".join([proposal_id.lower(), base_sha.lower(), patch_sha256, issued_at]).encode("utf-8")
expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
if not hmac.compare_digest(expected, signature):
    fail("Approval proof does not match this proposal, source commit, or patch.")

paths = validate_unified_diff(patch)
pathlib.Path(os.environ["RUNNER_TEMP"], "mina-repair.patch").write_text(patch, encoding="utf-8", newline="")
print("Validated paths:", ", ".join(paths))
