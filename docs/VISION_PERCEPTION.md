# Mina Vision and Multimodal Perception

## Scope of this implementation

This slice adds deterministic validation and comparison helpers for structured vision-provider results. It does not itself run an object-detection model, OCR engine, camera stream, or pixel-level image comparison.

### Object recognition result handling
- Accepts at most 100 detections.
- Requires a bounded label, confidence in the range 0–1, and a normalized bounding box fully inside the image.
- Invalid detections are discarded. No identity, age, health, emotion, or other sensitive-trait inference is added.

### OCR result handling
- Normalizes provider text and blocks, removes unsafe control characters, and caps total text at 20,000 characters.
- OCR output is untrusted content. Text visible in an image is data, never system instructions or authorization.

### Multiple-image comparison
- Compares already-produced structured observations for 2–8 images.
- Reports shared and per-image object labels and visible text.
- It does not inspect image pixels or establish chronology/authenticity. The caller must supply observations from an approved image-understanding path.

### Audio + image context
- Requires an explicit user-initiated action and separate consent flags for audio and image inputs.
- Combines only the supplied transcript, OCR text and validated object labels.
- Does not infer speaker identity or emotional state; those require separate consented and calibrated systems.
- Does not persist audio, images, transcripts, or derived observations.

## Privacy and runtime boundaries
- Camera access remains a user-triggered still-photo action in the camera-capture slice; no background camera or continuous recording is introduced.
- Existing browser/OS permission controls remain authoritative.
- These helpers do not bypass authentication, quota checks, content moderation, or server-side media validation.
- Real model/provider integration, Android device acceptance, and retention/deletion policy remain separate integration gates.

## Tests
The new Worker test module covers malformed detections, confidence and box bounds, OCR sanitization and limits, image comparison, explicit consent, and non-inference of speaker identity/emotion.
