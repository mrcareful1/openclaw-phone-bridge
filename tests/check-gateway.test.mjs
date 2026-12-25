import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const script = new URL("../scripts/check-gateway.mjs", import.meta.url);

test("rejects an invalid gateway port before making a network request", () => {
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...process.env, OPENCLAW_GATEWAY_PORT: "70000" }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Invalid OPENCLAW_GATEWAY_PORT/);
});

test("rejects an unsafe diagnostic timeout", () => {
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...process.env, OPENCLAW_CHECK_TIMEOUT_MS: "0" }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Invalid OPENCLAW_CHECK_TIMEOUT_MS/);
});
