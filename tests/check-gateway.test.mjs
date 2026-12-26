import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";

const script = new URL("../scripts/check-gateway.mjs", import.meta.url);

function runWithEnv(extra) {
  return spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...process.env, OPENCLAW_GATEWAY_PORT: "18789", OPENCLAW_CHECK_TIMEOUT_MS: "2500", ...extra }
  });
}

function runWithEnvAsync(extra) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script.pathname], {
      env: { ...process.env, OPENCLAW_GATEWAY_PORT: "18789", OPENCLAW_CHECK_TIMEOUT_MS: "2500", ...extra },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", status => resolve({ status, stdout, stderr }));
  });
}

test("rejects invalid gateway ports before making a network request", () => {
  for (const value of ["0", "70000", "18789junk", "1.5"]) {
    const result = runWithEnv({ OPENCLAW_GATEWAY_PORT: value });
    assert.equal(result.status, 2, value);
    assert.match(result.stderr, /Invalid OPENCLAW_GATEWAY_PORT/);
  }
});

test("rejects unsafe diagnostic timeouts", () => {
  for (const value of ["0", "99", "30001", "2500ms"]) {
    const result = runWithEnv({ OPENCLAW_CHECK_TIMEOUT_MS: value });
    assert.equal(result.status, 2, value);
    assert.match(result.stderr, /Invalid OPENCLAW_CHECK_TIMEOUT_MS/);
  }
});

test("reports ready only when the readiness endpoint succeeds", async () => {
  const server = createServer((request, response) => {
    response.writeHead(request.url === "/readyz" ? 200 : 503, {
      "content-type": "text/plain"
    });
    response.end(request.url === "/readyz" ? "ready" : "not ready");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const result = await runWithEnvAsync({
      OPENCLAW_GATEWAY_PORT: String(port),
      OPENCLAW_CHECK_TIMEOUT_MS: "1000"
    });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.ready, true);
    assert.match(report.scope, /response bodies are never recorded/);
    assert.doesNotMatch(result.stdout, /not ready/);
    assert.ok(report.checks.every(check => !Object.hasOwn(check, "body")));
    assert.deepEqual(report.checks.map(check => check.endpoint), [
      "/healthz", "/startupz", "/readyz"
    ]);
    assert.equal(report.checks[2].status, 200);
  } finally {
    await new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve())
    );
  }
});

test("exits nonzero when readiness is unavailable", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(503);
    response.end("starting");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const result = await runWithEnvAsync({
      OPENCLAW_GATEWAY_PORT: String(port),
      OPENCLAW_CHECK_TIMEOUT_MS: "1000"
    });
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).ready, false);
  } finally {
    await new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve())
    );
  }
});


test("Android namespace diagnostic is read-only and emits structured results", () => {
  const diagnostic = new URL("../scripts/diagnose-android-namespace.mjs", import.meta.url);
  const result = spawnSync(process.execPath, [diagnostic.pathname], {
    encoding: "utf8",
    env: { ...process.env, PATH: "" },
    timeout: 5000
  });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.match(report.scope, /read-only/);
  assert.equal(report.openclawVersion, "openclaw-not-found");
  assert.equal(typeof report.procNamespaceDirectory.ok, "boolean");
  if (report.procNamespaceDirectory.ok) {
    assert.equal(typeof report.procNamespaceDirectory.isDirectory, "boolean");
  }
  assert.equal(Array.isArray(report.probes), true);
  assert.deepEqual(report.probes.map(probe => probe.path), [
    "/proc/self/ns/pid",
    "/proc/thread-self/ns/pid"
  ]);
  for (const probe of report.probes) {
    assert.equal(typeof probe.readlink.ok, "boolean");
    assert.equal(typeof probe.stat.ok, "boolean");
  }
});
