/* Privacy-first speaker match core. This module does not capture, store, or infer voice embeddings. */
(function attachMinaSpeakerRecognition(root) {
  "use strict";

  function toVector(value) {
    if (!Array.isArray(value) && !ArrayBuffer.isView(value)) return null;
    const vector = Array.from(value);
    if (vector.length === 0 || !vector.every(Number.isFinite)) return null;
    let normSquared = 0;
    for (const item of vector) normSquared += item * item;
    return normSquared > 0 ? { values: vector, norm: Math.sqrt(normSquared) } : null;
  }

  function cosineSimilarity(left, right) {
    const a = toVector(left);
    const b = toVector(right);
    if (!a || !b || a.values.length !== b.values.length) return null;
    let dot = 0;
    for (let i = 0; i < a.values.length; i++) dot += a.values[i] * b.values[i];
    return dot / (a.norm * b.norm);
  }

  function unknown(reason) {
    return Object.freeze({ speaker: "unknown", reason });
  }

  function identifyConsentedSpeaker(sampleEmbedding, profiles, options = {}) {
    if (options.audioQualityOk !== true) return unknown("audio-quality-not-approved");

    const thresholds = options.thresholds;
    if (!thresholds ||
        !Number.isFinite(thresholds.minimumSimilarity) ||
        thresholds.minimumSimilarity < -1 ||
        thresholds.minimumSimilarity > 1 ||
        !Number.isFinite(thresholds.minimumMargin) ||
        thresholds.minimumMargin < 0 ||
        thresholds.minimumMargin > 2) {
      return unknown("thresholds-not-calibrated");
    }

    const sample = toVector(sampleEmbedding);
    if (!sample) return unknown("invalid-sample-embedding");

    if (!profiles || typeof profiles !== "object") return unknown("profiles-unavailable");
    const baba = profiles.baba;
    const anne = profiles.anne;
    if (!baba || !anne) return unknown("both-profiles-required");
    if (baba.consentGranted !== true || anne.consentGranted !== true) {
      return unknown("explicit-consent-required");
    }
    if (baba.enrolled !== true || anne.enrolled !== true) {
      return unknown("both-profiles-must-be-enrolled");
    }

    const babaScore = cosineSimilarity(sample.values, baba.embedding);
    const anneScore = cosineSimilarity(sample.values, anne.embedding);
    if (babaScore === null || anneScore === null) return unknown("invalid-profile-embedding");

    const babaWins = babaScore > anneScore;
    const best = babaWins ? babaScore : anneScore;
    const margin = Math.abs(babaScore - anneScore);
    if (best < thresholds.minimumSimilarity) return unknown("below-match-threshold");
    if (margin < thresholds.minimumMargin) return unknown("ambiguous-match");

    return Object.freeze({
      speaker: babaWins ? "baba" : "anne",
      reason: "consented-profile-match",
      similarity: best,
      margin
    });
  }

  const api = Object.freeze({ cosineSimilarity, identifyConsentedSpeaker });
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MinaSpeakerRecognition = api;
})(typeof globalThis === "object" ? globalThis : this);
