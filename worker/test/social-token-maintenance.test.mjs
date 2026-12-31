import test from "node:test";
import assert from "node:assert/strict";
import { refreshDueInstagramTokenConnections } from "../src/social-token-maintenance.mjs";

const now = 1_800_000_000_000;
const db = { prepare() { return {}; } };
const connections = [
  { connectionId: "ig-due", provider: "instagram", status: "active", accessExpiresAt: now + 2 * 86400000 },
  { connectionId: "ig-safe", provider: "instagram", status: "active", accessExpiresAt: now + 40 * 86400000 },
  { connectionId: "ig-revoked", provider: "instagram", status: "revoked", accessExpiresAt: now + 86400000 },
  { connectionId: "x-due", provider: "x", status: "active", accessExpiresAt: now + 86400000 },
  { connectionId: "ig-expired", provider: "instagram", status: "active", accessExpiresAt: now - 1 }
];

function fakeVault(refreshResult = { refreshed: true }) {
  const calls = [];
  return {
    calls,
    importKey: async value => ({ key: value }),
    list: async () => connections,
    refresh: async args => { calls.push(args); return refreshResult; }
  };
}
function fakeAttemptStore(claimResult = { connectionId: "ig-due" }) {
  const calls = { claims: [], finishes: [] };
  return {
    calls,
    claim: async (_db, connectionId, ownerId, timestamp) => {
      calls.claims.push({ connectionId, ownerId, timestamp });
      return claimResult;
    },
    finish: async (_db, connectionId, ownerId, timestamp, resultCode) => {
      calls.finishes.push({ connectionId, ownerId, timestamp, resultCode });
    }
  };
}

test("refreshes only active Instagram connections within the expiry window", async () => {
  const vault = fakeVault();
  const attemptStore = fakeAttemptStore();
  const result = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "dedicated-vault-key", now, vault, attemptStore
  });
  assert.deepEqual(result, { skipped: false, checked: 1, refreshed: 1, deferred: 0, failed: 0 });
  assert.equal(vault.calls.length, 1);
  assert.equal(vault.calls[0].connectionId, "ig-due");
  assert.deepEqual(vault.calls[0].encryptionKey, { key: "dedicated-vault-key" });
  assert.equal(attemptStore.calls.finishes[0].resultCode, "refreshed");
});

test("counts expected refresh deferrals separately from provider failures", async () => {
  const deferred = fakeVault({ refreshed: false, reason: "instagram_token_not_yet_refreshable" });
  const deferredResult = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "key", now, vault: deferred, attemptStore: fakeAttemptStore()
  });
  assert.equal(deferredResult.deferred, 1);
  assert.equal(deferredResult.failed, 0);

  const failed = fakeVault({ refreshed: false, reason: "instagram_token_provider_refresh_failed" });
  const failedResult = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "key", now, vault: failed, attemptStore: fakeAttemptStore()
  });
  assert.equal(failedResult.failed, 1);
  assert.equal(failedResult.deferred, 0);
});

test("cooldown claim prevents repeated attempts on each minute-level cron tick", async () => {
  const vault = fakeVault();
  const attemptStore = fakeAttemptStore(null);
  const result = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "key", now, vault, attemptStore
  });
  assert.deepEqual(result, { skipped: false, checked: 1, refreshed: 0, deferred: 1, failed: 0 });
  assert.equal(vault.calls.length, 0);
  assert.equal(attemptStore.calls.claims.length, 1);
});

test("bounds work per scheduled invocation and skips missing configuration", async () => {
  const vault = fakeVault();
  const result = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "key", now, limit: 1, vault, attemptStore: fakeAttemptStore()
  });
  assert.equal(result.checked, 1);
  const skipped = await refreshDueInstagramTokenConnections({ db, ownerId: "mina-admin", now });
  assert.deepEqual(skipped, { skipped: true, reason: "instagram_refresh_scheduler_not_configured" });
});
