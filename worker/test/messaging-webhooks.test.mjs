import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handleMessagingWebhookRequest, sendTelegramText, sendWhatsAppText, verifyWhatsAppSignature } from "../src/messaging-webhooks.mjs";

const secret = "whatsapp-app-secret-for-tests";
async function signature(body) {
  const key = await webcrypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await webcrypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  return "sha256=" + Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
}
function fakeDb() {
  const events = new Set();
  const rates = new Map();
  return {
    events, rates,
    prepare(sql) {
      return { bind(...args) {
        return {
          run: async () => {
            if (sql.includes("UPDATE mina_messaging_inbound_events SET status = 'completed'")) return { meta: { changes: 1 } };
            throw new Error("unexpected_run");
          },
          first: async () => {
            if (sql.includes("INSERT INTO mina_messaging_inbound_events")) {
              const key = args[0] + ":" + args[1];
              if (events.has(key)) return null;
              events.add(key); return { event_id: args[1] };
            }
            const key = args[0] + ":" + args[1] + ":" + args[2];
            const count = (rates.get(key) || 0) + 1;
            rates.set(key, count);
            return { message_count: count };
          }
        };
      } };
    }
  };
}
function env(db) {
  return {
    MINA_DB: db, WHATSAPP_APP_SECRET: secret, WHATSAPP_VERIFY_TOKEN: "verify-token",
    WHATSAPP_PHONE_NUMBER_ID: "1234567890", WHATSAPP_ACCESS_TOKEN: "x".repeat(30),
    TELEGRAM_WEBHOOK_SECRET: "telegram-secret-123",
    TELEGRAM_BOT_TOKEN: "t".repeat(40)
  };
}
test("verifies WhatsApp HMAC signatures and rejects tampering", async () => {
  const body = '{"object":"whatsapp_business_account"}';
  const valid = await signature(body);
  assert.equal(await verifyWhatsAppSignature(body, valid, secret, webcrypto), true);
  assert.equal(await verifyWhatsAppSignature(body + " ", valid, secret, webcrypto), false);
  assert.equal(await verifyWhatsAppSignature(body, "sha256=" + "0".repeat(64), secret, webcrypto), false);
});
test("answers WhatsApp only after signature verification and deduplicates provider message IDs", async () => {
  const db = fakeDb(), config = env(db), body = JSON.stringify({
    entry: [{ changes: [{ value: { metadata: { phone_number_id: "1234567890" },
      messages: [{ id: "wamid.abc123", from: "905551112233", type: "text", text: { body: "Merhaba Mina" } }] } }] }]
  });
  const sig = await signature(body);
  let aiCalls = 0, sent = 0;
  const fetchImpl = async (url, init) => {
    sent++; assert.match(String(url), /graph\.facebook\.com/);
    assert.equal(init.headers.Authorization, "Bearer " + config.WHATSAPP_ACCESS_TOKEN);
    return new Response('{"messages":[{"id":"outbound"}]}', { status: 200 });
  };
  const request = () => new Request("https://mina.example" + "/api/messaging/whatsapp/webhook", {
    method: "POST", headers: { "X-Hub-Signature-256": sig }, body
  });
  const args = { url: new URL("https://mina.example/api/messaging/whatsapp/webhook"), env: config,
    answer: async ({ message, untrusted }) => { aiCalls++; assert.equal(message, "Merhaba Mina"); assert.equal(untrusted, true); return "Merhaba!"; },
    fetchImpl, cryptoApi: webcrypto, now: 1_800_000_000_000 };
  const first = await handleMessagingWebhookRequest({ ...args, request: request() });
  const second = await handleMessagingWebhookRequest({ ...args, request: request() });
  assert.equal(first.status, 200); assert.equal(second.status, 200);
  assert.equal(aiCalls, 1); assert.equal(sent, 1);
  const bad = await handleMessagingWebhookRequest({ ...args, request: new Request("https://mina.example/api/messaging/whatsapp/webhook", {
    method: "POST", headers: { "X-Hub-Signature-256": "sha256=" + "0".repeat(64) }, body
  }) });
  assert.equal(bad.status, 401);
});
test("verifies WhatsApp webhook subscription challenge", async () => {
  const config = env(fakeDb());
  const url = new URL("https://mina.example/api/messaging/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify-token&hub.challenge=challenge123");
  const response = await handleMessagingWebhookRequest({ request: new Request(url), url, env: config });
  assert.equal(response.status, 200); assert.equal(await response.text(), "challenge123");
});
test("accepts Telegram private messages only with the configured webhook secret", async () => {
  const db = fakeDb(), config = env(db);
  const body = JSON.stringify({ update_id: 77, message: { message_id: 8, chat: { id: 9001, type: "private" },
    from: { id: 9001, is_bot: false }, text: "Selam Mina" } });
  let sent = 0, aiCalls = 0;
  const request = () => new Request("https://mina.example/api/messaging/telegram/webhook", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": config.TELEGRAM_WEBHOOK_SECRET }, body
  });
  const args = { url: new URL("https://mina.example/api/messaging/telegram/webhook"), env: config,
    answer: async ({ message }) => { aiCalls++; assert.equal(message, "Selam Mina"); return "Merhaba!"; },
    fetchImpl: async (url, init) => { sent++; assert.match(String(url), /api\.telegram\.org/);
      assert.equal(JSON.parse(init.body).chat_id, 9001); return new Response('{"ok":true}', { status: 200 }); },
    now: 1_800_000_000_000 };
  const response = await handleMessagingWebhookRequest({ ...args, request: request() });
  assert.equal(response.status, 200); assert.equal(aiCalls, 1); assert.equal(sent, 1);
  const bad = await handleMessagingWebhookRequest({ ...args, request: new Request("https://mina.example/api/messaging/telegram/webhook", {
    method: "POST", body, headers: { "X-Telegram-Bot-Api-Secret-Token": "wrong" } }) });
  assert.equal(bad.status, 401);
});
test("does not answer Telegram group messages and requires explicit API credentials for outbound sends", async () => {
  const config = env(fakeDb());
  const body = JSON.stringify({ update_id: 78, message: { message_id: 9, chat: { id: -100, type: "supergroup" },
    from: { id: 9001, is_bot: false }, text: "Merhaba" } });
  let calls = 0;
  const response = await handleMessagingWebhookRequest({ request: new Request("https://mina.example/api/messaging/telegram/webhook", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": config.TELEGRAM_WEBHOOK_SECRET }, body }),
    url: new URL("https://mina.example/api/messaging/telegram/webhook"), env: config, answer: async () => { calls++; return "x"; } });
  assert.equal(response.status, 200); assert.equal(calls, 0);
  await assert.rejects(sendTelegramText({ env: {}, chatId: 1, text: "x" }), /telegram_send_not_configured/);
  await assert.rejects(sendWhatsAppText({ env: {}, to: "905551112233", text: "x" }), /whatsapp_send_not_configured/);
});
