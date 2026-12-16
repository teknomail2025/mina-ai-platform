const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("camera capture is only opened by an explicit user click", () => {
  assert.match(html, /id="cameraBtn"/);
  assert.match(app, /cameraBtn\.addEventListener\("click",\s*\(\)\s*=>\s*els\.cameraInput\.click\(\)\)/);
  assert.doesNotMatch(app, /getUserMedia\s*\(\s*\{\s*video/);
});

test("camera input requests a rear-facing still photo and supported image formats", () => {
  assert.match(html, /id="cameraInput"[^>]*accept="image\/png,image\/jpeg,image\/webp"[^>]*capture="environment"/);
  assert.match(app, /\["image\/jpeg",\s*"image\/png",\s*"image\/webp"\]/);
});

test("camera photo uses the existing manual attachment flow and size limit", () => {
  assert.match(app, /cameraInput\.addEventListener\("change",\s*\(\)\s*=>\s*handleImageSelection\(els\.cameraInput\)\)/);
  assert.match(app, /file\.size\s*>\s*8\s*\*\s*1024\s*\*\s*1024/);
  assert.match(app, /attachedFile\s*=\s*\{kind:"image",name:file\.name/);
  assert.match(app, /input\.value\s*=\s*""/);
});

test("removing an attachment clears the camera input as well", () => {
  assert.match(app, /removeFileBtn[\s\S]{0,240}cameraInput\.value=""/);
});

test("camera capture does not add automatic uploads or continuous video processing", () => {
  assert.doesNotMatch(app, /cameraInput[\s\S]{0,600}fetch\s*\(/);
  assert.doesNotMatch(app, /requestVideoFrameCallback|MediaRecorder/);
});
