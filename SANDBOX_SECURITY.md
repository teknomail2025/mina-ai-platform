# Mina AI — Sandbox security boundary

## Purpose
This private repository is used only for isolated self-healing patch validation. It must not host the production Worker, production data, or production secrets.

## Repository boundary
- Canonical repository: `teknomail2025/mina-ai-platform`.
- Isolated runner repository: `teknomail2025/mina-ai-platform-sandbox`.
- The Worker may dispatch only to this exact repository after verifying its configured repository value, default-branch commit, and active `mina-self-healing-runner.yml`.
- Both workflow jobs check `github.repository` and refuse to run outside this exact sandbox.
- The sandbox source should be refreshed from the exact canonical `main` commit before accepting a repair test. Do not test against an unreviewed or stale source snapshot.

## Workflow permissions
- Validation job: `contents: read` only.
- Review-PR job: `contents: write` and `pull-requests: write` only in this sandbox.
- Actions are pinned to immutable commit SHAs.
- The runner verifies a short-lived HMAC approval bound to proposal ID, base SHA, exact patch SHA-256, and issue time.
- The runner checks out the pinned source SHA, applies the patch in a disposable job, runs tests and a Wrangler dry-run, then creates a review-only PR in this sandbox.
- No job merges, deploys, publishes a release, or writes to the canonical repository.

## Required secret
Configure `MINA_SELF_HEALING_APPROVAL_SECRET` as a repository Actions secret only after the matching value is securely provisioned in the Worker secret store. Use a randomly generated value of at least 32 characters. Never put the value in source, logs, issues, pull requests, chat, or artifacts. Do not reuse a production credential.

## Required administration
- Keep this repository private.
- Protect `main`; require review for changes to workflow files and runner policy. **Not configured:** GitHub's API returned HTTP 403 for repository rulesets with the message that private-repository rulesets require GitHub Pro or a public repository. The repository must remain private, so branch protection cannot currently be enabled on this plan. An earlier settings attempt also required additional sudo-mode email verification and did not save a rule. Keep runner dispatch disabled until an enforceable protection mechanism is available.
- Restrict Actions to trusted workflows and least-privilege tokens.
- Do not grant the runner access to production Cloudflare, D1, R2, or provider secrets.
- Do not enable runner dispatch until the Worker-side sandbox repository, token permissions, and matching HMAC secret are all verified. The Worker will also require the separate `SELF_HEALING_SANDBOX_READY=true` readiness flag (PR #267) in addition to the exact repository and runner-enabled flags. Keep it unset until branch protection and secrets are complete.
- A successful sandbox PR is evidence only; a separate human-reviewed PR is required for the canonical repository.

## Current state
The repository was imported from canonical `main` at commit `21e58885c42704b18077d5b4f21f4e4c0a594600`. It is private and the workflow is active but both jobs are repository-gated. Branch protection is not enabled: GitHub's rulesets API returned HTTP 403 because private-repository rulesets require GitHub Pro or a public repository; an earlier settings attempt also stopped at additional sudo verification. No Actions secret has been added and no runner has been dispatched.
