# Turkish-first live voice quality

## Runtime behavior

The authenticated `/api/live-token` endpoint adds a dedicated Turkish live-voice instruction to the existing Mina system prompt. It requires:

- Natural, clear Turkey Turkish as the default spoken language.
- Correct handling of Turkish-specific letters and sounds.
- Short, conversational phrasing without robotic repetition or excessive formality.
- Natural pauses and readable pronunciation of numbers, dates, times, and abbreviations.
- Short everyday spoken turns (usually 1–3 sentences / roughly 20–60 words).
- Longer explanations split into conversational segments, normally avoiding uninterrupted turns beyond 80 words or about 40 seconds.
- Brief pauses at sentence boundaries, slightly clearer pauses between ideas, and no filler speech to occupy the user's silence.
- Yielding the floor to Baba between longer segments rather than reading long lists in one breath.
- Preservation of proper names and technical terms where appropriate.
- Immediate listening when Baba interrupts.
- No changes to Mina's identity, safety rules, or factual obligations.

The existing Gemini voice selection and ephemeral-token lifecycle are intentionally unchanged. A voice name alone does not prove that pronunciation or perceived voice quality is better. These instructions guide response length and turn-taking; they do not provide a hard real-time speech-rate control. Google's current Live API guidance notes that prompt requests to speak faster or slower do not reliably change synthesized speaking rate. Its documented mitigation for long-turn acceleration is to keep spoken segments below 100 words / 50 seconds and use conversational turn-taking. Custom reference-voice pacing is a separate feature with limited availability, so this change deliberately does not assume access to it.

## Automated validation

The live-token endpoint test asserts that the generated provider setup contains the Turkish voice-quality, short-turn, natural-pause, and conversational-yielding contract. This guards against accidentally removing the instructions in later changes.

## Real-device acceptance (still required)

Mock tests cannot evaluate actual pronunciation, latency, microphone quality, or whether a voice sounds natural. Before considering this item fully complete, test on the target Android device and browser/app with a Turkish phrase set covering:

- Turkish-specific letters and common names.
- Numbers, dates, times, currency, and abbreviations.
- Short and long sentences, questions, and emotional nuance.
- English product names embedded in Turkish sentences.
- Interrupting Mina while she speaks.
- Background noise, echo cancellation, mute/unmute, and reconnect behavior.

Record only consented test observations; do not retain raw microphone audio by default. Compare intelligibility and naturalness with the previous configuration. If the selected provider voice does not meet expectations, evaluate alternatives only after checking provider-supported voice names and compatibility.

## Scope and safety

No production voice settings, API keys, quotas, microphone permissions, or deployments are changed by this PR. This is a prompt-level quality improvement plus a regression test. Physical device testing and provider voice comparison remain pending.

## Pacing limitation

Prompt-level pacing instructions can reduce overly long answers and encourage natural turn-taking, but they cannot guarantee a fixed words-per-minute rate or exact pause duration. The actual voice cadence must be evaluated on the target Android device. Do not change VAD silence thresholds merely to slow Mina down: those thresholds control when Baba's utterance is considered finished, and overly short thresholds can cut off natural pauses in Baba's speech.
