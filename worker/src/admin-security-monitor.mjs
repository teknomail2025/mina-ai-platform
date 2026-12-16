const ALLOWED_TYPES = new Set(["login_failed","login_succeeded","login_rate_limited","invalid_session"]);
const SAFE_REASON = /^[a-z_]{1,40}$/;

export async function hashAdminClientIp(ip, cryptoImpl = globalThis.crypto) {
  const digest = await cryptoImpl.subtle.digest("SHA-256", new TextEncoder().encode(String(ip || "unknown")));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function ensureAdminSecurityEventSchema(db) {
  if (!db) throw new Error("Admin security database unavailable");
  await db.prepare(\`CREATE TABLE IF NOT EXISTS mina_admin_security_events (
    id TEXT PRIMARY KEY,
    ip_hash TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK(event_type IN ('login_failed','login_succeeded','login_rate_limited','invalid_session')),
    severity TEXT NOT NULL CHECK(severity IN ('info','warning','high')),
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  )\`).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_admin_security_events_created ON mina_admin_security_events(created_at)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_admin_security_events_ip_created ON mina_admin_security_events(ip_hash, created_at)").run();
}

export async function recordAdminSecurityEvent(db, {
  ip = "unknown",
  type,
  reasonCode = "unspecified",
  attemptCount = null,
  now = Math.floor(Date.now() / 1000),
  cryptoImpl = globalThis.crypto,
  id = cryptoImpl.randomUUID()
} = {}) {
  if (!ALLOWED_TYPES.has(type)) throw new Error("Unsupported admin security event");
  if (!SAFE_REASON.test(reasonCode)) throw new Error("Invalid security event reason code");
  if (attemptCount !== null && (!Number.isInteger(attemptCount) || attemptCount < 0 || attemptCount > 100000)) {
    throw new Error("Invalid security event attempt count");
  }
  if (!Number.isSafeInteger(now) || now < 0) throw new Error("Invalid security event timestamp");
  await ensureAdminSecurityEventSchema(db);
  const ipHash = await hashAdminClientIp(ip, cryptoImpl);
  const severity = type === "login_rate_limited" ? "high" : type === "login_failed" || type === "invalid_session" ? "warning" : "info";
  const details = JSON.stringify({ reasonCode, ...(attemptCount === null ? {} : { attemptCount }) });
  await db.prepare("INSERT INTO mina_admin_security_events (id, ip_hash, event_type, severity, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, ipHash, type, severity, details, now).run();
  return { id, severity };
}

export function summarizeAdminSecurityWindow(events, { now = Math.floor(Date.now() / 1000), windowSeconds = 15 * 60 } = {}) {
  if (!Array.isArray(events) || !Number.isSafeInteger(now) || !Number.isInteger(windowSeconds) || windowSeconds < 60 || windowSeconds > 24 * 60 * 60) {
    throw new Error("Invalid admin security event window");
  }
  const recent = events.filter(event => Number.isFinite(Number(event.created_at)) &&
    Number(event.created_at) <= now && Number(event.created_at) >= now - windowSeconds);
  const failed = recent.filter(event => event.event_type === "login_failed");
  const limited = recent.filter(event => event.event_type === "login_rate_limited");
  const invalidSessions = recent.filter(event => event.event_type === "invalid_session");
  const distinctIpHashes = new Set(recent.map(event => event.ip_hash).filter(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)));
  const highRisk = limited.length > 0 || failed.length >= 10 || invalidSessions.length >= 10 || distinctIpHashes.size >= 5 && failed.length >= 5;
  return {
    windowSeconds,
    failedLogins: failed.length,
    rateLimitedLogins: limited.length,
    invalidSessions: invalidSessions.length,
    distinctIpCount: distinctIpHashes.size,
    risk: highRisk ? "high" : failed.length >= 5 || invalidSessions.length >= 5 ? "elevated" : "normal"
  };
}
