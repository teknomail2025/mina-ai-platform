import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { importUserDataKey, generateUserDataKey } from "../src/user-data-encryption.mjs";
import { createSocialOAuthTransaction } from "../src/social-oauth-security.mjs";
import {
  persistSocialOAuthTransaction, consumeSocialOAuthTransaction, cleanupSocialOAuthTransactions
} from "../src/social-oauth-store.mjs";

class MemoryD1 {
  constructor() { this.rows = new Map(); }
  prepare(sql) {
    const db = this;
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async run() {
        assert.match(sql, /^INSERT INTO mina_social_oauth_transactions/);
        const [stateHash, sessionJti, provider, encrypted, createdAt, expiresAt] = values;
        if (db.rows.has(stateHash)) throw new Error("duplicate_state");
        db.rows.set(stateHash, { state_hash: stateHash, session_jti: sessionJti, provider,
          encrypted_payload_json: encrypted, created_at: createdAt, expires_at: expiresAt, consumed_at: null });
        return { meta: { changes: 1 } };
      },
      async first() {
        assert.match(sql, /^UPDATE mina_social_oauth_transactions/);
        const [now, stateHash, sessionJti, provider, expires] = values;
        const row = db.rows.get(stateHash);
        if (!row || row.session_jti !== sessionJti || row.provider !== provider
          || row.consumed_at !== null || row.expires_at <= expires) return null;
        row.consumed_at = now;
        return { encrypted_payload_json: row.encrypted_payload_json,
          created_at: row.created_at, expires_at: row.expires_at };
      }
    };
  }
}

test("persists encrypted PKCE data and atomically consumes it once for its session/provider", async () => {
  const db = new MemoryD1();
  const encryptionKey = await importUserDataKey(generateUserDataKey(webcrypto), webcrypto);
  const now = 1_800_000_000_000;
  const transaction = await createSocialOAuthTransaction({ cryptoApi: webcrypto, now });
  await persistSocialOAuthTransaction({ db, transaction, sessionJti: "session-1", provider: "x", encryptionKey, cryptoApi: webcrypto, now });
  const stored = [...db.rows.values()][0];
  assert.equal(stored.session_jti, "session-1");
  assert.equal(stored.provider, "x");
  assert.equal(stored.encrypted_payload_json.includes(transaction.codeVerifier), false);
  assert.equal(stored.state_hash.includes(transaction.state), false);

  const wrongSession = await consumeSocialOAuthTransaction({ db, returnedState: transaction.state, sessionJti: "session-2", provider: "x", encryptionKey, cryptoApi: webcrypto, now: now + 100 });
  assert.equal(wrongSession.consumed, false);

  const consumed = await consumeSocialOAuthTransaction({ db, returnedState: transaction.state, sessionJti: "session-1", provider: "x", encryptionKey, cryptoApi: webcrypto, now: now + 100 });
  assert.equal(consumed.consumed, true);
  assert.equal(consumed.transaction.codeVerifier, transaction.codeVerifier);

  const replay = await consumeSocialOAuthTransaction({ db, returnedState: transaction.state, sessionJti: "session-1", provider: "x", encryptionKey, cryptoApi: webcrypto, now: now + 200 });
  assert.equal(replay.consumed, false);
});

test("rejects provider mismatch, expired transactions and missing encryption keys", async () => {
  const db = new MemoryD1();
  const encryptionKey = await importUserDataKey(generateUserDataKey(webcrypto), webcrypto);
  const now = 1_800_000_000_000;
  const transaction = await createSocialOAuthTransaction({ cryptoApi: webcrypto, now });
  await persistSocialOAuthTransaction({ db, transaction, sessionJti: "session-1", provider: "reddit", encryptionKey, cryptoApi: webcrypto, now });
  const wrongProvider = await consumeSocialOAuthTransaction({ db, returnedState: transaction.state, sessionJti: "session-1", provider: "facebook", encryptionKey, cryptoApi: webcrypto, now: now + 100 });
  assert.equal(wrongProvider.consumed, false);
  const expired = await consumeSocialOAuthTransaction({ db, returnedState: transaction.state, sessionJti: "session-1", provider: "reddit", encryptionKey, cryptoApi: webcrypto, now: transaction.expiresAt + 1 });
  assert.equal(expired.consumed, false);
  await assert.rejects(persistSocialOAuthTransaction({ db, transaction, sessionJti: "session-2", provider: "x", encryptionKey: null, cryptoApi: webcrypto, now }), /oauth_transaction_storage_unavailable/);
});

test("cleanup removes expired and old consumed rows", async () => {
  const db = new MemoryD1();
  db.prepare = (sql) => ({ bind: (...values) => ({ run: async () => {
    assert.match(sql, /^DELETE FROM mina_social_oauth_transactions/);
    assert.deepEqual(values, [1000, 1000 - 24 * 60 * 60 * 1000]);
    return { meta: { changes: 2 } };
  } }) });
  assert.equal(await cleanupSocialOAuthTransactions(db, 1000), 2);
});
