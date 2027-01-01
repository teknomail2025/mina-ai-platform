# WhatsApp and Telegram messaging channels

These endpoints add inbound, user-initiated conversational messaging. They are separate from the social publishing queue: they do not broadcast, scrape contacts, or send unsolicited campaigns.

## WhatsApp Business Platform

Configure Worker secrets/vars (never commit credentials):
- `WHATSAPP_APP_SECRET` — Meta app secret, used only to verify `X-Hub-Signature-256`.
- `WHATSAPP_VERIFY_TOKEN` — random webhook verification token.
- `WHATSAPP_ACCESS_TOKEN` — WhatsApp Cloud API access token (secret).
- `WHATSAPP_PHONE_NUMBER_ID` — phone number ID from the WhatsApp Business account.
- Optional `WHATSAPP_GRAPH_API_VERSION` — pinned Graph API version; defaults to `v27.0`.

Set the Meta webhook callback URL to `https://<worker-host>/api/messaging/whatsapp/webhook` and subscribe to the `messages` field. Meta's GET verification challenge and POST HMAC signature are validated. Only inbound text messages are currently answered. Replies use the Cloud API's standard text message endpoint and therefore rely on Meta's customer-service window; approved templates for business-initiated/out-of-window messages are not implemented.

## Telegram Bot API

Configure:
- `TELEGRAM_BOT_TOKEN` — BotFather token (secret).
- `TELEGRAM_WEBHOOK_SECRET` — random secret token used by Telegram's webhook header.

Register the webhook with Telegram's `setWebhook` method, using callback URL `https://<worker-host>/api/messaging/telegram/webhook` and the exact `secret_token` configured above. The handler verifies `X-Telegram-Bot-Api-Secret-Token`. The initial release answers private-chat text messages only; group chats, commands, media, voice notes and proactive broadcasts are intentionally not enabled.

## Shared safeguards and current limits

- Provider credentials are read only from Worker secrets; never from request bodies or browser storage.
- Webhook authenticity is checked before parsing messages for AI processing.
- D1 stores provider event IDs for deduplication and applies a per-sender limit of five messages per minute.
- The AI receives inbound text explicitly marked as untrusted input.
- Non-text events are ignored. No contact import, group moderation, bulk send, campaign scheduling, or proactive messaging is implemented.
- Webhook requests are processed before acknowledgement so provider retries can recover transient failures. A failed processing attempt releases its idempotency lease; successful replies are recorded as completed. Configure monitoring and test delivery with dedicated provider test accounts before enabling production webhooks.
- WhatsApp and Telegram are conversational channels, not social publishing destinations in the shared campaign queue.
