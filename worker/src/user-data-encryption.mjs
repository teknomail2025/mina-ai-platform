const VERSION = 1;
const IV_BYTES = 12;
const KEY_BYTES = 32;
const MAX_PLAINTEXT_BYTES = 1024 * 1024;

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function decodeBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid base64url value");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(base64);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
function validateContext(context) {
  if (!context || typeof context !== "object" || Array.isArray(context)) throw new Error("Encryption context required");
  const fields = ["purpose", "ownerId", "recordId"];
  const normalized = {};
  for (const field of fields) {
    const value = context[field];
    if (typeof value !== "string" || !value.trim() || value.length > 256) throw new Error("Invalid encryption context");
    normalized[field] = value;
  }
  return JSON.stringify({ version: VERSION, ...normalized });
}
export async function importUserDataKey(encodedKey, cryptoImpl = globalThis.crypto) {
  const raw = decodeBase64Url(encodedKey);
  if (raw.length !== KEY_BYTES) throw new Error("AES-256-GCM key must be exactly 32 bytes");
  return cryptoImpl.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
export function generateUserDataKey(cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl?.getRandomValues) throw new Error("Secure random generator unavailable");
  const raw = new Uint8Array(KEY_BYTES);
  cryptoImpl.getRandomValues(raw);
  return encodeBase64Url(raw);
}
export async function encryptUserData(plaintext, key, context, cryptoImpl = globalThis.crypto) {
  if (!(plaintext instanceof Uint8Array)) throw new Error("Plaintext must be Uint8Array");
  if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) throw new Error("Plaintext exceeds encryption limit");
  const additionalData = new TextEncoder().encode(validateContext(context));
  const iv = new Uint8Array(IV_BYTES);
  cryptoImpl.getRandomValues(iv);
  const ciphertext = new Uint8Array(await cryptoImpl.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 }, key, plaintext
  ));
  return Object.freeze({ version: VERSION, algorithm: "A256GCM", iv: encodeBase64Url(iv), ciphertext: encodeBase64Url(ciphertext) });
}
export async function decryptUserData(envelope, key, context, cryptoImpl = globalThis.crypto) {
  if (!envelope || typeof envelope !== "object" || envelope.version !== VERSION || envelope.algorithm !== "A256GCM") {
    throw new Error("Unsupported encrypted data envelope");
  }
  const iv = decodeBase64Url(envelope.iv);
  const ciphertext = decodeBase64Url(envelope.ciphertext);
  if (iv.length !== IV_BYTES || ciphertext.length < 16 || ciphertext.length > MAX_PLAINTEXT_BYTES + 16) {
    throw new Error("Invalid encrypted data envelope");
  }
  const additionalData = new TextEncoder().encode(validateContext(context));
  try {
    return new Uint8Array(await cryptoImpl.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData, tagLength: 128 }, key, ciphertext
    ));
  } catch {
    throw new Error("Encrypted data authentication failed");
  }
}
