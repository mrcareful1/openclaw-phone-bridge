import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const script = new URL("../scripts/check-gateway.mjs", import.meta.url);

test("rejects a non-numeric Gateway port", () => {
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...process.env, OPENCLAW_GATEWAY_PORT: "abc" }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /OPENCLAW_GATEWAY_PORT/);
});

test("rejects a port outside the TCP range", () => {
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...process.env, OPENCLAW_GATEWAY_PORT: "65536" }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /OPENCLAW_GATEWAY_PORT/);
});

test("rejects a timeout below the supported minimum", () => {
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...process.env, OPENCLAW_CHECK_TIMEOUT_MS: "99" }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /OPENCLAW_CHECK_TIMEOUT_MS/);
});

test("rejects a non-integer timeout", () => {
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...process.env, OPENCLAW_CHECK_TIMEOUT_MS: "2.5s" }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /OPENCLAW_CHECK_TIMEOUT_MS/);
});
