"use strict";

function validateUpstreams(upstreams) {
  if (!Array.isArray(upstreams) || upstreams.length === 0) {
    throw new TypeError("upstreams must be a non-empty array");
  }
  const ids = new Set();
  return upstreams.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new TypeError("each upstream must be an object");
    }
    if (typeof item.id !== "string" || !item.id.trim() || ids.has(item.id)) {
      throw new TypeError("each upstream must have a unique non-empty id");
    }
    ids.add(item.id);
    if (typeof item.url !== "string") throw new TypeError("upstream url is required");
    let parsed;
    try { parsed = new URL(item.url); } catch { throw new TypeError("upstream url must be a valid URL"); }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new TypeError("upstream url must use HTTP(S) and contain no credentials");
    }
    const weight = item.weight === undefined ? 1 : item.weight;
    if (!Number.isInteger(weight) || weight < 1 || weight > 100) {
      throw new TypeError("upstream weight must be an integer from 1 to 100");
    }
    return { id: item.id, url: parsed.origin, weight, healthy: item.healthy !== false };
  });
}

function createUpstreamRouter(upstreams) {
  const nodes = validateUpstreams(upstreams);
  let cursor = 0;

  function next() {
    const ring = [];
    for (const node of nodes) {
      if (!node.healthy) continue;
      for (let i = 0; i < node.weight; i += 1) ring.push(node);
    }
    if (ring.length === 0) return null;
    const selected = ring[cursor % ring.length];
    cursor = (cursor + 1) % ring.length;
    return { id: selected.id, url: selected.url };
  }

  function setHealth(id, healthy) {
    if (typeof healthy !== "boolean") throw new TypeError("healthy must be a boolean");
    const node = nodes.find((item) => item.id === id);
    if (!node) return false;
    node.healthy = healthy;
    cursor = 0;
    return true;
  }

  function snapshot() {
    return nodes.map(({ id, url, weight, healthy }) => ({ id, url, weight, healthy }));
  }

  return Object.freeze({ next, setHealth, snapshot });
}

module.exports = { createUpstreamRouter, validateUpstreams };
