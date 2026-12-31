"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..", "..");
const html = readFileSync(join(root, "approver.html"), "utf8");
const js = readFileSync(join(root, "approver.js"), "utf8");
const css = readFileSync(join(root, "approver.css"), "utf8");

test("approver page is explicitly isolated from indexing and admin auth", () => {
  assert.match(html, /<html lang="tr">/);
  assert.match(html, /name="robots" content="noindex,nofollow"/);
  assert.doesNotMatch(html, /<script[^>]+src=["'][^"']*auth\.js/i);
  assert.doesNotMatch(js, /localStorage/);
  assert.doesNotMatch(js, /innerHTML/);
  assert.match(js, /sessionStorage\.getItem\(TOKEN_KEY\)/);
  assert.match(js, /sessionStorage\.setItem\(TOKEN_KEY, value\)/);
});

test("approver session is role-checked on login and resume", () => {
  assert.match(js, /\/api\/approver\/login/);
  assert.match(js, /data\.user\?\.role !== "task_approver"/);
  assert.match(js, /\/api\/approver\/me/);
  assert.match(js, /data\.authenticated !== true/);
  assert.match(js, /\/api\/auth\/logout/);
});

test("review queue is fetched through the dedicated approver API", () => {
  assert.match(js, /\/api\/approver\/agent\/tasks/);
  assert.match(js, /Array\.isArray\(data\.tasks\)/);
  assert.match(js, /taskList\.replaceChildren\(\)/);
  assert.match(js, /taskList\.replaceChildren\(fragment\)/);
});

test("approval is version-bound and sends TOTP only in its dedicated header", () => {
  assert.match(js, /encodeURIComponent\(task\.id\)/);
  assert.match(js, /expectedVersion: task\.version/);
  assert.match(js, /"X-Mina-TOTP": totp/);
  assert.match(js, /\^\[0-9\]\{6\}\$/);
  assert.match(js, /code\.value = ""/);
  assert.match(js, /data\.approved !== true/);
});

test("task content is rendered as text, never interpreted as markup", () => {
  assert.match(js, /title\.textContent = task\.title/);
  assert.match(js, /description\.textContent = task\.description/);
  assert.match(js, /content\.textContent = value/);
  assert.match(js, /tagLine\.textContent = "Etiketler: "/);
  assert.doesNotMatch(js, /insertAdjacentHTML|outerHTML|document\.write\s*\(/);
});

test("approver console exposes no task execution or administrative controls", () => {
  assert.doesNotMatch(html + js, /\/api\/agent\/tasks\/[^"']+\/(run|execute|claim)/i);
  assert.doesNotMatch(html, /id="(?:admin|settings|deploy|runTask)[^"]*"/i);
  assert.match(html, /Bu ekran görev çalıştırmaz/);
});

test("approval UI retains accessible feedback and responsive layout", () => {
  assert.match(html, /id="approverLoginMessage" role="alert" aria-live="polite"/);
  assert.match(html, /id="queueMessage" role="status" aria-live="polite"/);
  assert.match(js, /feedback\.setAttribute\("aria-live", "polite"\)/);
  assert.match(css, /@media\(max-width:680px\)/);
  assert.match(css, /prefers-reduced-motion/);
});

test("approval audit history uses a dedicated endpoint and safe text rendering", () => {
  assert.match(html, /id="approvalHistoryTitle"/);
  assert.match(html, /id="approvalHistoryList"/);
  assert.match(html, /id="refreshApprovalHistoryButton"/);
  assert.match(js, /\/api\/approver\/agent\/approvals\?limit=50/);
  assert.match(js, /Array\.isArray\(data\.history\)/);
  assert.match(js, /title\.textContent = record\.taskTitle/);
  assert.match(js, /taskId\.textContent = "Görev kimliği: "/);
  assert.match(js, /createMeta\("Onaylayan"/);
  assert.match(js, /createMeta\("Onay kayıt kimliği"/);
  assert.match(js, /createMeta\("Görev sürümü"/);
  assert.match(js, /approvalHistoryList\.replaceChildren\(fragment\)/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
});
