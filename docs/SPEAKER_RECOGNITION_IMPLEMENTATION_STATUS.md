# Speaker recognition implementation status (19/30)

## What this change implements

- A small, dependency-free matching core in `speaker-recognition.js`.
- Cosine similarity for a model-produced embedding and two enrolled profile embeddings.
- A strict abstention policy: it returns `unknown` unless both Baba and Anne have separately granted consent, both profiles are enrolled, the audio-quality gate passes, and explicitly calibrated similarity and separation thresholds are supplied.
- Invalid vectors, zero vectors, dimension mismatches, low scores, and ambiguous scores return `unknown`.

## What this change deliberately does not implement

- It does not capture microphone audio, extract speaker embeddings, enroll either person, or persist biometric data.
- It is not a voice recognizer by itself. A compatible on-device speaker-embedding model and its verified preprocessing are still required.
- It does not infer identity from spoken names, transcript text, or the Mina/Baba/Anne role words.
- It is not an authentication or authorization factor.
- No default similarity thresholds are shipped: thresholds must be calibrated against consented target-device samples and false-accept / false-reject measurements before use.

The matching helper is a code foundation only. It is not connected to `voice.js` and cannot currently identify a live caller.

## Model investigation

The upstream SpeechBrain ECAPA-TDNN speaker-verification model is listed under Apache-2.0 and expects speaker-verification inputs; an ONNX re-export documents an approximately 80 MiB model artifact. This is a candidate, not an adopted dependency. A browser ONNX Runtime path is technically possible, but Android memory, cold-start time, CPU/WebGPU compatibility, preprocessing parity, Turkish speech performance, and real-world FAR/FRR must be measured before selecting it.

Candidate references:
- https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb
- https://huggingface.co/astrolabos/ecapa-tdnn
- https://onnxruntime.ai/docs/get-started/with-javascript/web.html

## Required next gates

1. Select and pin a model, exact weight revision, license, checksum, and matching preprocessing implementation.
2. Build explicit per-person consent and enrollment UX; no profile is created without a separate affirmative action from each speaker.
3. Keep raw audio transient and local. Keep embeddings in session memory for the prototype; persistent encrypted storage requires a separate privacy/security review and delete/revoke implementation.
4. Measure FAR/FRR separately on Android and desktop with consented, representative samples, including noise, TV/radio, replay, short utterances, whispering, and overlapping speech.
5. Verify that revoke/delete immediately disables matching and clears all derived profile material.
6. Integrate only after unknown/ambiguous behavior and all tests pass.

## Safety

A speaker match only chooses a conversational role. It must never grant admin access, authorize sensitive actions, or override account authentication. If the model, audio, consent state, or calibration is uncertain, the result remains `unknown`.
