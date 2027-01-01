import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handleDiscordInteractionRequest, sendDiscordChannelMessage } from "../src/discord-interactions.mjs";

const guildId = "12345678901234567";
const channelId = "22345678901234567";
const roleId = "32345678901234567";
const userId = "42345678901234567";
const applicationId = "52345678901234567";
const now = 1_800_000_000_000;

async function signer() {
  const pair = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey));
  const publicKey = Array.from(raw, b => b.toString(16).padStart(2, "0")).join("");
  return {
    publicKey,
    async sign(timestamp, body) {
      const bytes = new Uint8Array(await webcrypto.subtle.sign(
        { name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(timestamp + body)
      ));
      return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    }
  };
}
function memoryDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return { bind(...args) { return {
        run: async () => {
          if (sql.startsWith("INSERT INTO mina_discord_interactions")) {
            if (rows.has(args[0])) throw new Error("duplicate_interaction");
            rows.set(args[0], { interaction_id: args[0], guild_id: args[1], channel_id: args[2],
              user_id: args[3], status: "deferred", created_at: args[4], updated_at: args[5] });
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE mina_discord_interactions")) {
            const row = rows.get(args[1]);
            if (row) {
              row.status = sql.includes("status = 'completed'") ? "completed" : "failed";
              row.updated_at = args[0];
            }
            return { meta: { changes: row ? 1 : 0 } };
          }
          throw new Error("unexpected_sql");
        }
      }; } };
    }
  };
}
const envFor = (publicKey, db) => ({
  MINA_DB: db, SOCIAL_DISCORD_PUBLIC_KEY: publicKey,
  SOCIAL_DISCORD_APPLICATION_ID: applicationId, SOCIAL_DISCORD_GUILD_ID: guildId,
  SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS: channelId,
  SOCIAL_DISCORD_ALLOWED_ROLE_IDS: roleId,
  SOCIAL_DISCORD_BOT_TOKEN: "discord-bot-token-secret"
});
async function signedRequest(sign, path, body, timestamp = String(Math.floor(now / 1000))) {
  const raw = JSON.stringify(body);
  const signature = await sign(timestamp, raw);
  return new Request("https://mina.example" + path, {
    method: "POST", headers: { "Content-Type": "application/json",
      "X-Signature-Ed25519": signature, "X-Signature-Timestamp": timestamp }, body: raw
  });
}

test("accepts Discord PING only after Ed25519 signature verification", async () => {
  const key = await signer();
  const request = await signedRequest(key.sign, "/api/social/discord/interactions", {
    application_id: applicationId, type: 1
  });
  const result = await handleDiscordInteractionRequest({
    request, url: new URL(request.url), env: envFor(key.publicKey, memoryDb()), now, cryptoApi: webcrypto
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { type: 1 });
});

test("defers an authorized slash command and edits the original response asynchronously", async () => {
  const key = await signer();
  const db = memoryDb();
  const body = {
    id: "62345678901234567", application_id: applicationId, type: 2,
    token: "discord-interaction-token-long-enough",
    guild_id: guildId, channel_id: channelId,
    member: { user: { id: userId }, roles: [roleId] },
    data: { name: "mina", options: [{ name: "message", type: 3, value: "Merhaba Mina" }] }
  };
  const request = await signedRequest(key.sign, "/api/social/discord/interactions", body);
  const pending = [];
  const ctx = { waitUntil(promise) { pending.push(promise); } };
  let edited;
  const result = await handleDiscordInteractionRequest({
    request, url: new URL(request.url), env: envFor(key.publicKey, db),
    executionCtx: ctx, now, cryptoApi: webcrypto,
    answer: async input => { assert.equal(input.message, "Merhaba Mina"); assert.equal(input.untrusted, true); return "Merhaba Baba"; },
    fetchImpl: async (url, init) => {
      edited = { url: String(url), init };
      return new Response(JSON.stringify({ id: "62345678901234567", content: "Merhaba Baba" }), { status: 200 });
    }
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { type: 5, data: { flags: 64 } });
  assert.equal(pending.length, 1);
  await pending[0];
  assert.equal(edited.init.method, "PATCH");
  assert.ok(edited.url.endsWith("/webhooks/52345678901234567/discord-interaction-token-long-enough/messages/@original"));
  assert.deepEqual(JSON.parse(edited.init.body), { content: "Merhaba Baba", allowed_mentions: { parse: [] } });
  assert.equal(db.rows.get(body.id).status, "completed");
});

test("rejects invalid signatures and role or channel mismatches", async () => {
  const key = await signer();
  const db = memoryDb();
  const body = { id: "62345678901234568", application_id: applicationId, type: 2,
    token: "discord-interaction-token-long-enough", guild_id: guildId, channel_id: channelId,
    member: { user: { id: userId }, roles: [roleId] }, data: { name: "mina", options: [] } };
  const bad = await signedRequest(key.sign, "/api/social/discord/interactions", body);
  bad.headers.set("X-Signature-Ed25519", "00".repeat(64));
  const invalid = await handleDiscordInteractionRequest({
    request: bad, url: new URL(bad.url), env: envFor(key.publicKey, db), now, cryptoApi: webcrypto,
    answer: async () => "should not run"
  });
  assert.equal(invalid.status, 401);

  const noRoleBody = { ...body, id: "62345678901234569", member: { user: { id: userId }, roles: [] } };
  const noRole = await signedRequest(key.sign, "/api/social/discord/interactions", noRoleBody);
  const denied = await handleDiscordInteractionRequest({
    request: noRole, url: new URL(noRole.url), env: envFor(key.publicKey, db), now, cryptoApi: webcrypto,
    answer: async () => { throw new Error("should not run"); }
  });
  assert.equal(denied.status, 200);
  assert.equal((await denied.json()).type, 4);
  assert.equal(db.rows.size, 0);
});

test("blocks duplicate interaction IDs before invoking the AI", async () => {
  const key = await signer();
  const db = memoryDb();
  const body = { id: "62345678901234570", application_id: applicationId, type: 2,
    token: "discord-interaction-token-long-enough", guild_id: guildId, channel_id: channelId,
    member: { user: { id: userId }, roles: [roleId] }, data: { name: "mina", options: [] } };
  const request = await signedRequest(key.sign, "/api/social/discord/interactions", body);
  const ctx = { waitUntil() {} };
  const args = { request, url: new URL(request.url), env: envFor(key.publicKey, db),
    executionCtx: ctx, now, cryptoApi: webcrypto, answer: async () => "Mina burada" };
  const first = await handleDiscordInteractionRequest(args);
  assert.equal(first.status, 200);
  const duplicateRequest = await signedRequest(key.sign, "/api/social/discord/interactions", body);
  const duplicate = await handleDiscordInteractionRequest({ ...args, request: duplicateRequest, url: new URL(duplicateRequest.url) });
  assert.equal((await duplicate.json()).type, 4);
});

test("sends only to explicitly allowlisted Discord channels and suppresses mentions", async () => {
  let sent;
  const result = await sendDiscordChannelMessage({
    env: { SOCIAL_DISCORD_BOT_TOKEN: "bot-secret", SOCIAL_DISCORD_GUILD_ID: guildId, SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS: channelId },
    channelId, content: "Mina AI duyurusu",
    fetchImpl: async (url, init) => {
      if (init.method === "GET") return new Response(JSON.stringify({ guild_id: guildId }), { status: 200 });
      sent = { url: String(url), init };
      return new Response(JSON.stringify({ id: "72345678901234567" }), { status: 200 });
    }
  });
  assert.deepEqual(result, { postId: "72345678901234567" });
  assert.equal(sent.init.headers.Authorization, "Bot bot-secret");
  assert.deepEqual(JSON.parse(sent.init.body), { content: "Mina AI duyurusu", allowed_mentions: { parse: [] } });
  await assert.rejects(sendDiscordChannelMessage({
    env: { SOCIAL_DISCORD_BOT_TOKEN: "bot-secret", SOCIAL_DISCORD_GUILD_ID: guildId, SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS: "" },
    channelId, content: "No"
  }), /discord_channel_publish_not_allowed/);
});
