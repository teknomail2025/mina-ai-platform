const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("voice moderation preserves every completed utterance and checks them in order", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: true, disabled: false, textContent: "", text: "", dataset: {},
      handlers: {}, addEventListener(name, callback) { (this.handlers[name] ||= []).push(callback); }
    });
    return elements.get(id);
  };
  let socket;
  const sockets = [];
  let firstModerationResolve;
  let microphoneConstraints;
  let audioContext;
  let processor;
  let playbackNodeCount = 0;
  let microphoneStopped = false;
  const moderationRequests = [];
  const completedVoiceTurns = [];
  const fetch = async (url, options = {}) => {
    if (String(url).endsWith("/api/live-token")) {
      return { ok: true, status: 200, json: async () => ({ token: "ephemeral-test-token", model: "models/gemini-3.8-live" }) };
    }
    if (String(url).endsWith("/api/live-minute")) {
      return { ok: true, status: 200, json: async () => ({ ok: true, usedMinutes: 1, remainingMinutes: 9 }) };
    }
    if (String(url).endsWith("/api/discipline/voice-check")) {
      const payload = JSON.parse(options.body);
      moderationRequests.push(payload.text);
      if (moderationRequests.length === 1) {
        return new Promise(resolve => { firstModerationResolve = () => resolve({ ok: true, status: 200, json: async () => ({ ok: true }) }); });
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error("Unexpected fetch: " + url);
  };
  class FakeWebSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; socket = this; sockets.push(this); }
    send(value) { this.lastSent = value; this.sent.push(value); }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  class FakeAudioContext {
    constructor() { this.sampleRate = 48000; this.currentTime = 0; this.destination = {}; audioContext = this; }
    async resume() {}
    async close() { this.closed = true; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { processor = { connect() {}, disconnect() {}, onaudioprocess: null }; return processor; }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createBuffer(channels, length) { return { duration: length / 24000, getChannelData: () => new Float32Array(length) }; }
    createBufferSource() { playbackNodeCount++; return { connect() {}, start() {}, stop() {} }; }
  }
  const window = { MINA_API_BASE: "https://mina.test", MinaI18n: { t: value => value }, MINA_ADD_VOICE_TURN: (user, assistant) => completedVoiceTurns.push([user, assistant]), WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, addEventListener() {} };
  const document = { getElementById: element };
  const microphoneTrack = { enabled: true, stop() { microphoneStopped = true; } };
  const microphoneStream = { getTracks: () => [microphoneTrack], getAudioTracks: () => [microphoneTrack] };
  const navigator = { mediaDevices: { getUserMedia: async constraints => { microphoneConstraints = constraints; return microphoneStream; } } };
  const context = {
    window, document, navigator, fetch, WebSocket: FakeWebSocket,
    AudioContext: FakeAudioContext, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {}, console,
    btoa: value => Buffer.from(value, "binary").toString("base64"),
    atob: value => Buffer.from(value, "base64").toString("binary")
  };
  vm.runInNewContext(source, context, { filename: "voice.js" });
  for (const handler of element("voiceModeBtn").handlers.click) await handler();
  for (let i = 0; i < 20 && !socket; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(socket, "voice startup must create the WebSocket");
  assert.equal(socket.url, "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=ephemeral-test-token");
  socket.onopen();
  const setupFrame = JSON.parse(socket.lastSent);
  assert.equal(setupFrame.setup.model, "models/gemini-3.8-live");
  assert.deepEqual(setupFrame.setup.generationConfig.responseModalities, ["AUDIO"]);
  assert.ok(setupFrame.setup.inputAudioTranscription);
  assert.ok(setupFrame.setup.outputAudioTranscription);
  socket.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
  for (let i = 0; i < 20 && !processor; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(microphoneConstraints)), { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  assert.ok(processor, "live voice must connect the microphone processor after setup and quota approval");
  for (const handler of element("liveVoiceMute").handlers.click) handler();
  assert.equal(element("liveVoiceStatus").textContent, "Mikrofon kapalı");
  assert.equal(microphoneTrack.enabled, false, "muting must disable microphone capture at the device track");
  processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.25) } });
  assert.equal(socket.sent.length, 1, "muting must stop audio frames from being sent");
  for (const handler of element("liveVoiceMute").handlers.click) handler();
  assert.equal(microphoneTrack.enabled, true, "unmuting must enable microphone capture again");
  processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.25) } });
  const audioFrame = JSON.parse(socket.lastSent);
  assert.equal(audioFrame.realtimeInput.audio.mimeType, "audio/pcm;rate=16000");
  assert.ok(audioFrame.realtimeInput.audio.data);
  const unmoderatedPcm = Buffer.from([1, 2, 3, 4]).toString("base64");
  socket.onmessage({ data: JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { data: unmoderatedPcm } }] } } }) });
  assert.equal(playbackNodeCount, 0, "provider audio must remain buffered before the user transcript is moderated");
  socket.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: "İlk " } } }) });
  socket.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: "konuşma" } } }) });
  socket.onmessage({ data: JSON.stringify({ serverContent: { outputTranscription: { text: "Mina yanıtı" } } }) });
  socket.onmessage({ data: JSON.stringify({ serverContent: { turnComplete: true } }) });
  for (let i = 0; i < 20 && moderationRequests.length === 0; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(moderationRequests, ["İlk konuşma"]);
  assert.deepEqual(completedVoiceTurns, [], "neither user nor assistant transcript may be exposed before moderation");
  assert.equal(playbackNodeCount, 0, "buffered audio must not play while moderation is pending");
  socket.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: "İkinci konuşma" } } }) });
  socket.onmessage({ data: JSON.stringify({ serverContent: { turnComplete: true } }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(moderationRequests, ["İlk konuşma"], "second utterance must wait rather than be silently dropped");
  firstModerationResolve();
  for (let i = 0; i < 20 && moderationRequests.length < 2; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(moderationRequests, ["İlk konuşma", "İkinci konuşma"]);
  assert.deepEqual(completedVoiceTurns[0], ["İlk konuşma", "Mina yanıtı"], "transcripts are released only after moderation succeeds");
  assert.equal(playbackNodeCount, 1, "buffered provider audio is released only after moderation succeeds");
  assert.deepEqual(completedVoiceTurns, [["İlk konuşma", "Mina yanıtı"], ["İkinci konuşma", ""]]);
  socket.onmessage({ data: JSON.stringify({ serverContent: { outputTranscription: { text: "Yarım kalan yanıt" } } }) });
  const playbackBeforeInterrupt = playbackNodeCount;
  socket.onmessage({ data: JSON.stringify({ serverContent: { interrupted: true, outputTranscription: { text: "İptal edilen parça" }, modelTurn: { parts: [{ inlineData: { data: "AAAA" } }] } } }) });
  assert.equal(playbackNodeCount, playbackBeforeInterrupt, "audio chunks in an interruption frame must not start playback");
  socket.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: "Üçüncü konuşma" }, turnComplete: true } }) });
  for (let i = 0; i < 20 && completedVoiceTurns.length < 3; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(completedVoiceTurns[2], ["Üçüncü konuşma", ""], "interrupted output must not be attached to the next user turn");
  socket.onmessage({ data: JSON.stringify({ serverContent: { outputTranscription: { text: "Yeni yanıt" } } }) });
  socket.onmessage({ data: JSON.stringify({ serverContent: { turnComplete: true } }) });
  for (let i = 0; i < 20 && completedVoiceTurns.length < 4; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(completedVoiceTurns[3], ["", "Yeni yanıt"], "the next completed assistant turn must contain only its own transcript");
  assert.equal(completedVoiceTurns.some(turn => turn.includes("Yarım kalan yanıt") || turn.includes("İptal edilen parça")), false);
  const staleSocket = socket;
  for (const handler of element("liveVoiceClose").handlers.click) await handler();
  assert.equal(microphoneStopped, true, "ending voice chat must stop microphone tracks");
  assert.equal(audioContext.closed, true, "ending voice chat must close the audio context");
  assert.equal(element("liveVoice").hidden, true);
  for (const handler of element("voiceModeBtn").handlers.click) await handler();
  for (let i = 0; i < 20 && sockets.length < 2; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(sockets.length, 2, "a new voice session must be allowed after closing the previous one");
  for (const handler of element("voiceModeBtn").handlers.click) await handler();
  assert.equal(sockets.length, 2, "repeated clicks during provider setup must not create parallel voice sessions");
  const currentSocket = sockets[1];
  staleSocket.onclose?.({ code: 1006, reason: "late stale close" });
  assert.equal(currentSocket.readyState, 1, "a late close event from an old socket must not close the new session");
  currentSocket.onopen();
  assert.ok(currentSocket.sent.length, "the current session must remain usable after a stale close event");
  for (const handler of element("liveVoiceClose").handlers.click) await handler();
});

test("closing live voice while microphone permission is pending stops the late stream", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: true, disabled: false, textContent: "", text: "", dataset: {},
      handlers: {}, addEventListener(name, callback) { (this.handlers[name] ||= []).push(callback); }
    });
    return elements.get(id);
  };
  let resolvePermission;
  let socketCount = 0;
  let microphoneStopped = false;
  const track = { enabled: true, stop() { microphoneStopped = true; } };
  class FakeWebSocket { constructor() { socketCount++; } }
  class FakeAudioContext { async resume() {} async close() {} }
  const fetch = async () => ({ ok: true, status: 200, json: async () => ({ token: "short-lived-test-token", model: "models/gemini-live" }) });
  const window = { MINA_API_BASE: "https://mina.test", MinaI18n: { t: value => value }, WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, addEventListener() {} };
  const document = { getElementById: element };
  const navigator = { mediaDevices: { getUserMedia: () => new Promise(resolve => { resolvePermission = resolve; }) } };
  const context = { window, document, navigator, fetch, WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {}, console, btoa: value => Buffer.from(value, "binary").toString("base64"), atob: value => Buffer.from(value, "base64").toString("binary") };
  vm.runInNewContext(source, context, { filename: "voice.js" });
  for (const handler of element("voiceModeBtn").handlers.click) handler();
  for (let i = 0; i < 20 && !resolvePermission; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof resolvePermission, "function", "startup must request microphone access");
  for (const handler of element("liveVoiceClose").handlers.click) await handler();
  assert.equal(element("liveVoice").hidden, true);
  resolvePermission({ getTracks: () => [track], getAudioTracks: () => [track] });
  for (let i = 0; i < 20 && !microphoneStopped; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(microphoneStopped, true, "a stream arriving after close must be stopped immediately");
  assert.equal(socketCount, 0, "a closed voice session must not connect to the provider after permission resolves");
});

test("muting while microphone permission is pending disables the track when it arrives", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: true, disabled: false, textContent: "", text: "", dataset: {},
      handlers: {}, addEventListener(name, callback) { (this.handlers[name] ||= []).push(callback); }
    });
    return elements.get(id);
  };
  let resolvePermission;
  let socketCount = 0;
  const track = { enabled: true, stopped: false, stop() { this.stopped = true; } };
  class FakeWebSocket { constructor() { socketCount++; } }
  class FakeAudioContext { async resume() {} async close() {} }
  const fetch = async () => ({ ok: true, json: async () => ({ token: "short-lived-test-token", model: "models/gemini-live" }) });
  const window = { MINA_API_BASE: "https://mina.test", MinaI18n: { t: value => value }, WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, addEventListener() {} };
  const document = { getElementById: element };
  const navigator = { mediaDevices: { getUserMedia: () => new Promise(resolve => { resolvePermission = resolve; }) } };
  const context = { window, document, navigator, fetch, WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {}, console, btoa: value => Buffer.from(value, "binary").toString("base64"), atob: value => Buffer.from(value, "base64").toString("binary") };
  vm.runInNewContext(source, context, { filename: "voice.js" });
  for (const handler of element("voiceModeBtn").handlers.click) handler();
  for (let i = 0; i < 20 && !resolvePermission; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof resolvePermission, "function", "startup must request microphone access");
  for (const handler of element("liveVoiceMute").handlers.click) handler();
  assert.equal(element("liveVoiceStatus").textContent, "Mikrofon kapalı");
  resolvePermission({ getTracks: () => [track], getAudioTracks: () => [track] });
  for (let i = 0; i < 20 && socketCount === 0; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(socketCount, 1, "voice startup may continue after the microphone stream arrives");
  assert.equal(track.enabled, false, "a mute chosen before permission resolves must disable device capture immediately");
  for (const handler of element("liveVoiceClose").handlers.click) await handler();
  assert.equal(track.stopped, true, "closing must stop the microphone track");
});

test("voice moderation fails closed on an unverified HTTP 429 response", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: true, disabled: false, textContent: "", text: "", dataset: {},
      handlers: {}, addEventListener(name, callback) { (this.handlers[name] ||= []).push(callback); }
    });
    return elements.get(id);
  };
  let socket;
  let microphoneStopped = false;
  let playbackNodeCount = 0;
  const completedVoiceTurns = [];
  const track = { enabled: true, stop() { microphoneStopped = true; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const fetch = async url => {
    if (String(url).endsWith("/api/live-token")) return { ok: true, status: 200, json: async () => ({ token: "ephemeral-test-token", model: "models/gemini-live" }) };
    if (String(url).endsWith("/api/live-minute")) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (String(url).endsWith("/api/discipline/voice-check")) return { ok: false, status: 429, json: async () => ({ error: "Rate limited", restricted: false }) };
    throw new Error("Unexpected fetch: " + url);
  };
  class FakeWebSocket {
    static OPEN = 1;
    constructor() { this.readyState = 1; socket = this; }
    send() {}
    close() { this.readyState = 3; this.onclose?.(); }
  }
  class FakeAudioContext {
    constructor() { this.sampleRate = 48000; this.currentTime = 0; this.destination = {}; }
    async resume() {}
    async close() {}
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return { connect() {}, disconnect() {}, onaudioprocess: null }; }
    createGain() { return { gain: { value: 0 }, connect() {} }; }
    createBuffer(channels, length) { return { duration: length / 24000, getChannelData: () => new Float32Array(length) }; }
    createBufferSource() { playbackNodeCount++; return { connect() {}, start() {}, stop() {} }; }
  }
  const window = { MINA_API_BASE: "https://mina.test", MINA_AUTHENTICATED: false, MinaI18n: { t: value => value }, MINA_ADD_VOICE_TURN: (user, assistant) => completedVoiceTurns.push([user, assistant]), WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, addEventListener() {} };
  const document = { getElementById: element };
  const navigator = { mediaDevices: { getUserMedia: async () => stream } };
  const context = { window, document, navigator, fetch, WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {}, console, btoa: value => Buffer.from(value, "binary").toString("base64"), atob: value => Buffer.from(value, "base64").toString("binary") };
  vm.runInNewContext(source, context, { filename: "voice.js" });
  for (const handler of element("voiceModeBtn").handlers.click) await handler();
  for (let i = 0; i < 20 && !socket; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(socket, "voice session should connect before the moderation check");
  socket.onopen();
  socket.onmessage({ data: JSON.stringify({ setupComplete: {} }) });
  for (let i = 0; i < 20 && !element("liveVoiceStatus").textContent.includes("dinliyorum"); i++) await new Promise(resolve => setImmediate(resolve));
  socket.onmessage({ data: JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.from([1, 2, 3, 4]).toString("base64") } }] } } }) });
  assert.equal(playbackNodeCount, 0, "unmoderated provider audio must not play");
  socket.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: "Test konuşması" }, outputTranscription: { text: "Mina yanıtı" }, turnComplete: true } }) });
  for (let i = 0; i < 30 && !microphoneStopped; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(microphoneStopped, true, "microphone must stop if the safety endpoint returns an error");
  assert.equal(playbackNodeCount, 0, "restricted or unverified turns must never play buffered audio");
  assert.deepEqual(completedVoiceTurns, [], "restricted or unverified transcripts must never reach conversation history");
  assert.equal(element("liveVoiceStatus").textContent, "Sesli sohbet güvenlik kontrolü yapılamadığı için kapatıldı.");
  assert.equal(element("liveVoice").hidden, false, "keep the panel visible so the user can read the safety error");
});


test("a stale moderation response from a closed voice session cannot close its replacement", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "voice.js"), "utf8");
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: true, disabled: false, textContent: "", text: "", dataset: {},
      handlers: {}, addEventListener(name, callback) { (this.handlers[name] ||= []).push(callback); }
    });
    return elements.get(id);
  };
  const sockets = [];
  const tracks = [];
  let moderationCalls = 0;
  let resolveOldModeration;
  const fetch = async url => {
    if (String(url).endsWith("/api/live-token")) return { ok: true, status: 200, json: async () => ({ token: "ephemeral-test-token", model: "models/gemini-live" }) };
    if (String(url).endsWith("/api/live-minute")) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (String(url).endsWith("/api/discipline/voice-check")) {
      moderationCalls++;
      if (moderationCalls === 1) return new Promise(resolve => { resolveOldModeration = () => resolve({ ok: false, status: 429, json: async () => ({ restricted: true, error: "old-session restriction" }) }); });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error("Unexpected fetch: " + url);
  };
  class FakeWebSocket {
    static OPEN = 1;
    constructor() { this.readyState = 1; this.sent = []; sockets.push(this); }
    send(value) { this.sent.push(value); }
    close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
  }
  class FakeAudioContext {
    constructor() { this.sampleRate = 48000; this.currentTime = 0; this.destination = {}; }
    async resume() {}
    async close() {}
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return { connect() {}, disconnect() {}, onaudioprocess: null }; }
    createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
  }
  const window = { MINA_API_BASE: "https://mina.test", MINA_AUTHENTICATED: false, MinaI18n: { t: value => value }, WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, addEventListener() {} };
  const document = { getElementById: element };
  const navigator = { mediaDevices: { getUserMedia: async () => {
    const track = { enabled: true, stopped: false, stop() { this.stopped = true; } };
    tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } } };
  const context = { window, document, navigator, fetch, WebSocket: FakeWebSocket, AudioContext: FakeAudioContext, setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {}, console, btoa: value => Buffer.from(value, "binary").toString("base64"), atob: value => Buffer.from(value, "base64").toString("binary") };
  vm.runInNewContext(source, context, { filename: "voice.js" });
  const click = id => element(id).handlers.click.forEach(handler => handler());
  click("voiceModeBtn");
  for (let i = 0; i < 30 && sockets.length < 1; i++) await new Promise(resolve => setImmediate(resolve));
  sockets[0].onopen();
  sockets[0].onmessage({ data: JSON.stringify({ setupComplete: {} }) });
  sockets[0].onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: "İlk oturum" }, turnComplete: true } }) });
  for (let i = 0; i < 30 && moderationCalls < 1; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(moderationCalls, 1, "the first session must have a pending moderation request");
  await Promise.all(element("liveVoiceClose").handlers.click.map(handler => handler()));
  click("voiceModeBtn");
  for (let i = 0; i < 30 && sockets.length < 2; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(sockets.length, 2, "a replacement session must connect");
  sockets[1].onopen();
  sockets[1].onmessage({ data: JSON.stringify({ setupComplete: {} }) });
  sockets[1].onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: "Yeni oturum" }, turnComplete: true } }) });
  for (let i = 0; i < 30 && moderationCalls < 2; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(moderationCalls, 2, "the replacement session must run its own moderation request");
  resolveOldModeration();
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(sockets[1].readyState, 1, "a late restriction response from the old session must not close the replacement socket");
  assert.equal(tracks[1].stopped, false, "the replacement microphone must remain active");
  assert.equal(element("liveVoiceStatus").textContent, "Seni dinliyorum…", "the old restriction must not overwrite the replacement session status");
  await Promise.all(element("liveVoiceClose").handlers.click.map(handler => handler()));
});
