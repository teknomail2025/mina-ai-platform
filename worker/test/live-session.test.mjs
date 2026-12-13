import test from "node:test";
import assert from "node:assert/strict";
import { MinaLiveQuotaSession } from "../src/live-session.mjs";

class MemoryStorage {
  constructor() { this.values = new Map(); this.alarmAt = null; }
  async get(key) { return this.values.get(key) ?? null; }
  async put(key, value) { this.values.set(key, structuredClone(value)); }
  async delete(key) { return this.values.delete(key); }
  async setAlarm(timestamp) { this.alarmAt = timestamp; }
  async deleteAlarm() { this.alarmAt = null; }
}

class MemoryD1 {
  constructor(limit = 30) { this.limit = limit; this.rows = new Map(); }
  prepare(sql) {
    return {
      run: async () => ({ success: true }),
      bind: (...values) => ({
        run: async () => {
          if (sql.startsWith("UPDATE mina_daily_usage SET used = MAX(0, used - 1)")) {
            const [, userId, day] = values;
            const key = userId + "|live_minutes|" + day;
            const row = this.rows.get(key);
            if (row) row.used = Math.max(0, row.used - 1);
            return { success: true };
          }
          return { success: true };
        },
        first: async () => {
          if (sql.startsWith("INSERT INTO mina_daily_usage")) {
            const [userId, day] = values;
            const key = userId + "|live_minutes|" + day;
            const row = this.rows.get(key) || { used: 0 };
            if (row.used >= this.limit) return null;
            row.used += 1;
            this.rows.set(key, row);
            return { used: row.used };
          }
          return null;
        }
      })
    };
  }
  used(userId) {
    return [...this.rows.entries()].filter(([key]) => key.startsWith(userId + "|live_minutes|")).reduce((sum, [, row]) => sum + row.used, 0);
  }
}

function setup(limit = 30) {
  const storage = new MemoryStorage();
  const state = { storage };
  const env = { MINA_DB: new MemoryD1(limit), LIVE_MINUTES_DAILY_LIMIT: String(limit) };
  const session = new MinaLiveQuotaSession(state, env);
  return { session, state, storage, env };
}

function request(path, method = "GET", body) {
  return new Request("https://live-session.test" + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function initialize(session, ticket = "A".repeat(43), expiresAt = Date.now() + 30 * 60_000) {
  const response = await session.fetch(request("/init", "POST", {
    ticket,
    token: "authTokens/server-only-test-token",
    model: "models/gemini-live-test",
    userId: "admin",
    expiresAt
  }));
  assert.equal(response.status, 201);
  return ticket;
}

test("Live quota session stores Google token server-side and claims a ticket once", async () => {
  const { session, env, storage } = setup(3);
  const ticket = await initialize(session);
  const claimed = await session.fetch(request("/claim", "POST", { ticket }));
  assert.equal(claimed.status, 200);
  const data = await claimed.json();
  assert.equal(data.token, "authTokens/server-only-test-token");
  assert.equal(data.model, "models/gemini-live-test");
  assert.equal(env.MINA_DB.used("admin"), 1);
  assert.equal((await storage.get("live-session")).active, true);
  assert.ok(storage.alarmAt > Date.now());

  const duplicate = await session.fetch(request("/claim", "POST", { ticket }));
  assert.equal(duplicate.status, 410);
  assert.equal(env.MINA_DB.used("admin"), 1);
});

test("Live quota alarm bills elapsed minutes and closes at the configured daily limit", async () => {
  const { session, env, storage } = setup(2);
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const ticket = await initialize(session, "B".repeat(43), now + 10 * 60_000);
    await session.fetch(request("/claim", "POST", { ticket }));
    now += 55_000;
    await session.fetch(request("/status?ticket=" + ticket));
    now += 5_000;
    await session.alarm();
    assert.equal(env.MINA_DB.used("admin"), 2);
    assert.equal((await storage.get("live-session")).billedMinutes, 2);
    assert.equal((await (await session.fetch(request("/status?ticket=" + ticket))).json()).active, true);

    now += 55_000;
    await session.fetch(request("/status?ticket=" + ticket));
    now += 5_000;
    await session.alarm();
    const status = await (await session.fetch(request("/status?ticket=" + ticket))).json();
    assert.equal(status.active, false);
    assert.equal(status.reason, "quota_exhausted");
    assert.equal(env.MINA_DB.used("admin"), 2);
    assert.equal(storage.alarmAt, null);
  } finally {
    Date.now = originalNow;
  }
});

test("Live quota alarm catches up delayed executions and schedules from the original session clock", async () => {
  const { session, env, storage } = setup(5);
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const startedAt = now;
    const ticket = await initialize(session, "H".repeat(43), startedAt + 10 * 60_000);
    await session.fetch(request("/claim", "POST", { ticket }));
    now = startedAt + 125_000;
    await session.fetch(request("/status?ticket=" + ticket));
    await session.alarm();

    const state = await storage.get("live-session");
    assert.equal(state.active, true);
    assert.equal(state.billedMinutes, 3, "late alarms must bill every elapsed minute, not just one");
    assert.equal(env.MINA_DB.used("admin"), 3);
    assert.equal(storage.alarmAt, startedAt + 180_000, "the next alarm must stay aligned to the session clock");
  } finally {
    Date.now = originalNow;
  }
});

test("Concurrent Live ticket claims reserve only one initial minute", async () => {
  const { session, env } = setup(5);
  const ticket = await initialize(session, "I".repeat(43));
  const results = await Promise.all([
    session.fetch(request("/claim", "POST", { ticket })),
    session.fetch(request("/claim", "POST", { ticket }))
  ]);
  const statuses = results.map(result => result.status).sort();
  assert.deepEqual(statuses, [200, 410]);
  assert.equal(env.MINA_DB.used("admin"), 1);
});

test("Live minute reservations follow Istanbul day boundaries when an alarm runs late", async () => {
  const { session, env } = setup(5);
  const originalNow = Date.now;
  let now = Date.parse("2026-12-13T23:59:30+03:00");
  Date.now = () => now;
  try {
    const startedAt = now;
    const ticket = await initialize(session, "J".repeat(43), startedAt + 10 * 60_000);
    await session.fetch(request("/claim", "POST", { ticket }));
    const firstDay = [...env.MINA_DB.rows.keys()].find(key => key.startsWith("admin|live_minutes|"));
    assert.equal(firstDay, "admin|live_minutes|2026-12-13");

    now = startedAt + 60_000;
    await session.fetch(request("/status?ticket=" + ticket));
    await session.alarm();
    const days = [...env.MINA_DB.rows.keys()].sort();
    assert.deepEqual(days, [
      "admin|live_minutes|2026-12-13",
      "admin|live_minutes|2026-12-14"
    ]);
    assert.equal(env.MINA_DB.used("admin"), 2);
  } finally {
    Date.now = originalNow;
  }
});

test("Live quota alarm stops charging when the Worker proxy heartbeat disappears", async () => {
  const { session, env, storage } = setup(5);
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const ticket = await initialize(session, "C".repeat(43), now + 10 * 60_000);
    await session.fetch(request("/claim", "POST", { ticket }));
    now += 60_000;
    await session.alarm();
    const state = await storage.get("live-session");
    assert.equal(state.active, false);
    assert.equal(state.reason, "proxy_disconnected");
    assert.equal(env.MINA_DB.used("admin"), 1);
    assert.equal(storage.alarmAt, null);
  } finally {
    Date.now = originalNow;
  }
});

test("Live quota session refunds the initial minute only when upstream handshake fails", async () => {
  const { session, env } = setup(5);
  const ticket = await initialize(session, "D".repeat(43));
  await session.fetch(request("/claim", "POST", { ticket }));
  assert.equal(env.MINA_DB.used("admin"), 1);
  const ended = await session.fetch(request("/end", "POST", { ticket, refundInitial: true, reason: "upstream_failed" }));
  assert.equal(ended.status, 200);
  assert.equal(env.MINA_DB.used("admin"), 0);
  const status = await (await session.fetch(request("/status?ticket=" + ticket))).json();
  assert.equal(status.active, false);
});

test("Unclaimed Live tickets expire without consuming any daily minutes", async () => {
  const { session, env, storage } = setup(5);
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    await initialize(session, "E".repeat(43), now + 120_000);
    now += 60_000;
    await session.alarm();
    assert.equal(await storage.get("live-session"), null);
    assert.equal(env.MINA_DB.used("admin"), 0);
    assert.equal(storage.alarmAt, null);
  } finally {
    Date.now = originalNow;
  }
});

test("Live quota session rejects mismatched tickets and invalid initialization data", async () => {
  const { session } = setup(5);
  const invalid = await session.fetch(request("/init", "POST", {
    ticket: "short",
    token: "authTokens/test",
    model: "models/gemini-live-test",
    userId: "admin",
    expiresAt: Date.now() + 60_000
  }));
  assert.equal(invalid.status, 400);
  const ticket = await initialize(session, "F".repeat(43));
  const denied = await session.fetch(request("/claim", "POST", { ticket: "G".repeat(43) }));
  assert.equal(denied.status, 401);
});
