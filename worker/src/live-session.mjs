const SESSION_KEY = "live-session";
const MINUTE_MS = 60_000;
let usageSchemaReady = false;

function usageDay(timestamp = Date.now()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function dailyLimit(env = {}) {
  const raw = env.LIVE_MINUTES_DAILY_LIMIT;
  if (raw === undefined || raw === null || String(raw).trim() === "") return 30;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1 && value <= 10000 ? value : 30;
}

async function ensureUsageSchema(db) {
  if (usageSchemaReady) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS mina_daily_usage (user_id TEXT NOT NULL, usage_type TEXT NOT NULL, usage_day TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, usage_type, usage_day))").run();
  usageSchemaReady = true;
}

async function reserveMinute(db, userId, env, billAt = Date.now()) {
  await ensureUsageSchema(db);
  const day = usageDay(billAt);
  const limit = dailyLimit(env);
  const now = Date.now();
  const row = await db.prepare(
    "INSERT INTO mina_daily_usage (user_id, usage_type, usage_day, used, updated_at) VALUES (?, 'live_minutes', ?, 1, ?) " +
    "ON CONFLICT(user_id, usage_type, usage_day) DO UPDATE SET used = used + 1, updated_at = excluded.updated_at " +
    "WHERE used < ? RETURNING used"
  ).bind(userId, day, now, limit).first();
  if (!row) return { allowed: false, day, limit, used: limit };
  const used = Number(row.used) || 1;
  return { allowed: true, day, limit, used, remaining: Math.max(0, limit - used) };
}

async function refundMinute(db, userId, day) {
  await db.prepare(
    "UPDATE mina_daily_usage SET used = MAX(0, used - 1), updated_at = ? WHERE user_id = ? AND usage_type = 'live_minutes' AND usage_day = ?"
  ).bind(Date.now(), userId, day).run();
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

export class MinaLiveQuotaSession {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.operationQueue = Promise.resolve();
  }

  serialize(operation) {
    const result = this.operationQueue.then(operation, operation);
    this.operationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  fetch(request) {
    return this.serialize(() => this.handleFetch(request));
  }

  async handleFetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/init" && request.method === "POST") return this.initialize(request);
    if (url.pathname === "/claim" && request.method === "POST") return this.claim(request);
    if (url.pathname === "/status" && request.method === "GET") return this.status(request);
    if (url.pathname === "/end" && request.method === "POST") return this.end(request);
    return json({ error: "Oturum uç noktası bulunamadı." }, 404);
  }

  async initialize(request) {
    const current = await this.state.storage.get(SESSION_KEY);
    if (current && (current.claimed || Number(current.claimExpiresAt) > Date.now())) return json({ error: "Canlı oturum bileti zaten kullanılmış." }, 409);
    if (current) await this.state.storage.delete(SESSION_KEY);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Geçersiz oturum verisi." }, 400); }
    if (!body || typeof body.ticket !== "string" || !/^[A-Za-z0-9_-]{40,100}$/.test(body.ticket) ||
        typeof body.token !== "string" || !body.token.startsWith("authTokens/") ||
        typeof body.model !== "string" || !/^models\/[A-Za-z0-9._-]{3,100}$/.test(body.model) ||
        typeof body.userId !== "string" || !body.userId || body.userId.length > 128 ||
        !Number.isSafeInteger(body.expiresAt) || body.expiresAt <= Date.now() ||
        body.expiresAt > Date.now() + 31 * MINUTE_MS) {
      return json({ error: "Canlı oturum verisi geçersiz." }, 400);
    }
    await this.state.storage.put(SESSION_KEY, {
      ticket: body.ticket,
      token: body.token,
      model: body.model,
      userId: body.userId,
      expiresAt: body.expiresAt,
      createdAt: Date.now(),
      claimExpiresAt: Math.min(Date.now() + MINUTE_MS, body.expiresAt),
      claimed: false,
      active: false,
      billedMinutes: 0,
      usageDay: null,
      reason: null
    });
    await this.state.storage.setAlarm(Math.min(Date.now() + MINUTE_MS, body.expiresAt));
    return json({ initialized: true }, 201);
  }

  async claim(request) {
    const body = await request.json().catch(() => ({}));
    const session = await this.state.storage.get(SESSION_KEY);
    if (!session || body.ticket !== session.ticket) return json({ error: "Canlı oturum bileti geçersiz." }, 401);
    if (session.claimed || session.expiresAt <= Date.now() || session.claimExpiresAt <= Date.now()) return json({ error: "Canlı oturum bileti kullanılmış veya süresi dolmuş." }, 410);
    if (!this.env.MINA_DB) return json({ error: "Canlı ses kotası için D1 bağlantısı gerekli." }, 503);
    session.claimed = true;
    await this.state.storage.put(SESSION_KEY, session);
    let quota;
    try { quota = await reserveMinute(this.env.MINA_DB, session.userId, this.env); }
    catch {
      session.claimed = false;
      await this.state.storage.put(SESSION_KEY, session);
      return json({ error: "Canlı ses kotası ayrılamadı." }, 503);
    }
    if (!quota.allowed) {
      session.claimed = false;
      await this.state.storage.put(SESSION_KEY, session);
      return json({
        error: "Günlük " + quota.limit + " dakikalık canlı ses limitin doldu. Yarın tekrar deneyebilirsin.",
        quota: { used: quota.used, limit: quota.limit, remaining: 0 }
      }, 429);
    }
    session.active = true;
    session.billedMinutes = 1;
    session.usageDay = quota.day;
    session.startedAt = Date.now();
    session.lastHeartbeatAt = Date.now();
    await this.state.storage.put(SESSION_KEY, session);
    await this.state.storage.setAlarm(Math.min(Date.now() + MINUTE_MS, session.expiresAt));
    return json({ token: session.token, model: session.model, expiresAt: session.expiresAt });
  }

  async status(request) {
    const ticket = new URL(request.url).searchParams.get("ticket");
    const session = await this.state.storage.get(SESSION_KEY);
    if (!session || ticket !== session.ticket) return json({ error: "Canlı oturum bileti geçersiz." }, 401);
    if (session.active === true) {
      session.lastHeartbeatAt = Date.now();
      await this.state.storage.put(SESSION_KEY, session);
    }
    return json({
      active: session.active === true && session.expiresAt > Date.now(),
      reason: session.reason || (session.expiresAt <= Date.now() ? "expired" : null),
      expiresAt: session.expiresAt,
      billedMinutes: session.billedMinutes || 0
    });
  }

  async end(request) {
    const body = await request.json().catch(() => ({}));
    const session = await this.state.storage.get(SESSION_KEY);
    if (!session || body.ticket !== session.ticket) return json({ error: "Canlı oturum bileti geçersiz." }, 401);
    if (session.active && body.refundInitial === true && session.billedMinutes === 1 && session.usageDay && this.env.MINA_DB) {
      await refundMinute(this.env.MINA_DB, session.userId, session.usageDay);
    }
    if (session.active === true) {
      session.reason = ["upstream_failed", "quota_exhausted", "expired", "proxy_disconnected"].includes(body.reason)
        ? body.reason
        : "ended";
    }
    session.active = false;
    session.token = "";
    await this.state.storage.put(SESSION_KEY, session);
    await this.state.storage.deleteAlarm();
    return json({ ended: true });
  }

  alarm() {
    return this.serialize(() => this.handleAlarm());
  }

  async handleAlarm() {
    const session = await this.state.storage.get(SESSION_KEY);
    if (!session) return;
    if (!session.claimed) {
      await this.state.storage.delete(SESSION_KEY);
      await this.state.storage.deleteAlarm();
      return;
    }
    if (session.active !== true) return;
    if (Date.now() - Number(session.lastHeartbeatAt || 0) > 30_000) {
      session.active = false;
      session.reason = "proxy_disconnected";
      session.token = "";
      await this.state.storage.put(SESSION_KEY, session);
      await this.state.storage.deleteAlarm();
      return;
    }
    if (Date.now() >= session.expiresAt) {
      session.active = false;
      session.reason = "expired";
      session.token = "";
      await this.state.storage.put(SESSION_KEY, session);
      await this.state.storage.deleteAlarm();
      return;
    }
    const startedAt = Number(session.startedAt);
    if (!Number.isSafeInteger(startedAt) || startedAt <= 0) {
      session.active = false;
      session.reason = "invalid_session_clock";
      session.token = "";
      await this.state.storage.put(SESSION_KEY, session);
      await this.state.storage.deleteAlarm();
      return;
    }
    const requiredMinutes = Math.floor(Math.max(0, Date.now() - startedAt) / MINUTE_MS) + 1;
    let billedMinutes = Number(session.billedMinutes) || 1;
    while (billedMinutes < requiredMinutes) {
      const minuteStartsAt = startedAt + billedMinutes * MINUTE_MS;
      let quota;
      try { quota = await reserveMinute(this.env.MINA_DB, session.userId, this.env, minuteStartsAt); }
      catch {
        session.active = false;
        session.reason = "quota_unavailable";
        session.token = "";
        await this.state.storage.put(SESSION_KEY, session);
        await this.state.storage.deleteAlarm();
        return;
      }
      if (!quota.allowed) {
        session.active = false;
        session.reason = "quota_exhausted";
        session.token = "";
        await this.state.storage.put(SESSION_KEY, session);
        await this.state.storage.deleteAlarm();
        return;
      }
      billedMinutes += 1;
      session.billedMinutes = billedMinutes;
      session.usageDay = quota.day;
    }
    await this.state.storage.put(SESSION_KEY, session);
    await this.state.storage.setAlarm(Math.min(startedAt + billedMinutes * MINUTE_MS, session.expiresAt));
  }
}
