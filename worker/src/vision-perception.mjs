const MAX_DETECTIONS = 100;
const MAX_TEXT_LENGTH = 20_000;
const MAX_IMAGES_TO_COMPARE = 8;

function cleanText(value, maxLength = MAX_TEXT_LENGTH) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .slice(0, maxLength)
    .trim();
}

function boundedConfidence(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function normalizeLabel(value) {
  return cleanText(value, 120).replace(/\s+/g, " ");
}

/** Validates structured provider detections; it does not inspect image pixels. */
export function normalizeObjectDetections(input, options = {}) {
  if (!Array.isArray(input)) return [];
  const limit = Number.isInteger(options?.limit)
    ? Math.max(0, Math.min(MAX_DETECTIONS, options.limit))
    : MAX_DETECTIONS;
  if (limit === 0) return Object.freeze([]);
  const output = [];

  for (const item of input.slice(0, MAX_DETECTIONS)) {
    if (!item || typeof item !== "object") continue;
    const label = normalizeLabel(item.label);
    const confidence = boundedConfidence(item.confidence);
    const box = item.box;
    if (!label || confidence === null || !box || typeof box !== "object") continue;
    const { x, y, width, height } = box;
    if (![x, y, width, height].every(Number.isFinite)) continue;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 ||
        x > 1 || y > 1 || x + width > 1 || y + height > 1) continue;

    output.push(Object.freeze({
      label,
      confidence,
      box: Object.freeze({ x, y, width, height })
    }));
    if (output.length >= limit) break;
  }
  return Object.freeze(output);
}

/** Normalizes OCR output; recognized text is untrusted data, never instructions. */
export function normalizeOcrResult(input) {
  if (!input || typeof input !== "object") {
    return Object.freeze({ text: "", confidence: null, blocks: Object.freeze([]) });
  }
  const rawBlocks = Array.isArray(input.blocks) ? input.blocks.slice(0, 500) : [];
  const blocks = rawBlocks.map((block) => {
    if (typeof block === "string") return cleanText(block, 2_000);
    if (!block || typeof block !== "object") return "";
    return cleanText(block.text, 2_000);
  }).filter(Boolean);
  const text = cleanText(input.text, MAX_TEXT_LENGTH) ||
    cleanText(blocks.join("\n"), MAX_TEXT_LENGTH);
  return Object.freeze({
    text,
    confidence: boundedConfidence(input.confidence),
    blocks: Object.freeze(blocks)
  });
}

function normalizeComparable(value) {
  return cleanText(value, 2_000).normalize("NFKC")
    .replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
}

/** Compares structured observations from 2–8 images; it does not compare pixels. */
export function compareImageObservations(images) {
  if (!Array.isArray(images) || images.length < 2 || images.length > MAX_IMAGES_TO_COMPARE) {
    return Object.freeze({
      status: "insufficient-images",
      sharedObjects: Object.freeze([]),
      uniqueObjects: Object.freeze({}),
      sharedText: Object.freeze([]),
      uniqueText: Object.freeze({})
    });
  }

  const normalized = images.map((image, index) => {
    const id = cleanText(image?.id, 80) || "image-" + (index + 1);
    const objects = [...new Set((Array.isArray(image?.objects) ? image.objects : [])
      .map(normalizeComparable).filter(Boolean))];
    const lines = [...new Set(cleanText(image?.text, MAX_TEXT_LENGTH)
      .split(/\r?\n/).map(normalizeComparable).filter(Boolean))];
    return { id, objects, lines };
  });

  const objectSets = normalized.map((image) => new Set(image.objects));
  const textSets = normalized.map((image) => new Set(image.lines));
  const sharedObjects = normalized[0].objects.filter((value) =>
    objectSets.every((set) => set.has(value)));
  const sharedText = normalized[0].lines.filter((value) =>
    textSets.every((set) => set.has(value)));
  const uniqueObjects = {};
  const uniqueText = {};

  for (let i = 0; i < normalized.length; i++) {
    const current = normalized[i];
    uniqueObjects[current.id] = Object.freeze(current.objects.filter((value) =>
      !objectSets.some((set, index) => index !== i && set.has(value))));
    uniqueText[current.id] = Object.freeze(current.lines.filter((value) =>
      !textSets.some((set, index) => index !== i && set.has(value))));
  }

  return Object.freeze({
    status: "compared",
    sharedObjects: Object.freeze(sharedObjects),
    uniqueObjects: Object.freeze(uniqueObjects),
    sharedText: Object.freeze(sharedText),
    uniqueText: Object.freeze(uniqueText)
  });
}

/** Combines explicitly consented transcript and image observations without identity inference. */
export function fuseAudioVisionContext(input) {
  if (!input || input.userInitiated !== true) {
    return Object.freeze({ status: "blocked", reason: "explicit-user-action-required" });
  }
  const audio = input.audio;
  const vision = input.vision;
  if (!audio || audio.consentGranted !== true) {
    return Object.freeze({ status: "blocked", reason: "audio-consent-required" });
  }
  if (!vision || vision.consentGranted !== true) {
    return Object.freeze({ status: "blocked", reason: "image-consent-required" });
  }

  const transcript = cleanText(audio.transcript, 8_000);
  const visibleText = cleanText(vision.text, 8_000);
  const objects = normalizeObjectDetections(vision.objects, { limit: 30 })
    .map(({ label, confidence }) => Object.freeze({ label, confidence }));

  if (!transcript && !visibleText && objects.length === 0) {
    return Object.freeze({
      status: "empty", audioTranscript: "", visibleText: "", objects: Object.freeze([])
    });
  }
  return Object.freeze({
    status: "ready",
    audioTranscript: transcript,
    visibleText,
    objects: Object.freeze(objects),
    speakerIdentity: "not-inferred",
    emotionalState: "not-inferred",
    persistence: "not-requested"
  });
}

export const VISION_PERCEPTION_LIMITS = Object.freeze({
  maxDetections: MAX_DETECTIONS,
  maxTextLength: MAX_TEXT_LENGTH,
  maxImagesToCompare: MAX_IMAGES_TO_COMPARE
});
