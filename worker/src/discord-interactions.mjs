import { validateDiscordBotConfig, authorizeDiscordAction, normalizeDiscordMessage } from "./discord-community.mjs";

const MAX_BODY_BYTES = 1_000_000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
function response(status, body) {
  return new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
function decodeHex(value, expectedBytes) {
  if (typeof value !== "string" || value.length !== expectedBytes * 2 || !/^[0-9a-f]+$/i.test(value)) return null;
  const bytes = new Uint8Array(expectedBytes);
  for (let i = 0; i < expectedBytes; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
function csvIds(value) {
  return String(value || "").split(",").map(item => item.trim()).filter(Boolean);
}
function findCommandText(options) {
  if (!Array.isArray(options)) return "";
  for (const option of options) {
    if (["message", "prompt", "soru", "mesaj"].includes(option?.name)
      && typeof option.value === "string") return option.value;
    const nested = findCommandText(option?.options);
    if (nested) return nested;
  }
  return "";
}
async function verifySignature({ request, publicKeyHex, now = Date.now(), cryptoApi = globalThis.crypto } = {}) {
  const signature = decodeHex(request.headers.get("X-Signature-Ed25519") || "", 64);
  const timestamp = request.headers.get("X-Signature-Timestamp") || "";
  if (!signature || !/^[0-9]{1,16}$/.test(timestamp)) return { valid: false };
  const timestampMs = Number(timestamp) * 1000;
  if (!Number.isSafeInteger(timestampMs) || Math.abs(now - timestampMs) > MAX_CLOCK_SKEW_MS) return { valid: false };
  const publicKey = decodeHex(publicKeyHex, 32);
  if (!publicKey) return { valid: false };
  const raw = await request.clone().text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return { valid: false, tooLarge: true };
  try {
    const key = await cryptoApi.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
    const valid = await cryptoApi.subtle.verify(
      { name: "Ed25519" }, key, signature,
      new TextEncoder().encode(timestamp + raw)
    );
    return valid ? { valid: true, raw } : { valid: false };
  } catch { return { valid: false }; }
}
function safeReply(content) {
  return response(200, { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
}

/** Verify signed Discord interactions and defer slash-command responses safely. */
export async function handleDiscordInteractionRequest({
  request, url, env, executionCtx, answer,
  now = Date.now(), cryptoApi = globalThis.crypto, fetchImpl = globalThis.fetch
} = {}) {
  if (url?.pathname !== "/api/social/discord/interactions" || request?.method !== "POST") return null;
  if (typeof env?.SOCIAL_DISCORD_PUBLIC_KEY !== "string"
    || typeof env.SOCIAL_DISCORD_APPLICATION_ID !== "string") {
    return response(503, { error: "discord_interactions_not_configured" });
  }

  const signature = await verifySignature({ request, publicKeyHex: env.SOCIAL_DISCORD_PUBLIC_KEY, now, cryptoApi });
  if (!signature.valid) return response(signature.tooLarge ? 413 : 401, { error: "discord_signature_invalid" });
  let interaction;
  try { interaction = JSON.parse(signature.raw); } catch { return response(400, { error: "discord_payload_invalid" }); }
  if (!interaction || typeof interaction !== "object" || Array.isArray(interaction)
    || interaction.application_id !== env.SOCIAL_DISCORD_APPLICATION_ID) {
    return response(401, { error: "discord_application_invalid" });
  }
  if (interaction.type === 1) return response(200, { type: 1 });
  if (!env?.MINA_DB || typeof env.SOCIAL_DISCORD_GUILD_ID !== "string" || typeof answer !== "function") return response(503, { error: "discord_interactions_not_configured" });
  if (interaction.type !== 2 || interaction.data?.name !== "mina") {
    return safeReply("Bu komut Mina tarafından desteklenmiyor.");
  }

  const channelIds = csvIds(env.SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS);
  const roleIds = csvIds(env.SOCIAL_DISCORD_ALLOWED_ROLE_IDS);
  const checked = validateDiscordBotConfig({
    applicationId: env.SOCIAL_DISCORD_APPLICATION_ID,
    guildId: env.SOCIAL_DISCORD_GUILD_ID,
    channelIds, intents: ["guilds"], administratorPermission: false,
    publicBot: false, guildAllowlistEnforced: true
  });
  if (!checked.valid) return response(503, { error: "discord_bot_policy_not_configured" });
  const guildId = interaction.guild_id;
  const channelId = interaction.channel_id;
  const userId = interaction.member?.user?.id || interaction.user?.id;
  const actorRoleIds = interaction.member?.roles;
  const authorized = authorizeDiscordAction({
    config: checked.config, action: "reply", guildId, channelId, actorRoleIds,
    roleAllowlist: { reply: roleIds }
  });
  if (!authorized.allowed) return safeReply("Bu kanalda Mina ile etkileşim iznin bulunmuyor.");
  if (typeof interaction.id !== "string" || !/^[0-9]{17,20}$/.test(interaction.id)
    || typeof userId !== "string" || !/^[0-9]{17,20}$/.test(userId)
    || typeof interaction.token !== "string" || interaction.token.length < 16 || interaction.token.length > 512) {
    return response(400, { error: "discord_interaction_identity_invalid" });
  }
  const normalized = normalizeDiscordMessage({
    guildId, channelId, authorId: userId, messageId: interaction.id,
    content: findCommandText(interaction.data.options) || "Mina, burada mısın?"
  });
  if (!normalized.valid) return safeReply("Mesajını anlayamadım. Tekrar deneyebilir misin?");
  try {
    await env.MINA_DB.prepare(
      "INSERT INTO mina_discord_interactions (interaction_id, guild_id, channel_id, user_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'deferred', ?, ?)"
    ).bind(interaction.id, guildId, channelId, userId, now, now).run();
  } catch {
    return safeReply("Bu istek daha önce alındı veya şu anda işleniyor.");
  }
  if (typeof executionCtx?.waitUntil !== "function") {
    await env.MINA_DB.prepare(
      "UPDATE mina_discord_interactions SET status = 'failed', updated_at = ? WHERE interaction_id = ? AND status = 'deferred'"
    ).bind(now, interaction.id).run();
    return response(503, { error: "discord_background_execution_unavailable" });
  }
  executionCtx.waitUntil((async () => {
    let content = "Baba, şu anda yanıt oluşturamadım. Biraz sonra tekrar deneyebilir misin?";
    try {
      const generated = await answer({
        message: normalized.message.content, userId, guildId, channelId,
        untrusted: true
      });
      if (typeof generated === "string" && generated.trim()) content = generated.trim().slice(0, 1900);
    } catch { /* Keep the safe fallback. */ }
    try {
      const edited = await fetchImpl("https://discord.com/api/v10/webhooks/" + encodeURIComponent(env.SOCIAL_DISCORD_APPLICATION_ID)
        + "/" + encodeURIComponent(interaction.token) + "/messages/@original", {
        method: "PATCH", redirect: "error", signal: AbortSignal.timeout(20000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } })
      });
      if (!edited?.ok) throw new Error("discord_interaction_followup_failed");
      await env.MINA_DB.prepare(
        "UPDATE mina_discord_interactions SET status = 'completed', updated_at = ? WHERE interaction_id = ? AND status = 'deferred'"
      ).bind(Date.now(), interaction.id).run();
    } catch {
      await env.MINA_DB.prepare(
        "UPDATE mina_discord_interactions SET status = 'failed', updated_at = ? WHERE interaction_id = ? AND status = 'deferred'"
      ).bind(Date.now(), interaction.id).run();
    }
  })());
  return response(200, { type: 5, data: { flags: 64 } });
}

export async function sendDiscordChannelMessage({ env, channelId, content, fetchImpl = globalThis.fetch } = {}) {
  const allowed = csvIds(env?.SOCIAL_DISCORD_ALLOWED_CHANNEL_IDS);
  if (!env?.SOCIAL_DISCORD_BOT_TOKEN || !allowed.includes(channelId)
    || !/^[0-9]{17,20}$/.test(channelId || "")
    || typeof content !== "string" || !content.trim() || content.length > 2000
    || typeof fetchImpl !== "function") throw new Error("discord_channel_publish_not_allowed");
  const guildId = env?.SOCIAL_DISCORD_GUILD_ID;
  if (!/^[0-9]{17,20}$/.test(guildId || "")) throw new Error("discord_guild_not_configured");
  const headers = { Authorization: "Bot " + env.SOCIAL_DISCORD_BOT_TOKEN };
  const channelResponse = await fetchImpl("https://discord.com/api/v10/channels/" + encodeURIComponent(channelId), {
    method: "GET", redirect: "error", signal: AbortSignal.timeout(20000), headers
  });
  let channel = null;
  try { channel = await channelResponse.json(); } catch {}
  if (!channelResponse?.ok || channel?.guild_id !== guildId) throw new Error("discord_channel_guild_mismatch");
  const response = await fetchImpl("https://discord.com/api/v10/channels/" + encodeURIComponent(channelId) + "/messages", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ content: content.trim(), allowed_mentions: { parse: [] } })
  });
  let payload = null;
  try { payload = await response.json(); } catch {}
  if (!response?.ok || typeof payload?.id !== "string") throw new Error("discord_channel_publish_failed");
  return { postId: payload.id };
}
