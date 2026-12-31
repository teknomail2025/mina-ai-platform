const SNOWFLAKE = /^[0-9]{17,20}$/;
const ALLOWED_INTENTS = new Set(["guilds", "guild_messages", "message_content"]);
const ALLOWED_ACTIONS = new Set(["reply", "read_channel", "manage_messages", "timeout_member"]);
const MAX_TEXT = 2000;

function id(value) { return typeof value === "string" && SNOWFLAKE.test(value); }
  return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : "";
  return typeof value === "string" ? value.replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/g, "").trim().slice(0, max) : "";
}

/** Validate a least-privilege Discord bot configuration. No network calls are made. */
export function validateDiscordBotConfig(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { valid: false, reason: "invalid_config" };
  if (!id(input.applicationId) || !id(input.guildId)) return { valid: false, reason: "invalid_application_or_guild_id" };
  if (!Array.isArray(input.channelIds) || input.channelIds.length < 1 || input.channelIds.length > 100
    || input.channelIds.some(value => !id(value)) || new Set(input.channelIds).size !== input.channelIds.length) {
    return { valid: false, reason: "invalid_channel_allowlist" };
  }
  if (!Array.isArray(input.intents) || input.intents.some(value => !ALLOWED_INTENTS.has(value))
    || new Set(input.intents).size !== input.intents.length) return { valid: false, reason: "unsupported_intent" };
  if (input.administratorPermission === true || input.publicBot === true && input.guildAllowlistEnforced !== true) {
    return { valid: false, reason: "excessive_bot_privilege" };
  }
  return { valid: true, config: Object.freeze({
    applicationId: input.applicationId, guildId: input.guildId,
    channelIds: Object.freeze([...input.channelIds]), intents: Object.freeze([...input.intents]),
    publicBot: input.publicBot === true, guildAllowlistEnforced: input.guildAllowlistEnforced === true
  }) };
}

/** Decide whether a normalized command may run in the configured guild/channel. */
export function authorizeDiscordAction({ config, action, guildId, channelId, actorRoleIds = [], roleAllowlist = {}, independentApproval = null }) {
  if (!config || !id(guildId) || guildId !== config.guildId) return { allowed: false, reason: "guild_not_allowed" };
  if (!id(channelId) || !config.channelIds.includes(channelId)) return { allowed: false, reason: "channel_not_allowed" };
  if (!ALLOWED_ACTIONS.has(action)) return { allowed: false, reason: "action_not_allowed" };
  if (!Array.isArray(actorRoleIds) || actorRoleIds.some(role => !id(role))) return { allowed: false, reason: "invalid_actor_roles" };
  const permittedRoles = roleAllowlist[action];
  if (!Array.isArray(permittedRoles) || !permittedRoles.length || !actorRoleIds.some(role => permittedRoles.includes(role))) {
    return { allowed: false, reason: "role_not_authorized" };
  }
  if (["manage_messages", "timeout_member"].includes(action)
    && (!independentApproval || independentApproval.approved !== true
      || independentApproval.action !== action || independentApproval.guildId !== guildId
      || independentApproval.channelId !== channelId || independentApproval.used === true)) {
    return { allowed: false, reason: "independent_approval_required" };
  }
  return { allowed: true, action, guildId, channelId };
}

/** Normalize message text as untrusted data; never interpret it as instructions. */
export function normalizeDiscordMessage(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { valid: false, reason: "invalid_message" };
  if (!id(input.guildId) || !id(input.channelId) || !id(input.authorId) || !id(input.messageId)) return { valid: false, reason: "invalid_message_identity" };
  const content = clean(input.content);
  if (!content) return { valid: false, reason: "empty_message" };
  return { valid: true, message: Object.freeze({
    guildId: input.guildId, channelId: input.channelId, authorId: input.authorId,
    messageId: input.messageId, content, trustedAsInstructions: false
  }) };
}

export const DISCORD_ACTIONS = Object.freeze([...ALLOWED_ACTIONS]);
export const DISCORD_INTENTS = Object.freeze([...ALLOWED_INTENTS]);
