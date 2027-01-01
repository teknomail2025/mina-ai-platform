import test from "node:test";
import assert from "node:assert/strict";
import { handleSocialAccountRequest } from "../src/social-account-routes.mjs";

const accountId = "123e4567-e89b-42d3-a456-426614174000";
function setup({ tokenConnectionId = "223e4567-e89b-42d3-a456-426614174000", failRevoke = false } = {}) {
  const state = { connected: true, enabled: true, tokenConnectionId, revoked: false };
  const db = { prepare(sql) { return { bind(...args) { return {
    first: async () => {
      if (sql.startsWith("UPDATE mina_social_accounts SET connected = 0")) {
        if (!state.connected) return null;
        state.connected = false; state.enabled = false;
        return { token_connection_id: state.tokenConnectionId };
      }
      if (sql.startsWith("SELECT token_connection_id FROM mina_social_accounts")) {
        return state.connected ? null : { token_connection_id: state.tokenConnectionId };
      }
      return null;
    },
    run: async () => {
      if (sql.startsWith("UPDATE mina_social_token_vault SET status = 'revoked'")) {
        if (failRevoke) throw new Error("vault unavailable");
        state.revoked = true;
        return { meta: { changes: 1 } };
      }
      if (sql.startsWith("UPDATE mina_social_accounts SET token_connection_id = NULL")) {
        state.tokenConnectionId = null;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
  }; } }; } };
  return { state, db };
}
function args(db, method = "DELETE") {
  const url = new URL("https://mina.example/api/social/accounts/" + accountId);
  return { request: new Request(url, { method }), url, env: { MINA_DB: db }, ownerId: "mina-admin" };
}

test("disconnect disables an account and revokes its encrypted provider token", async () => {
  const { state, db } = setup();
  const result = await handleSocialAccountRequest(args(db));
  assert.equal(result.status, 200);
  assert.equal(result.body.disconnected, true);
  assert.equal(state.connected, false);
  assert.equal(state.enabled, false);
  assert.equal(state.revoked, true);
  assert.equal(state.tokenConnectionId, null);
});

test("keeps a disconnected account's token link when revocation fails so retry remains possible", async () => {
  const { state, db } = setup({ failRevoke: true });
  const result = await handleSocialAccountRequest(args(db));
  assert.equal(result.status, 503);
  assert.equal(result.body.disconnected, true);
  assert.equal(state.connected, false);
  assert.ok(state.tokenConnectionId);
});

test("disconnect is idempotent for an already disconnected account", async () => {
  const { state, db } = setup();
  state.connected = false;
  const result = await handleSocialAccountRequest(args(db));
  assert.equal(result.status, 200);
  assert.equal(state.revoked, true);
  assert.equal(state.tokenConnectionId, null);
});
