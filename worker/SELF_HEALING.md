# Mina Self-Healing

Mina's self-healing pipeline is administrator-controlled. It can record incidents, prepare diagnoses, generate a constrained patch after explicit approval, and test that patch in an isolated GitHub Actions runner. It does not apply code changes to the running Worker, merge pull requests, or deploy.

## Administrator API

Every endpoint below requires the existing signed administrator session in the `Authorization: Bearer <session>` header.

- `GET /api/admin/self-healing/status`: reports available self-healing capabilities.
- `POST /api/admin/self-healing/report`: records a bounded incident. Accepted sources are `worker`, `browser`, `test`, and `manual`.
- `GET /api/admin/self-healing/incidents`: lists recent incidents.
- `POST /api/admin/self-healing/diagnose`: accepts an `incidentId` and requests a structured diagnosis.
- `GET /api/admin/self-healing/proposals`: lists diagnosis proposals and their review/runner status.
- `POST /api/admin/self-healing/proposals/<uuid>/review`: accepts an explicit `approve` or `reject` decision.
- `POST /api/admin/self-healing/proposals/<uuid>/generate-patch`: requests a constrained patch for an approved, non-critical proposal.

## Data and privacy boundaries

- Diagnostic text and stack traces are length-limited and common credentials, bearer tokens, JWTs, GitHub tokens, and private-key blocks are redacted.
- Browser incident reports contain error metadata only. Chat messages, conversation history, microphone audio, and transcripts are not attached.
- Source files are redacted before being sent for patch generation. If redaction changes the source in a way that appears in a proposed diff, that patch is rejected.
- AI-generated diagnoses and patches are untrusted data. File paths must match the fixed application-source allowlist exactly.
- Incident and proposal retention is bounded to control D1 storage use.

## Isolated patch validation

1. An administrator explicitly approves a diagnosis proposal for manual testing. Critical-risk proposals cannot generate patches.
2. Mina reads the current `main` commit SHA and only the allowlisted source files at that immutable commit.
3. The proposed unified diff is checked for exact paths, duplicate files, hunk counts and ordering, metadata/rename/binary operations, changed-line limits, and dangerous added content.
4. The Worker signs the proposal ID, immutable base SHA, exact patch digest, and issue time with an HMAC approval proof.
5. GitHub Actions independently validates the signature, expiry, source commit, and patch structure before applying the patch in a disposable runner.
6. The validation job has read-only repository permissions and no application/runtime credentials or repository write permission. It receives only `MINA_SELF_HEALING_APPROVAL_SECRET` to verify the short-lived HMAC proof; the Worker GitHub token is not passed to this job. It runs regression tests, syntax checks, and Wrangler dry-run validation.
7. Only after all checks pass can a separate write-enabled job create a review-only pull request. That job does not execute the generated source code.

The validator rejects malformed or out-of-scope patches before writing the patch artifact. Its Python unit tests run both in the isolated repair workflow and in Worker PR validation.

## Activation and operational controls

- The workflow file is present in the repository, but the Worker-side runner flag must remain disabled until repository permissions, workflow protections, and secrets have been reviewed.
- Patch generation requires an administrator-approved proposal, `GITHUB_ACTIONS_TOKEN`, `SELF_HEALING_APPROVAL_SECRET` (at least 32 characters), and `SELF_HEALING_RUNNER_ENABLED=true`.
- GitHub Actions must have the matching `MINA_SELF_HEALING_APPROVAL_SECRET` repository secret.
- The GitHub token is used only by the Worker to send the `mina-self-healing-repair` repository event. The workflow listens to `repository_dispatch`, which runs the default-branch workflow definition; it does not accept `workflow_dispatch` from arbitrary refs. The token needs `Contents: write` to send the event and `Actions: read` to inspect run status. It is not passed to the read-only validation job.
- Dispatch failures with an uncertain result remain locked against automatic retry to prevent duplicate runner executions.
- A successful runner creates only a review PR. A human must review and separately approve any merge or production release.
- Automatic patch application, automatic merge, and automatic deployment are disabled.

## Production and development isolation

Preview and production use separate Wrangler configurations and separate D1/R2 resources. Production deployment remains a manual, separately reviewed operation. CI Preview deployments are not production deployments. No self-healing test workflow is permitted to publish a Worker to production.
