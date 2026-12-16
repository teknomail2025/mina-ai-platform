import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeObjectDetections,
  normalizeOcrResult,
  compareImageObservations,
  fuseAudioVisionContext,
  VISION_PERCEPTION_LIMITS
} from "../src/vision-perception.mjs";

test("object detections accept only bounded labels, confidence and normalized boxes", () => {
  const result = normalizeObjectDetections([
    { label: " Kedi ", confidence: 0.98, box: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 } },
    { label: "invalid-confidence", confidence: 1.1, box: { x: 0, y: 0, width: 0.2, height: 0.2 } },
    { label: "outside", confidence: 0.9, box: { x: 0.9, y: 0.9, width: 0.2, height: 0.2 } },
    { label: "no-box", confidence: 0.9 }
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].label, "Kedi");
  assert.equal(result[0].confidence, 0.98);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result[0].box));
});

test("object detection count is capped and invalid inputs are harmless", () => {
  const many = Array.from({ length: 150 }, (_, index) => ({
    label: "object-" + index,
    confidence: 0.5,
    box: { x: 0, y: 0, width: 0.1, height: 0.1 }
  }));
  assert.equal(normalizeObjectDetections(many).length, VISION_PERCEPTION_LIMITS.maxDetections);
  assert.deepEqual(normalizeObjectDetections("not-an-array"), []);
  assert.equal(normalizeObjectDetections(many, { limit: 2 }).length, 2);
  assert.deepEqual(normalizeObjectDetections(many, null).length, 100);
  assert.deepEqual(normalizeObjectDetections(many, { limit: 0 }), []);
});

test("OCR text is bounded and cleaned", () => {
  const result = normalizeOcrResult({
    blocks: [{ text: "Merhaba\u0000 dünya" }, "İkinci satır"],
    confidence: 0.91
  });
  assert.equal(result.text, "Merhaba dünya\nİkinci satır");
  assert.equal(result.confidence, 0.91);
  assert.equal(result.blocks.length, 2);
  assert.equal(normalizeOcrResult(null).text, "");
  assert.equal(normalizeOcrResult({ text: "x".repeat(25_000) }).text.length, 20_000);
});

test("multiple image observations report shared and per-image differences", () => {
  const result = compareImageObservations([
    { id: "before", objects: ["Kedi", "Masa"], text: "Açık\nKapı" },
    { id: "after", objects: ["kedi", "Sandalye"], text: "Açık\nPencere" }
  ]);
  assert.equal(result.status, "compared");
  assert.deepEqual(result.sharedObjects, ["kedi"]);
  assert.deepEqual(result.uniqueObjects.before, ["masa"]);
  assert.deepEqual(result.uniqueObjects.after, ["sandalye"]);
  assert.deepEqual(result.sharedText, ["açık"]);
  assert.deepEqual(result.uniqueText.before, ["kapı"]);
  assert.deepEqual(result.uniqueText.after, ["pencere"]);
});

test("image comparison refuses fewer than two or more than eight inputs", () => {
  assert.equal(compareImageObservations([{ id: "one" }]).status, "insufficient-images");
  assert.equal(compareImageObservations(Array.from({ length: 9 }, (_, id) => ({ id }))).status, "insufficient-images");
});

test("audio and image context requires explicit user action and consent", () => {
  assert.equal(fuseAudioVisionContext({}).reason, "explicit-user-action-required");
  assert.equal(fuseAudioVisionContext({ userInitiated: true, audio: {}, vision: {} }).reason, "audio-consent-required");
  assert.equal(fuseAudioVisionContext({
    userInitiated: true,
    audio: { consentGranted: true },
    vision: {}
  }).reason, "image-consent-required");
});

test("audio and image context combines supplied evidence without identity or emotion inference", () => {
  const result = fuseAudioVisionContext({
    userInitiated: true,
    audio: { consentGranted: true, transcript: "Masada ne var?" },
    vision: {
      consentGranted: true,
      text: "Kahve",
      objects: [{ label: "Fincan", confidence: 0.95, box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } }]
    }
  });
  assert.equal(result.status, "ready");
  assert.equal(result.audioTranscript, "Masada ne var?");
  assert.equal(result.visibleText, "Kahve");
  assert.equal(result.objects[0].label, "Fincan");
  assert.equal(result.speakerIdentity, "not-inferred");
  assert.equal(result.emotionalState, "not-inferred");
  assert.equal(result.persistence, "not-requested");
});

test("empty multimodal evidence remains explicitly empty", () => {
  const result = fuseAudioVisionContext({
    userInitiated: true,
    audio: { consentGranted: true, transcript: "" },
    vision: { consentGranted: true, text: "", objects: [] }
  });
  assert.equal(result.status, "empty");
});
