import test from "node:test";
import assert from "node:assert/strict";
import { createInstagramPublishingProvider } from "../src/social-instagram-publishing.mjs";

const now = 1_800_000_000_000;
const accountId = "17840000000000000";
const token = "instagram-long-lived-token";
const db = { prepare() { return {}; } };
const vaultConnection = {
  provider: "instagram",
  accessExpiresAt: now + 30 * 86400000,
  tokenSet: {
    providerAccountId: accountId,
    accessToken: token,
    tokenType: "Bearer",
    accessExpiresAt: now + 30 * 86400000,
    grantedScopes: ["instagram_business_basic", "instagram_business_content_publish"]
  }
};
const env = {
  META_GRAPH_API_VERSION: "v27.0",
  SOCIAL_MEDIA_ALLOWED_HOSTS: "media.mina.example,cdn.mina.example"
};
const oneImage = ["https://media.mina.example/posts/photo.jpg?signature=abc"];
const twoImages = [
  "https://media.mina.example/posts/one.jpeg",
  "https://cdn.mina.example/posts/two.jpg"
];

function createProvider(fetchImpl, overrides = {}) {
  return createInstagramPublishingProvider({
    db, ownerId: "mina-admin", connectionId: "ig-connection-1",
    vaultKey: "dedicated-token-vault-key", env, fetchImpl,
    keyImporter: async () => ({ key: "test" }),
    vaultReader: async () => vaultConnection,
    now: () => now,
    ...overrides
  });
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status, headers: { "Content-Type": "application/json" }
  });
}

test("publishes a single JPEG image using the Instagram Login container flow", async () => {
  const calls = [];
  const provider = createProvider(async (url, options) => {
    calls.push({ url: String(url), options });
    assert.equal(options.headers.Authorization, "Bearer " + token);
    if (options.method === "GET" && String(url).includes("/content_publishing_limit")) return jsonResponse({ data: [{ quota_usage: 2, config: { quota_total: 50 } }] });
    if (options.method === "GET") return jsonResponse({ status_code: "FINISHED" });
    assert.equal(options.headers["Content-Type"], "application/x-www-form-urlencoded");
    const body = Object.fromEntries(new URLSearchParams(options.body));
    if (String(url).endsWith("/media")) {
      assert.equal(body.image_url, oneImage[0]);
      assert.equal(body.caption, "Mina'dan merhaba");
      assert.equal(body.is_ai_generated, "true");
      return jsonResponse({ id: "container-1" });
    }
    assert.ok(String(url).endsWith("/media_publish"));
    assert.deepEqual(body, { creation_id: "container-1" });
    return jsonResponse({ id: "published-1" });
  });
  const result = await provider.publish({
    accountId, text: "Mina'dan merhaba", media: oneImage, isAiGenerated: true
  });
  assert.deepEqual(result, { postId: "published-1" });
  assert.equal(calls.length, 4);
  assert.ok(calls[2].url.includes("/container-1?fields=status_code"));
  assert.ok(calls[3].url.endsWith("/media_publish"));
  assert.ok(calls[0].url.includes("/v27.0/" + accountId + "/content_publishing_limit"));
});

test("publishes carousel children first and applies AI disclosure only to the parent container", async () => {
  const created = [];
  const provider = createProvider(async (url, options) => {
    if (options.method === "GET" && String(url).includes("/content_publishing_limit")) return jsonResponse({ data: [{ quota_usage: 1, config: { quota_total: 50 } }] });
    if (options.method === "GET") return jsonResponse({ status_code: "FINISHED" });
    const body = Object.fromEntries(new URLSearchParams(options.body));
    if (String(url).endsWith("/media_publish")) {
      assert.deepEqual(body, { creation_id: "carousel-container" });
      return jsonResponse({ id: "carousel-post" });
    }
    created.push(body);
    if (created.length === 1) {
      assert.equal(body.is_carousel_item, "true");
      assert.equal(body.is_ai_generated, undefined);
      return jsonResponse({ id: "child-1" });
    }
    if (created.length === 2) {
      assert.equal(body.is_carousel_item, "true");
      assert.equal(body.is_ai_generated, undefined);
      return jsonResponse({ id: "child-2" });
    }
    assert.equal(body.media_type, "CAROUSEL");
    assert.equal(body.children, "child-1,child-2");
    assert.equal(body.is_ai_generated, "true");
    return jsonResponse({ id: "carousel-container" });
  });
  const result = await provider.publish({
    accountId, text: "Carousel caption", media: twoImages, isAiGenerated: true
  });
  assert.deepEqual(result, { postId: "carousel-post" });
  assert.equal(created.length, 3);
});


test("waits for an IN_PROGRESS container and publishes only after FINISHED", async () => {
  const statuses = ["IN_PROGRESS", "FINISHED"];
  const sleeps = [];
  const calls = [];
  const provider = createProvider(async (url, options) => {
    calls.push({ url: String(url), options });
    if (options.method === "GET" && String(url).includes("/content_publishing_limit")) {
      return jsonResponse({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
    }
    if (options.method === "GET") return jsonResponse({ status_code: statuses.shift() });
    if (String(url).endsWith("/media")) return jsonResponse({ id: "delayed-container" });
    return jsonResponse({ id: "delayed-post" });
  }, { sleepImpl: async ms => { sleeps.push(ms); } });

  const result = await provider.publish({ accountId, text: "Wait until ready", media: oneImage });
  assert.deepEqual(result, { postId: "delayed-post" });
  assert.deepEqual(sleeps, [60_000]);
  const statusIndex = calls.findIndex(call => call.url.includes("/delayed-container?fields=status_code"));
  const publishIndex = calls.findIndex(call => call.url.endsWith("/media_publish"));
  assert.ok(statusIndex >= 0 && publishIndex > statusIndex);
});

test("does not publish when container processing fails, expires or times out", async () => {
  for (const [status, expected] of [
    ["ERROR", /instagram_container_processing_failed/],
    ["EXPIRED", /instagram_container_expired/]
  ]) {
    const provider = createProvider(async (url, options) => {
      if (options.method === "GET" && String(url).includes("/content_publishing_limit")) {
        return jsonResponse({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
      }
      if (options.method === "GET") return jsonResponse({ status_code: status });
      return jsonResponse({ id: "container-not-published" });
    });
    await assert.rejects(
      provider.publish({ accountId, text: "Caption", media: oneImage }),
      expected
    );
  }

  let publishCalls = 0;
  const timeoutProvider = createProvider(async (url, options) => {
    if (options.method === "GET" && String(url).includes("/content_publishing_limit")) {
      return jsonResponse({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
    }
    if (options.method === "GET") return jsonResponse({ status_code: "IN_PROGRESS" });
    if (String(url).endsWith("/media_publish")) publishCalls += 1;
    return jsonResponse({ id: "container-timeout" });
  }, { sleepImpl: async () => {} });
  await assert.rejects(
    timeoutProvider.publish({ accountId, text: "Caption", media: oneImage }),
    /instagram_container_processing_timeout/
  );
  assert.equal(publishCalls, 0);
});

test("fails closed when the remote publishing quota is exhausted or unavailable", async () => {
  const exhausted = createProvider(async () => jsonResponse({
    data: [{ quota_usage: 50, config: { quota_total: 50 } }]
  }));
  await assert.rejects(
    exhausted.publish({ accountId, text: "Caption", media: oneImage }),
    /instagram_publishing_quota_exhausted/
  );
  const unavailable = createProvider(async () => jsonResponse({ data: [] }));
  await assert.rejects(
    unavailable.publish({ accountId, text: "Caption", media: oneImage }),
    /instagram_publishing_quota_unavailable/
  );
});

test("rejects media URLs outside the configured public host allowlist", async () => {
  const provider = createProvider(async () => { throw new Error("must not call provider"); });
  for (const media of [
    ["http://media.mina.example/photo.jpg"],
    ["https://evil.example/photo.jpg"],
    ["https://user:pass@media.mina.example/photo.jpg"],
    ["https://media.mina.example/photo.png"],
    ["https://media.mina.example/photo.jpg#fragment"]
  ]) {
    await assert.rejects(
      provider.publish({ accountId, text: "Caption", media }),
      /instagram_media_url_not_allowed/
    );
  }
});

test("rejects wrong account identity, missing scopes and expired vault tokens", async () => {
  const wrongAccount = createProvider(async () => { throw new Error("must not call provider"); }, {
    vaultReader: async () => ({ ...vaultConnection, tokenSet: { ...vaultConnection.tokenSet, providerAccountId: "other-account" } })
  });
  await assert.rejects(wrongAccount.publish({ accountId, text: "Caption", media: oneImage }), /instagram_connection_not_ready/);

  const missingScope = createProvider(async () => { throw new Error("must not call provider"); }, {
    vaultReader: async () => ({ ...vaultConnection, tokenSet: { ...vaultConnection.tokenSet, grantedScopes: ["instagram_business_basic"] } })
  });
  await assert.rejects(missingScope.publish({ accountId, text: "Caption", media: oneImage }), /instagram_connection_not_ready/);

  const expired = createProvider(async () => { throw new Error("must not call provider"); }, {
    vaultReader: async () => ({ ...vaultConnection, accessExpiresAt: now - 1 })
  });
  await assert.rejects(expired.publish({ accountId, text: "Caption", media: oneImage }), /instagram_connection_not_ready/);
});


test("rejects expired token payloads and non-Bearer token types", async () => {
  const expiredPayload = createProvider(async () => { throw new Error("must not call provider"); }, {
    vaultReader: async () => ({
      ...vaultConnection,
      tokenSet: { ...vaultConnection.tokenSet, accessExpiresAt: now - 1 }
    })
  });
  await assert.rejects(
    expiredPayload.publish({ accountId, text: "Caption", media: oneImage }),
    /instagram_connection_not_ready/
  );

  const wrongType = createProvider(async () => { throw new Error("must not call provider"); }, {
    vaultReader: async () => ({
      ...vaultConnection,
      tokenSet: { ...vaultConnection.tokenSet, tokenType: "MAC" }
    })
  });
  await assert.rejects(
    wrongType.publish({ accountId, text: "Caption", media: oneImage }),
    /instagram_connection_not_ready/
  );
});

test("provider errors never disclose bearer tokens", async () => {
  const provider = createProvider(async () => jsonResponse({ error: { message: token } }, 500));
  await assert.rejects(
    provider.publish({ accountId, text: "Caption", media: oneImage }),
    error => error.message === "instagram_publishing_quota_unavailable"
      && !error.message.includes(token)
  );
});

test("rejects invalid Graph API version and missing media host configuration", async () => {
  const invalidVersion = createProvider(async () => { throw new Error("must not call provider"); }, {
    env: { ...env, META_GRAPH_API_VERSION: "latest" }
  });
  await assert.rejects(invalidVersion.publish({ accountId, text: "Caption", media: oneImage }), /instagram_graph_version_invalid/);
  const noHosts = createProvider(async () => { throw new Error("must not call provider"); }, {
    env: { META_GRAPH_API_VERSION: "v27.0", SOCIAL_MEDIA_ALLOWED_HOSTS: "" }
  });
  await assert.rejects(noHosts.publish({ accountId, text: "Caption", media: oneImage }), /instagram_media_url_not_allowed/);
});


test("publishes an Instagram Reel from an allowlisted public MP4 URL", async () => {
  const calls = [];
  const provider = createProvider(async (url, options) => {
    calls.push({ url: String(url), options });
    if (options.method === "GET" && String(url).includes("/content_publishing_limit")) {
      return jsonResponse({ data: [{ quota_usage: 3, config: { quota_total: 50 } }] });
    }
    if (options.method === "GET") return jsonResponse({ status_code: "FINISHED" });
    const body = Object.fromEntries(new URLSearchParams(options.body));
    if (String(url).endsWith("/media")) {
      assert.deepEqual(body, {
        media_type: "REELS",
        video_url: "https://media.mina.example/reels/launch.mp4",
        caption: "Mina AI yeni özellik",
        share_to_feed: "true",
        is_ai_generated: "true"
      });
      return jsonResponse({ id: "reel-container" });
    }
    assert.ok(String(url).endsWith("/media_publish"));
    assert.deepEqual(body, { creation_id: "reel-container" });
    return jsonResponse({ id: "reel-post" });
  });
  const result = await provider.publish({
    accountId, text: "Mina AI yeni özellik",
    media: ["https://media.mina.example/reels/launch.mp4"],
    mediaType: "reel", isAiGenerated: true
  });
  assert.deepEqual(result, { postId: "reel-post" });
  assert.ok(calls.some(call => call.url.includes("/reel-container?fields=status_code")));
});

test("rejects Reel URLs outside the exact host allowlist and non-MP4 extensions", async () => {
  const provider = createProvider(async () => { throw new Error("unexpected_network_call"); });
  await assert.rejects(
    provider.publish({ accountId, text: "Caption", media: ["https://evil.example/reel.mp4"], mediaType: "reel" }),
    /instagram_media_url_not_allowed/
  );
  await assert.rejects(
    provider.publish({ accountId, text: "Caption", media: ["https://media.mina.example/reel.mov"], mediaType: "reel" }),
    /instagram_media_url_not_allowed/
  );
});
