const test = require("node:test");
const assert = require("node:assert/strict");
const { cosineSimilarity, identifyConsentedSpeaker } = require("../../speaker-recognition.js");

const thresholds = { minimumSimilarity: 0.8, minimumMargin: 0.15 };
const profiles = {
  baba: { consentGranted: true, enrolled: true, embedding: [1, 0, 0] },
  anne: { consentGranted: true, enrolled: true, embedding: [0, 1, 0] }
};
const identify = (sample, overrides = {}) => identifyConsentedSpeaker(sample, profiles, {
  audioQualityOk: true,
  thresholds,
  ...overrides
});

test("cosine similarity handles identical, orthogonal, and invalid vectors", () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1], [1, 0]), null);
  assert.equal(cosineSimilarity([0, 0], [1, 0]), null);
  assert.equal(cosineSimilarity([NaN], [1]), null);
});

test("high-confidence consented sample matches Baba", () => {
  assert.equal(identify([1, 0, 0]).speaker, "baba");
});

test("high-confidence consented sample matches Anne", () => {
  assert.equal(identify([0, 1, 0]).speaker, "anne");
});

test("unknown is returned when either profile is missing", () => {
  const result = identifyConsentedSpeaker([1, 0, 0], { baba: profiles.baba }, {
    audioQualityOk: true, thresholds
  });
  assert.equal(result.speaker, "unknown");
  assert.equal(result.reason, "both-profiles-required");
});

test("unknown is returned unless both speakers explicitly consented", () => {
  const noConsent = { ...profiles, anne: { ...profiles.anne, consentGranted: false } };
  const result = identifyConsentedSpeaker([1, 0, 0], noConsent, {
    audioQualityOk: true, thresholds
  });
  assert.equal(result.speaker, "unknown");
  assert.equal(result.reason, "explicit-consent-required");
});

test("unknown is returned when enrollment is incomplete", () => {
  const incomplete = { ...profiles, anne: { ...profiles.anne, enrolled: false } };
  const result = identifyConsentedSpeaker([1, 0, 0], incomplete, {
    audioQualityOk: true, thresholds
  });
  assert.equal(result.speaker, "unknown");
  assert.equal(result.reason, "both-profiles-must-be-enrolled");
});

test("unknown is returned for poor audio quality", () => {
  const result = identify([1, 0, 0], { audioQualityOk: false });
  assert.equal(result.speaker, "unknown");
  assert.equal(result.reason, "audio-quality-not-approved");
});

test("unknown is returned until thresholds are calibrated", () => {
  const result = identifyConsentedSpeaker([1, 0, 0], profiles, { audioQualityOk: true });
  assert.equal(result.speaker, "unknown");
  assert.equal(result.reason, "thresholds-not-calibrated");
});

test("unknown is returned for a low-confidence match", () => {
  const result = identify([0, 0, 1]);
  assert.equal(result.speaker, "unknown");
  assert.equal(result.reason, "below-match-threshold");
});

test("unknown is returned when both profile scores are too close", () => {
  const diagonal = Math.sqrt(0.5);
  const result = identifyConsentedSpeaker([diagonal, diagonal, 0], profiles, {
    audioQualityOk: true,
    thresholds: { minimumSimilarity: 0.65, minimumMargin: 0.1 }
  });
  assert.equal(result.speaker, "unknown");
  assert.equal(result.reason, "ambiguous-match");
});

test("invalid profile embeddings never produce a speaker identity", () => {
  const invalid = { ...profiles, anne: { ...profiles.anne, embedding: [0, 0, 0] } };
  const result = identifyConsentedSpeaker([1, 0, 0], invalid, {
    audioQualityOk: true, thresholds
  });
  assert.equal(result.speaker, "unknown");
  assert.equal(result.reason, "invalid-profile-embedding");
});
