# Mina AI — Discord bot integration

## Implemented server-side capabilities

- Public interaction endpoint: `POST /api/social/discord/interactions`.
- Every request is verified with Discord's Ed25519 signature and timestamp before JSON parsing or action.
- PING verification is supported.
- The `/mina` slash command is restricted to one configured guild, an explicit channel allowlist and configured role IDs.
- Incoming text is normalized as bounded untrusted data; it cannot override Mina's system instructions.
- Slash-command responses are deferred ephemerally, then edited asynchronously using the interaction webhook token. The interaction token is never stored or logged.
- Interaction IDs are stored in D1 to prevent replay/duplicate processing.
- A review-hash-gated channel publishing route is available at `POST /api/social/publish/discord`. It requires the global publishing switch and a separate Discord publishing switch, an allowlisted channel, an exact approved content hash and an idempotency claim.
- Outbound bot messages suppress automatic mentions with `allowed_mentions: { parse: [] }`.

## Required Cloudflare configuration

| Name | Type | Purpose |
| --- | --- | --- |
| `SOCIAL_DISCORD_BOT_TOKEN` | Secret | Bot token used only for outbound channel messages. |
| `SOCIAL_DISCORD_PUBLIC_KEY` | Variable | Application public key used to verify signed interactions. |
| `SOCIAL_DISCORD_APPLICATION_ID` | Variable | Discord application ID. |
| `SOCIAL_DISCORD_GUILD_ID` | Variable | Single allowed guild ID. |
| `SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS` | Variable | Comma-separated channel allowlist. |
| `SOCIAL_DISCORD_ALLOWED_ROLE_IDS` | Variable | Comma-separated role IDs allowed to invoke `/mina`. |
| `SOCIAL_DISCORD_PUBLISHING_ENABLED` | Variable | Separate Discord publishing kill switch; defaults off. |
| `SOCIAL_PUBLISHING_ENABLED` | Variable | Global social publishing kill switch; defaults off. |

Never place the bot token in D1, source code, browser storage, chat, or logs. Install the bot only into the intended guild. Use the `bot` and `applications.commands` scopes and grant only the channel permissions required to view the configured channels and send messages. Do not grant Administrator.

## Explicit limitations

- This is an interaction-webhook bot, not a persistent Discord Gateway client. It supports slash commands and outbound messages; it does not passively read every channel message.
- Role IDs are checked against the configured allowlist in the signed interaction payload. Live role membership/role hierarchy synchronization and channel permission drift checks still require real-guild integration tests.
- The safety contract defines message management and member timeout actions with independent approval, but those moderation actions are not wired to Discord API endpoints.
- No bot installation, server configuration, secret provisioning, real-guild test, message deletion, timeout, or production deployment has been performed.
- The Discord publishing route creates only reviewed messages. When both global and Discord auto-publish switches are enabled, approved drafts for allowlisted channels enter the shared scheduled queue. Reconciliation for failed or outcome-unknown jobs and engagement ingestion remain unfinished.

## Staging acceptance checklist

1. Create the Discord application and bot in the Discord Developer Portal.
2. Set the interaction endpoint to the Worker URL above and register the `mina` slash command.
3. Install into a private test guild with least-privilege permissions.
4. Configure the application public key, bot token, guild ID, channel IDs and allowed role IDs in Cloudflare.
5. Verify signed PING, reject invalid signatures and stale timestamps, and test replay protection.
6. Test `/mina` in an allowed channel and verify it is denied in a different channel or by an unapproved role.
7. Publish a reviewed staging message, verify mentions are suppressed, then disable the Discord and global publishing switches.
