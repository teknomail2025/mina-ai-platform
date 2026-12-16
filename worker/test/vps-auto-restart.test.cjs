const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const unit = fs.readFileSync(path.join(root, "ops/systemd/mina.service"), "utf8");
const launcherPath = path.join(root, "ops/systemd/launcher.mjs");
const launcher = fs.readFileSync(launcherPath, "utf8");
const guide = fs.readFileSync(path.join(root, "docs/VPS_AUTO_RESTART.md"), "utf8");

test("systemd restarts failed Mina processes with bounded retry behavior", () => {
  assert.match(unit, /^Restart=on-failure$/m);
  assert.match(unit, /^RestartSec=5$/m);
  assert.match(unit, /^StartLimitIntervalSec=60$/m);
  assert.match(unit, /^StartLimitBurst=5$/m);
  assert.match(unit, /^ExecStart=\/usr\/bin\/node \/opt\/mina\/app\/ops\/systemd\/launcher\.mjs$/m);
  assert.match(unit, /^NoNewPrivileges=true$/m);
  assert.match(unit, /^PrivateTmp=true$/m);
  assert.match(unit, /^ProtectSystem=full$/m);
});

test("launcher validates absolute paths and starts the configured command without a shell", () => {
  assert.match(launcher, /path\.isAbsolute\(config\.executable\)/);
  assert.match(launcher, /path\.isAbsolute\(config\.cwd\)/);
  assert.match(launcher, /shell: false/);
  assert.match(launcher, /child\.kill\(signal\)/);
});

test("launcher runs a configured child and propagates its exit status", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mina-launcher-"));
  try {
    const configPath = path.join(temp, "service.json");
    fs.writeFileSync(configPath, JSON.stringify({
      executable: process.execPath,
      args: ["-e", "process.exit(7)"],
      cwd: temp
    }));
    const result = spawnSync(process.execPath, [launcherPath], {
      encoding: "utf8",
      env: { ...process.env, MINA_SERVICE_CONFIG: configPath }
    });
    assert.equal(result.status, 7, result.stderr);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("launcher rejects relative executable paths instead of invoking a shell", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mina-launcher-invalid-"));
  try {
    const configPath = path.join(temp, "service.json");
    fs.writeFileSync(configPath, JSON.stringify({
      executable: "node",
      args: [],
      cwd: temp
    }));
    const result = spawnSync(process.execPath, [launcherPath], {
      encoding: "utf8",
      env: { ...process.env, MINA_SERVICE_CONFIG: configPath }
    });
    assert.equal(result.status, 78);
    assert.match(result.stderr, /absolute executable path/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("VPS guide clearly prevents enabling the template before runtime provisioning", () => {
  assert.match(guide, /Do not install or enable this unit until/);
  assert.match(guide, /currently runs as a Cloudflare Worker/);
  assert.match(guide, /No VPS installation or production restart has been performed/);
});
