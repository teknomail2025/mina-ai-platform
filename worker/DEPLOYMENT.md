# Mina AI deployment readiness

This runbook describes the existing Cloudflare Worker and GitHub Pages deployment. It does not authorize a production deployment. Do not run the production workflow until the project owner explicitly approves the release.

## GitHub Actions secrets

Production Worker and GitHub Pages workflows do not deploy automatically on pushes or merges. Each requires an explicit `workflow_dispatch` from the `main` branch. The Worker job is additionally gated by the GitHub `production` environment.

Create the GitHub `production` environment and configure required reviewers before storing the Cloudflare deployment secrets there. Keep the Cloudflare credentials environment-scoped where possible; do not place them in workflow files or ordinary variables.

Configure these deployment-environment secrets before the first approved release:

- `CLOUDFLARE_API_TOKEN`: Cloudflare API token with the minimum permissions required to deploy Workers and apply D1 migrations.
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account identifier for the target account.

The Worker must receive these secrets through Cloudflare Worker Secrets (never commit them or put them in Wrangler `[vars]`):

- `ADMIN_USERNAME`
- `ADMIN_PASSWORD` (use a unique, strong password; at least 12 characters)
- `SESSION_SECRET` (random secret, at least 32 characters)
- `GEMINI_API_KEY` (required for Gemini chat, image and Live voice features)

Optional provider integrations, only when intentionally enabled:

Android push notifications use Firebase Cloud Messaging HTTP v1. Enable the Firebase Cloud Messaging API in the Firebase project, create a service account with only the Firebase Cloud Messaging API Admin permission, and store its full JSON key as the Worker secret `FCM_SERVICE_ACCOUNT_JSON`. Device Firebase Installation IDs are encrypted at rest using `SESSION_SECRET`; they are never returned by the API. Push payloads contain only a generic “Mina replied” notice and no chat text. The mobile app requests notification permission only after the user taps the notification control. Android is the only push target in this release.

The Android app must be registered in Firebase with package ID `ai.mina.mina_companion`. Pass the Firebase public client settings at build time using `MINA_FIREBASE_API_KEY`, `MINA_FIREBASE_APP_ID`, `MINA_FIREBASE_MESSAGING_SENDER_ID`, and `MINA_FIREBASE_PROJECT_ID` Dart defines. These client settings are not service-account credentials. Do not put the service-account private key in the app or in any Dart define.

Hugging Face chat uses the OpenAI-compatible Inference Providers endpoint. The default model is `deepseek-ai/DeepSeek-V4.1-Flash`; optionally set the non-secret Worker variables `HF_MODEL` and `HF_ADVANCED_MODEL` to model IDs available to the Hugging Face Inference Providers account. The model IDs are configuration, not credentials. The web settings page exposes only providers whose server-side secrets are configured.

- `OPENAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `HF_TOKEN` (Hugging Face fine-grained User Access Token with the `Make calls to Inference Providers` permission; stored only as a Cloudflare Worker Secret)
- `FCM_SERVICE_ACCOUNT_JSON` (Firebase service-account JSON for FCM HTTP v1; stored only as a Cloudflare Worker Secret, never committed or sent to the mobile app)
- `GITHUB_CLIENT_ID` (GitHub App client ID; Worker secret/variable)
- `GITHUB_CLIENT_SECRET` (GitHub App client secret; Cloudflare Worker Secret only)
- `GITHUB_REDIRECT_URI` (exact HTTPS callback URL: `https://mina-ai-api.teknomail2025.workers.dev/api/github/oauth/callback`)
- `GITHUB_FRONTEND_URL` (optional approved frontend URL; its origin must be in `ALLOWED_ORIGINS`)
- `GITHUB_TOKEN` (legacy automation token only; not used for user OAuth connections)

## GitHub App connection

Create a GitHub App (not a classic OAuth App) and register the exact callback URL above. Grant only the repository permissions needed by Mina: **Metadata: read**, **Contents: read and write**, and **Pull requests: read and write**. Select the repositories that Mina may access when installing the App. Enable user authorization (OAuth) and use the App's Client ID and Client Secret.

The Worker implements the GitHub App web authorization flow with one-time state, PKCE S256, short-lived user access tokens, refresh-token rotation, and AES-GCM encryption at rest using a key derived from `SESSION_SECRET`. GitHub access and refresh tokens are never sent to the browser. Tokens are stored in D1 and require reconnecting if `SESSION_SECRET` is rotated. The OAuth callback consumes state once and rejects expired or replayed callbacks.

Mina's GitHub workspace can list repositories accessible to the user token, read UTF-8 text files, create isolated `mina/...` branches, and create or update files only on those branches through explicit commits. The Worker rejects writes to the repository default branch and verifies that the selected Mina branch exists. File updates require the current file SHA; new files require explicit create intent. The UI asks for confirmation before a commit. Mina can open draft pull requests from a `mina/...` branch to the repository default branch; PRs are never merged automatically. No branch merge, pull request merge, workflow dispatch, or production deployment is performed by this integration.

## Self-healing safeguards

Self-healing patch generation and isolated runner dispatch must remain disabled until the dedicated sandbox repository and its runner workflow have been independently created, secured, and tested. The `.github/workflows/mina-self-healing-runner.yml` file in this repository is a guarded reference template: its jobs refuse to run unless the workflow is installed in the exact `teknomail2025/mina-ai-platform-sandbox` repository.

The code recognizes these optional Worker secrets/settings:

- `GITHUB_ACTIONS_TOKEN`
- `SELF_HEALING_APPROVAL_SECRET` (at least 32 characters)
- `SELF_HEALING_SANDBOX_REPOSITORY` (must exactly match `teknomail2025/mina-ai-platform-sandbox`)
- `SELF_HEALING_RUNNER_ENABLED` (keep unset or `false` until explicit security review and owner approval)

Do not enable the runner as part of initial deployment. Patch execution is separately hard-disabled.

## Cloudflare resources

Production configuration: `worker/wrangler.production.toml`

- D1 binding: `MINA_DB`, database `mina-ai-db`
- R2 binding: `MINA_FILES`, bucket `mina-temporary-files`
- Scheduled cleanup: every 15 minutes
- Gemini Live model: `gemini-3.8-live`

Preview configuration uses separate resources:

- D1 database: `mina-ai-db-preview`
- R2 bucket: `mina-temporary-files-preview`

Never point Preview bindings at production D1 or R2 resources. Keep the root Wrangler config, Preview config and production config aligned for model settings.

## Release sequence

The manually dispatched Worker deployment workflow runs only from `main`, validates JavaScript, runs Worker tests and Wrangler dry-runs, applies pending production D1 migrations, and then deploys the Worker. The `production` environment should require owner/reviewer approval. The migration step must complete before the new Worker code is deployed. Concurrent releases are queued rather than cancelling an in-progress migration/deployment.

The manually dispatched Pages workflow also runs only from `main`; it validates frontend and Worker code, runs a local Worker/browser smoke test, then publishes the site. GitHub Pages must be configured to publish using GitHub Actions. Merging a PR alone must not publish either production component.

The frontend origin currently allowed by Wrangler is `https://teknomail2025.github.io`. Update `ALLOWED_ORIGINS` in all three Wrangler configurations together if the frontend origin changes.

## Pre-release checklist

- [ ] Owner has explicitly approved the release and target environment.
- [ ] Cloudflare GitHub Actions secrets are configured.
- [ ] Worker secrets are configured in Cloudflare; no secret values are committed.
- [ ] Production D1 and R2 resources exist and match the production Wrangler bindings.
- [ ] Pending D1 migrations have been reviewed.
- [ ] Preview D1/R2 remain isolated from production.
- [ ] Gemini model names and provider access have been confirmed against the live Google project.
- [ ] Self-healing runner remains disabled.
- [ ] Worker and Pages CI, including Preview smoke tests, pass on the exact release commit.
- [ ] Post-deployment health, authentication, memory, file storage and Live voice checks are planned.

A CI dry-run or Preview smoke test does not prove that production secrets, provider access, browser microphone permissions, or real user sessions work.
