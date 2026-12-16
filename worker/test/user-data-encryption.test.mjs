import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { decryptUserData, encryptUserData, generateUserDataKey, importUserDataKey } from "../src/user-data-encryption.mjs";

const context = { purpose: "user-memory", ownerId: "user-123", recordId: "memory-456" };
async function setup() {
  const encoded = generateUserDataKey(webcrypto);
  return { encoded, key: await importUserDataKey(encoded, webcrypto) };
}
test("AES-256-GCM round-trips UTF-8 data with bound record context", async () => {
  const { key } = await setup();
  const original = new TextEncoder().encode("Baba'nın Mina için kalıcı tercihi");
  const envelope = await encryptUserData(original, key, context, webcrypto);
  assert.equal(envelope.algorithm, "A256GCM");
  assert.deepEqual(await decryptUserData(envelope, key, context, webcrypto), original);
});
test("uses a fresh 96-bit IV for each encryption", async () => {
  const { key } = await setup();
  const data = new TextEncoder().encode("same");
  const a = await encryptUserData(data, key, context, webcrypto);
  const b = await encryptUserData(data, key, context, webcrypto);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ciphertext, b.ciphertext);
});
test("authenticated context prevents moving ciphertext to another user or record", async () => {
  const { key } = await setup();
  const envelope = await encryptUserData(new TextEncoder().encode("private"), key, context, webcrypto);
  await assert.rejects(() => decryptUserData(envelope, key, { ...context, ownerId: "other-user" }, webcrypto), /authentication failed/);
  await assert.rejects(() => decryptUserData(envelope, key, { ...context, recordId: "other-record" }, webcrypto), /authentication failed/);
});
test("rejects ciphertext tampering and malformed envelopes", async () => {
  const { key } = await setup();
  const envelope = await encryptUserData(new TextEncoder().encode("private"), key, context, webcrypto);
  const bytes = envelope.ciphertext.split("");
  bytes[0] = bytes[0] === "A" ? "B" : "A";
  await assert.rejects(() => decryptUserData({ ...envelope, ciphertext: bytes.join("") }, key, context, webcrypto));
  await assert.rejects(() => decryptUserData({ ...envelope, version: 99 }, key, context, webcrypto));
});
test("rejects invalid key lengths, missing context and oversized plaintext", async () => {
  await assert.rejects(() => importUserDataKey("AA", webcrypto));
  const { key } = await setup();
  await assert.rejects(() => encryptUserData(new Uint8Array(1024 * 1024 + 1), key, context, webcrypto));
  await assert.rejects(() => encryptUserData(new Uint8Array([1]), key, {}, webcrypto));
});
test("key generation returns a 256-bit base64url key", () => {
  const key = generateUserDataKey(webcrypto);
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
});
