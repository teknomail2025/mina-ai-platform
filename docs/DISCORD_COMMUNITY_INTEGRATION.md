# Mina AI — Discord community integration foundation

This change defines a testable, network-free safety contract for a future Discord bot adapter.

## Scope
- Restrict the bot to one configured guild and an explicit channel allowlist.
- Reject the Administrator permission and unsupported privileged intents.
- Require role allowlists for each supported action.
- Require exact, unused independent approval for message management and member timeout actions.
- Normalize incoming message text as bounded untrusted data.

## Required production adapter work
- Verify Discord interaction request signatures using the official Ed25519 verification procedure before parsing or acting on requests.
- Store bot credentials only in the platform secret store; never in D1 metadata, source, logs, or chat.
- Implement OAuth/install and token lifecycle handling, gateway reconnect/backoff, rate limits, idempotency, and append-only audit records.
- Bind permission checks to live guild membership and role state; do not trust role IDs supplied by clients.
- Add real Discord test-guild integration tests before enabling moderation or message-management actions.

No Discord API calls, bot installation, secret provisioning, moderation, message deletion, timeout, or production deployment is performed by this foundation.
