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

test("refreshes only active Instagram connections within the expiry window", async () => {
  const vault = fakeVault();
  const result = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "dedicated-vault-key", now, vault
  });
  assert.deepEqual(result, { skipped: false, checked: 1, refreshed: 1, deferred: 0, failed: 0 });
  assert.equal(vault.calls.length, 1);
  assert.equal(vault.calls[0].connectionId, "ig-due");
  assert.deepEqual(vault.calls[0].encryptionKey, { key: "dedicated-vault-key" });
});

test("counts expected refresh deferrals separately from provider failures", async () => {
  const deferred = fakeVault({ refreshed: false, reason: "instagram_token_not_yet_refreshable" });
  const result = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "key", now, vault: deferred
  });
  assert.equal(result.deferred, 1);
  assert.equal(result.failed, 0);

  const failed = fakeVault({ refreshed: false, reason: "instagram_token_provider_refresh_failed" });
  const failedResult = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "key", now, vault: failed
  });
  assert.equal(failedResult.failed, 1);
  assert.equal(failedResult.deferred, 0);
});

test("bounds work per scheduled invocation and skips missing configuration", async () => {
  const vault = fakeVault();
  const result = await refreshDueInstagramTokenConnections({
    db, ownerId: "mina-admin", vaultKey: "key", now, limit: 1, vault
  });
  assert.equal(result.checked, 1);
  const skipped = await refreshDueInstagramTokenConnections({ db, ownerId: "mina-admin", now });
  assert.deepEqual(skipped, { skipped: true, reason: "instagram_refresh_scheduler_not_configured" });
});
