import test from "node:test";
import assert from "node:assert/strict";
import {
  upsertSocialAccountConnection,
  listSocialAccounts,
  setSocialAccountEnabled,
  getSocialAccountForPublishing
} from "../src/social-account-store.mjs";

const now = 1_800_000_000_000;

function memoryDb() {
  const accounts = new Map();
  let nextId = 0;
  return {
    accounts,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => {
              if (sql.startsWith("INSERT INTO mina_social_accounts")) {
                const [id, platform, providerAccountId, displayName, createdAt, updatedAt, ownerId, tokenConnectionId] = args;
                const key = platform + ":" + providerAccountId;
                const current = accounts.get(key);
                if (current && current.owner_id && current.owner_id !== ownerId) return null;
                const row = current || {
                  id: id || "account-" + (++nextId),
                  platform, provider_account_id: providerAccountId,
                  created_at: createdAt
                };
                Object.assign(row, {
                  owner_id: ownerId,
                  token_connection_id: tokenConnectionId,
                  display_name: displayName || row.display_name || null,
                  connected: 1,
                  enabled: current ? current.enabled : 0,
                  updated_at: updatedAt
                });
                accounts.set(key, row);
                return { ...row };
              }
              if (sql.startsWith("UPDATE mina_social_accounts SET enabled")) {
                const [enabled, updatedAt, id, ownerId] = args;
                const row = [...accounts.values()].find(x => x.id === id && x.owner_id === ownerId && x.connected === 1);
                if (!row) return null;
                row.enabled = enabled;
                row.updated_at = updatedAt;
                return { ...row };
              }
              if (sql.startsWith("SELECT id, platform") && sql.includes("enabled = 1")) {
                const [id, ownerId] = args;
                const row = [...accounts.values()].find(x => x.id === id && x.owner_id === ownerId && x.connected === 1 && x.enabled === 1);
                return row ? { ...row } : null;
              }
              return null;
            },
            all: async () => ({
              results: [...accounts.values()].filter(x => x.owner_id === args[0])
                .sort((a, b) => a.platform.localeCompare(b.platform)).map(x => ({ ...x }))
            })
          };
        }
      };
    }
  };
}

const cryptoApi = { randomUUID: () => "new-account-id" };

test("stores an Instagram account linked to its encrypted vault connection, disabled by default", async () => {
  const db = memoryDb();
  const account = await upsertSocialAccountConnection({
    db, ownerId: "mina-admin", provider: "instagram",
    providerAccountId: "17840000000000000",
    tokenConnectionId: "vault-connection-1", now, cryptoApi
  });
  assert.equal(account.id, "new-account-id");
  assert.equal(account.connected, true);
  assert.equal(account.enabled, false);
  assert.equal(account.tokenConnectionId, "vault-connection-1");
});

test("reconnect updates the vault link without silently enabling publishing", async () => {
  const db = memoryDb();
  await upsertSocialAccountConnection({
    db, ownerId: "mina-admin", provider: "instagram",
    providerAccountId: "17840000000000000", tokenConnectionId: "vault-1", now, cryptoApi
  });
  const enabled = await setSocialAccountEnabled({
    db, ownerId: "mina-admin", accountId: "new-account-id", enabled: true, now: now + 1
  });
  assert.equal(enabled.updated, true);
  const reconnected = await upsertSocialAccountConnection({
    db, ownerId: "mina-admin", provider: "instagram",
    providerAccountId: "17840000000000000", tokenConnectionId: "vault-2", now: now + 2, cryptoApi
  });
  assert.equal(reconnected.tokenConnectionId, "vault-2");
  assert.equal(reconnected.enabled, true);
});


test("allows an authenticated owner to claim legacy unowned account metadata once", async () => {
  const db = memoryDb();
  db.accounts.set("instagram:17840000000000000", {
    id: "legacy-account-id", platform: "instagram",
    provider_account_id: "17840000000000000", owner_id: "",
    connected: 1, enabled: 0, created_at: 50, updated_at: 50
  });
  const account = await upsertSocialAccountConnection({
    db, ownerId: "mina-admin", provider: "instagram",
    providerAccountId: "17840000000000000",
    tokenConnectionId: "vault-connection-1", now, cryptoApi
  });
  assert.equal(account.id, "legacy-account-id");
  assert.equal(db.accounts.get("instagram:17840000000000000").owner_id, "mina-admin");
});

test("prevents another admin from claiming the same provider account", async () => {
  const db = memoryDb();
  await upsertSocialAccountConnection({
    db, ownerId: "mina-admin", provider: "instagram",
    providerAccountId: "17840000000000000", tokenConnectionId: "vault-1", now, cryptoApi
  });
  await assert.rejects(
    upsertSocialAccountConnection({
      db, ownerId: "other-admin", provider: "instagram",
      providerAccountId: "17840000000000000", tokenConnectionId: "vault-2", now, cryptoApi
    }),
    /social_account_owned_by_another_admin/
  );
});

test("lists only owner accounts and requires explicit enablement before publishing", async () => {
  const db = memoryDb();
  await upsertSocialAccountConnection({
    db, ownerId: "mina-admin", provider: "instagram",
    providerAccountId: "17840000000000000", tokenConnectionId: "vault-1", now, cryptoApi
  });
  const listed = await listSocialAccounts({ db, ownerId: "mina-admin" });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].enabled, false);
  assert.equal(await getSocialAccountForPublishing({
    db, ownerId: "mina-admin", accountId: listed[0].id
  }), null);
  const enabled = await setSocialAccountEnabled({
    db, ownerId: "mina-admin", accountId: listed[0].id, enabled: true, now
  });
  assert.equal(enabled.updated, true);
  const ready = await getSocialAccountForPublishing({
    db, ownerId: "mina-admin", accountId: listed[0].id
  });
  assert.equal(ready.providerAccountId, "17840000000000000");
  assert.equal(ready.enabled, true);
});
