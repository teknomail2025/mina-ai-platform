# Live voice interruption and playback stop

## Current behavior

Mina's Gemini Live session streams microphone PCM continuously while the session is active. The provider's server-side voice activity detection reports an interruption through `serverContent.interrupted` when the user begins speaking over Mina.

On that event, the browser must immediately:
1. Remove all queued playback nodes from the active queue.
2. Stop and disconnect each queued audio source, including audio scheduled to start in the future.
3. Reset the playback schedule so a later assistant response does not inherit the interrupted response's playback time.
4. Update the UI to indicate that Mina has stopped and is listening.

The microphone stream and authenticated Live session remain active; interruption does not create a new token, restart the socket, or reset the usage quota.

## Regression coverage

The Worker test suite checks that the Live voice source retains server interruption handling, clears the playback queue, stops and disconnects each queued source, and continues sending microphone audio for server-side activity detection.

These source-contract tests guard the intended wiring but are not a browser audio simulation.

## Device acceptance required

On a real supported browser/device, start a Live session and interrupt Mina several times:
- Speak while Mina is actively audible.
- Speak while audio chunks are scheduled but not yet played.
- Interrupt with a short phrase, then with a longer sentence.
- Confirm the old response stops promptly and Mina responds to the new utterance.
- Confirm no old audio resumes, no microphone remains active after ending the session, and mute/end controls still work.
- Repeat with echo cancellation and noise suppression enabled, in a quiet room and with moderate background noise.

Record only consented test observations. Do not store raw microphone recordings by default.

## Scope

No credentials, production settings, microphone permissions, quota limits, or deployment settings are changed. Provider-side VAD timing and real-device interruption latency remain to be measured.
