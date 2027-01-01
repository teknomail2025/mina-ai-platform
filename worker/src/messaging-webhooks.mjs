const WHATSAPP_PATH = "/api/messaging/whatsapp/webhook";
const TELEGRAM_PATH = "/api/messaging/telegram/webhook";
const MAX_WEBHOOK_BYTES = 1_000_000;
const MAX_TEXT_LENGTH = 8_000;
const MAX_MESSAGES_PER_MINUTE = 5;

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}
function equalSecret(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || !left || !right || left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}
function validIdentifier(value, max = 256) {
  return typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}
function safeText(value, max) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
}
export async function verifyWhatsAppSignature(rawBody, signatureHeader, appSecret, cryptoApi = globalThis.crypto) {
  if (typeof rawBody !== "string" || typeof signatureHeader !== "string" || !/^sha256=[a-f0-9]{64}$/i.test(signatureHeader)
    || typeof appSecret !== "string" || appSecret.length < 16 || !cryptoApi?.subtle) return false;
  try {
    const key = await cryptoApi.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = new Uint8Array(await cryptoApi.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
    const expected = "sha256=" + Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    return equalSecret(expected, signatureHeader.toLowerCase());
  } catch { return false; }
}
async function claimEvent(db, provider, eventId, now) {
  const row = await db.prepare(
    "INSERT INTO mina_messaging_inbound_events (provider, event_id, created_at, status, lease_until) VALUES (?, ?, ?, 'processing', ?) " +
    "ON CONFLICT(provider, event_id) DO UPDATE SET created_at = excluded.created_at, status = 'processing', lease_until = excluded.lease_until " +
    "WHERE mina_messaging_inbound_events.status <> 'completed' AND mina_messaging_inbound_events.lease_until < excluded.created_at RETURNING event_id"
  ).bind(provider, eventId, now, now + 60_000).first();
  return !!row?.event_id;
}
async function completeEvent(db, provider, eventId, now) {
  await db.prepare(
    "UPDATE mina_messaging_inbound_events SET status = 'completed', completed_at = ?, lease_until = 0 WHERE provider = ? AND event_id = ?"
  ).bind(now, provider, eventId).run();
}
async function releaseEvent(db, provider, eventId) {
  await db.prepare(
    "UPDATE mina_messaging_inbound_events SET lease_until = 0 WHERE provider = ? AND event_id = ? AND status = 'processing'"
  ).bind(provider, eventId).run();
}
export async function cleanupMessagingWebhookState(db, now = Date.now()) {
  if (!db) return;
  await db.batch([
    db.prepare("DELETE FROM mina_messaging_inbound_events WHERE created_at < ?").bind(now - 30 * 24 * 60 * 60 * 1000),
    db.prepare("DELETE FROM mina_messaging_rate_limits WHERE updated_at < ?").bind(now - 24 * 60 * 60 * 1000)
  ]);
}
async function reserveRateLimit(db, provider, senderId, now) {
  const windowStart = Math.floor(now / 60_000) * 60_000;
  const row = await db.prepare(
    "INSERT INTO mina_messaging_rate_limits (provider, sender_id, window_start, message_count, updated_at) VALUES (?, ?, ?, 1, ?) " +
    "ON CONFLICT(provider, sender_id, window_start) DO UPDATE SET message_count = message_count + 1, updated_at = excluded.updated_at RETURNING message_count"
  ).bind(provider, senderId, windowStart, now).first();
  return Number(row?.message_count || 0) <= MAX_MESSAGES_PER_MINUTE;
}
export async function sendWhatsAppText({ env, to, text, fetchImpl = globalThis.fetch } = {}) {
  const version = env?.WHATSAPP_GRAPH_API_VERSION || "v27.0";
  if (!/^v\d+\.\d+$/.test(version) || !validIdentifier(env?.WHATSAPP_PHONE_NUMBER_ID)
    || typeof env?.WHATSAPP_ACCESS_TOKEN !== "string" || env.WHATSAPP_ACCESS_TOKEN.length < 20
    || !validIdentifier(to) || typeof text !== "string" || !text.trim()) throw new Error("whatsapp_send_not_configured");
  const response = await fetchImpl(
    "https://graph.facebook.com/" + version + "/" + encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID) + "/messages",
    { method: "POST", headers: { Authorization: "Bearer " + env.WHATSAPP_ACCESS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to,
        type: "text", text: { preview_url: false, body: text.slice(0, 4096) } }) }
  );
  if (!response.ok) throw new Error("whatsapp_send_failed");
  return true;
}
export async function sendTelegramText({ env, chatId, text, replyToMessageId, fetchImpl = globalThis.fetch } = {}) {
  if (typeof env?.TELEGRAM_BOT_TOKEN !== "string" || env.TELEGRAM_BOT_TOKEN.length < 20
    || !validIdentifier(String(chatId ?? "")) || typeof text !== "string" || !text.trim()) throw new Error("telegram_send_not_configured");
  const payload = { chat_id: chatId, text: text.slice(0, 4096), disable_web_page_preview: true };
  if (Number.isSafeInteger(replyToMessageId) && replyToMessageId > 0) {
    payload.reply_parameters = { message_id: replyToMessageId, allow_sending_without_reply: true };
  }
  const response = await fetchImpl("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
  });
  if (!response.ok) throw new Error("telegram_send_failed");
  const result = await response.json().catch(() => null);
  if (result?.ok !== true) throw new Error("telegram_send_failed");
  return true;
}
async function answerSafely(answer, message, provider) {
  const result = await answer({ message, provider, untrusted: true });
  const text = safeText(result, MAX_TEXT_LENGTH);
  if (!text) throw new Error("messaging_ai_response_empty");
  return text;
}
async function processWhatsAppPayload({ payload, env, answer, fetchImpl, now }) {
  if (!env.MINA_DB) throw new Error("messaging_database_unavailable");
  const messages = [];
  for (const entry of Array.isArray(payload.entry) ? payload.entry.slice(0, 10) : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes.slice(0, 10) : []) {
      const value = change?.value;
      const expectedPhoneId = String(env.WHATSAPP_PHONE_NUMBER_ID || "");
      if (expectedPhoneId && value?.metadata?.phone_number_id !== expectedPhoneId) continue;
      for (const message of Array.isArray(value?.messages) ? value.messages.slice(0, 10) : []) {
        if (message?.type !== "text" || !validIdentifier(message?.id) || !validIdentifier(message?.from)) continue;
        const text = safeText(message.text?.body, 8_000);
        if (text) messages.push({ id: message.id, from: message.from, text });
      }
    }
  }
  for (const message of messages) {
    if (!await claimEvent(env.MINA_DB, "whatsapp", message.id, now)) continue;
    if (!await reserveRateLimit(env.MINA_DB, "whatsapp", message.from, now)) {
      await completeEvent(env.MINA_DB, "whatsapp", message.id, now);
      continue;
    }
    try {
      const reply = await answerSafely(answer, message.text, "whatsapp");
      await sendWhatsAppText({ env, to: message.from, text: reply, fetchImpl });
      await completeEvent(env.MINA_DB, "whatsapp", message.id, now);
    } catch (error) {
      await releaseEvent(env.MINA_DB, "whatsapp", message.id);
      throw error;
    }
  }
}
async function processTelegramPayload({ payload, env, answer, fetchImpl, now }) {
  if (!env.MINA_DB) throw new Error("messaging_database_unavailable");
  const message = payload?.message;
  if (!validIdentifier(message?.message_id === undefined ? "" : String(message.message_id))
    || !validIdentifier(message?.chat?.id === undefined ? "" : String(message.chat.id))
    || !validIdentifier(message?.from?.id === undefined ? "" : String(message.from.id))
    || message?.chat?.type !== "private" || message?.from?.is_bot === true) return;
  const text = safeText(message.text, 8_000);
  if (!text) return;
  const eventId = String(payload.update_id);
  if (!validIdentifier(eventId) || !await claimEvent(env.MINA_DB, "telegram", eventId, now)) return;
  const senderId = String(message.from.id);
  if (!await reserveRateLimit(env.MINA_DB, "telegram", senderId, now)) {
    await completeEvent(env.MINA_DB, "telegram", eventId, now);
    return;
  }
  try {
    const reply = await answerSafely(answer, text, "telegram");
    await sendTelegramText({ env, chatId: message.chat.id, text: reply, replyToMessageId: message.message_id, fetchImpl });
    await completeEvent(env.MINA_DB, "telegram", eventId, now);
  } catch (error) {
    await releaseEvent(env.MINA_DB, "telegram", eventId);
    throw error;
  }
}
/** Public provider webhook entrypoint. Only signed/secret-authenticated events reach the AI callback. */
export async function handleMessagingWebhookRequest({
  request, url, env, executionCtx, answer, fetchImpl = globalThis.fetch,
  cryptoApi = globalThis.crypto, now = Date.now()
} = {}) {
  if (url?.pathname === WHATSAPP_PATH && request?.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") || "";
    const challenge = url.searchParams.get("hub.challenge") || "";
    if (mode !== "subscribe" || !equalSecret(token, env?.WHATSAPP_VERIFY_TOKEN)
      || !validIdentifier(challenge, 512)) return new Response("Forbidden", { status: 403 });
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  }
  const isWhatsApp = url?.pathname === WHATSAPP_PATH && request?.method === "POST";
  const isTelegram = url?.pathname === TELEGRAM_PATH && request?.method === "POST";
  if (!isWhatsApp && !isTelegram) return null;
  if (request.headers.get("Content-Length") && Number(request.headers.get("Content-Length")) > MAX_WEBHOOK_BYTES) {
    return json({ error: "webhook_payload_too_large" }, 413);
  }
  let rawBody;
  try { rawBody = await request.text(); } catch { return json({ error: "webhook_payload_invalid" }, 400); }
  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BYTES) return json({ error: "webhook_payload_too_large" }, 413);
  if (isWhatsApp) {
    const valid = await verifyWhatsAppSignature(rawBody, request.headers.get("X-Hub-Signature-256"), env?.WHATSAPP_APP_SECRET, cryptoApi);
    if (!valid) return json({ error: "webhook_signature_invalid" }, 401);
  } else {
    const secret = env?.TELEGRAM_WEBHOOK_SECRET;
    if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)
      || !equalSecret(request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "", secret)) {
      return json({ error: "webhook_secret_invalid" }, 401);
    }
  }
  let payload;
  try { payload = JSON.parse(rawBody); } catch { return json({ error: "webhook_payload_invalid" }, 400); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return json({ error: "webhook_payload_invalid" }, 400);
  if (typeof answer !== "function") return json({ error: "messaging_ai_unavailable" }, 503);
  try {
    if (isWhatsApp) await processWhatsAppPayload({ payload, env, answer, fetchImpl, now });
    else await processTelegramPayload({ payload, env, answer, fetchImpl, now });
  } catch { return json({ error: "webhook_processing_failed" }, 503); }
  return json({ accepted: true }, 200);
}
