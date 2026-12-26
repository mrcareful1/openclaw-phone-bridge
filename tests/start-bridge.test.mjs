import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const launcher = fileURLToPath(new URL("../scripts/start-bridge.mjs", import.meta.url));

test("bridge launcher starts and shuts down with encrypted offline outbox enabled", async t => {
  const stateDir = await mkdtemp(path.join(tmpdir(), "openclaw-bridge-launcher-"));
  const child = spawn(process.execPath, [launcher], {
    env: {
      ...process.env,
      BRIDGE_DEVICE_STORE_KEY: randomBytes(32).toString("base64url"),
      BRIDGE_REPLAY_STORE_KEY: randomBytes(32).toString("base64url"),
      BRIDGE_OWNER_TOKEN: randomBytes(32).toString("base64url"),
      BRIDGE_STATE_DIR: stateDir,
      BRIDGE_PORT: "0"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });

  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await rm(stateDir, { recursive: true, force: true });
  });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Bridge launcher did not become ready in time.")), 8_000);
    const onData = chunk => {
      if ((stdout + chunk).includes("Bridge listening on http://127.0.0.1:")) {
        clearTimeout(timeout);
        child.stdout.off("data", onData);
        resolve();
      }
    };
    child.stdout.on("data", onData);
    child.once("error", error => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", code => {
      clearTimeout(timeout);
      reject(new Error(`Bridge launcher exited before listening (code ${code}): ${stderr}`));
    });
  });

  child.kill("SIGTERM");
  const exitCode = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Bridge launcher did not shut down cleanly.")), 5_000);
    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      if (signal) reject(new Error(`Bridge launcher stopped by ${signal}.`));
      else resolve(code);
    });
  });
  assert.equal(exitCode, 0, stderr);
});
