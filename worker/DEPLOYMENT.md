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

Hugging Face chat uses the OpenAI-compatible Inference Providers endpoint. The default model is `deepseek-ai/DeepSeek-V4.1-Flash`; optionally set the non-secret Worker variables `HF_MODEL` and `HF_ADVANCED_MODEL` to model IDs available to the Hugging Face Inference Providers account. The model IDs are configuration, not credentials. The web settings page exposes only providers whose server-side secrets are configured.

- `OPENAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `HF_TOKEN` (Hugging Face fine-grained User Access Token with the `Make calls to Inference Providers` permission; stored only as a Cloudflare Worker Secret)
- `GITHUB_APP_CLIENT_SECRET` (GitHub App Client Secret; Cloudflare Worker Secret)
- `GITHUB_TOKEN_ENCRYPTION_KEY` (random secret of at least 32 characters; Cloudflare Worker Secret used to encrypt GitHub user and refresh tokens at rest)


## GitHub App connection

Mina uses a GitHub App user-authorization flow, not a personal access token. Create a GitHub App and configure:

- User authorization callback URL: `https://mina-ai-api.teknomail2025.workers.dev/api/github/callback` (must match `GITHUB_APP_CALLBACK_URL` exactly).
- Enable expiring user access tokens; Mina requests `offline_access` and uses PKCE S256 plus a one-time, ten-minute state.
- Repository permissions: **Contents: Read and write** and **Pull requests: Read and write**. Metadata read access is implicit. Do not grant administration, workflows, secrets, or organization permissions.
- Install the app only on the repositories Mina should access. For organization repositories, install it on the organization and complete any required organization approval.
- Set Worker variable `GITHUB_APP_CALLBACK_URL` to the exact callback above and `GITHUB_APP_SLUG` to the app's URL slug.
- Set `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, and `GITHUB_TOKEN_ENCRYPTION_KEY` as Worker variables/secrets as indicated above.

Non-secret Worker variables: `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CALLBACK_URL`, and `GITHUB_APP_SLUG`. The production callback URL is already set in `wrangler.production.toml`; keep the Preview callback empty.

Mina stores OAuth state and encrypted access/refresh tokens in D1. The encryption key never leaves the Worker. Access tokens are refreshed server-side before expiry. Disconnect attempts to revoke the GitHub App authorization grant before deleting the local encrypted tokens; if GitHub cannot confirm revocation, the UI tells the administrator to remove the app authorization from GitHub Settings → Applications. The web UI never receives either token. Repository file writes are allowed only on non-default branches; branch creation and draft pull-request creation are supported. Merging and production deployment are not exposed by this integration.

GitHub's current guidance prefers GitHub Apps over broad OAuth Apps because repository permissions are granular and user tokens expire. See the official [GitHub App user-token flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app), [permission guidance](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app), and [token refresh guidance](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens).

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
