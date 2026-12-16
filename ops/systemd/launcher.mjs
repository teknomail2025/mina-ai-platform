import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";

function fail(message) {
  console.error(`Mina service launcher: ${message}`);
  process.exit(78);
}

const configPath = process.env.MINA_SERVICE_CONFIG;
if (!configPath || !path.isAbsolute(configPath)) {
  fail("MINA_SERVICE_CONFIG must be an absolute path.");
}

let config;
try {
  config = JSON.parse(readFileSync(configPath, "utf8"));
} catch (error) {
  fail(`could not read service config: ${error.message}`);
}

if (!config || typeof config !== "object" || Array.isArray(config)) {
  fail("service config must be a JSON object.");
}
if (typeof config.executable !== "string" || !path.isAbsolute(config.executable)) {
  fail("config.executable must be an absolute executable path.");
}
if (!Array.isArray(config.args) || !config.args.every((arg) => typeof arg === "string")) {
  fail("config.args must be an array of strings.");
}
if (typeof config.cwd !== "string" || !path.isAbsolute(config.cwd)) {
  fail("config.cwd must be an absolute working directory.");
}
if (config.env !== undefined && (!config.env || typeof config.env !== "object" ||
    Array.isArray(config.env) || !Object.values(config.env).every((value) => typeof value === "string"))) {
  fail("config.env must be an object containing only string values.");
}

const child = spawn(config.executable, config.args, {
  cwd: config.cwd,
  env: { ...process.env, ...(config.env || {}) },
  stdio: "inherit",
  shell: false
});

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (!stopping) {
      stopping = true;
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    }
  });
}

child.once("error", (error) => {
  console.error(`Mina application could not start: ${error.message}`);
  process.exitCode = 127;
});
child.once("close", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exitCode = code ?? 1;
});
