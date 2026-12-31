import test from "node:test";
import assert from "node:assert/strict";
import { handleSocialAccountRequest } from "../src/social-account-routes.mjs";

const accountId = "123e4567-e89b-42d3-a456-426614174000";
function harness() {
  const accounts = [{
    id: accountId, platform: "instagram", provider_account_id: "17840000000000000",
    display_name: null, connected: 1, enabled: 0, token_connection_id: "secret-internal-id",
    created_at: 100, updated_at: 100, owner_id: "mina-admin"
  }];
  const db = {
    prepare(sql) {
      return { bind(...args) {
        return {
          all: async () => ({ results: accounts.filter(a => a.owner_id === args[0]) }),
          first: async () => {
            const [enabled, updatedAt, id, ownerId] = args;
            const row = accounts.find(a => a.id === id && a.owner_id === ownerId && a.connected === 1);
            if (!row) return null;
            row.enabled = enabled;
            row.updated_at = updatedAt;
            return { ...row };
          }
        };
      }};
    }
  };
  return { db, accounts };
}
const readJsonLimited = async request => ({ value: await request.json() });

test("lists connected social accounts without exposing token vault connection IDs", async () => {
  const { db } = harness();
  const result = await handleSocialAccountRequest({
    request: new Request("https://mina.example/api/social/accounts"),
    url: new URL("https://mina.example/api/social/accounts"),
    env: { MINA_DB: db }, ownerId: "mina-admin"
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.accounts.length, 1);
  assert.equal(result.body.accounts[0].enabled, false);
  assert.equal("tokenConnectionId" in result.body.accounts[0], false);
});

test("requires explicit boolean enablement and updates only the authenticated owner's account", async () => {
  const { db, accounts } = harness();
  const request = new Request("https://mina.example/api/social/accounts/" + accountId, {
    method: "PATCH", body: JSON.stringify({ enabled: true })
  });
  const result = await handleSocialAccountRequest({
    request, url: new URL(request.url), env: { MINA_DB: db },
    ownerId: "mina-admin", readJsonLimited
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.account.enabled, true);
  assert.equal(accounts[0].enabled, 1);
  assert.equal("tokenConnectionId" in result.body.account, false);
});

test("rejects malformed updates and does not allow a foreign owner to enable the account", async () => {
  const { db } = harness();
  const invalid = new Request("https://mina.example/api/social/accounts/" + accountId, {
    method: "PATCH", body: JSON.stringify({ enabled: "true" })
  });
  const invalidResult = await handleSocialAccountRequest({
    request: invalid, url: new URL(invalid.url), env: { MINA_DB: db },
    ownerId: "mina-admin", readJsonLimited
  });
  assert.equal(invalidResult.status, 400);

  const foreign = new Request("https://mina.example/api/social/accounts/" + accountId, {
    method: "PATCH", body: JSON.stringify({ enabled: true })
  });
  const foreignResult = await handleSocialAccountRequest({
    request: foreign, url: new URL(foreign.url), env: { MINA_DB: db },
    ownerId: "other-admin", readJsonLimited
  });
  assert.equal(foreignResult.status, 404);
});
