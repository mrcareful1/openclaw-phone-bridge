#!/usr/bin/env node

function readInteger(name, fallback, min, max) {
  const raw = process.env[name] ?? String(fallback);
  if (!/^\\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

const port = readInteger("OPENCLAW_GATEWAY_PORT", 18789, 1, 65535);
const timeoutMs = readInteger("OPENCLAW_CHECK_TIMEOUT_MS", 2500, 100, 30000);

if (port === null) {
  console.error("Invalid OPENCLAW_GATEWAY_PORT; expected an integer from 1 to 65535.");
  process.exit(2);
}

if (timeoutMs === null) {
  console.error("Invalid OPENCLAW_CHECK_TIMEOUT_MS; expected an integer from 100 to 30000.");
  process.exit(2);
}

const base = `http://127.0.0.1:${port}`;
const endpoints = [
  { path: "/healthz", meaning: "HTTP server liveness" },
  { path: "/startupz", meaning: "Gateway startup completion" },
  { path: "/readyz", meaning: "Readiness to accept new chats" }
];

async function probe(endpoint) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${base}${endpoint.path}`, {
      method: "GET",
      signal: controller.signal,
      redirect: "error"
    });
    return {
      endpoint: endpoint.path,
      meaning: endpoint.meaning,
      reachable: true,
      status: response.status,
      ok: response.ok,
      contentType: response.headers.get("content-type")
    };
  } catch (error) {
    return {
      endpoint: endpoint.path,
      meaning: endpoint.meaning,
      reachable: false,
      error: error.name === "AbortError" ? `Timed out after ${timeoutMs}ms` : error.message
    };
  } finally {
    clearTimeout(timer);
  }
}

const results = await Promise.all(endpoints.map(probe));
const ready = results.find(result => result.endpoint === "/readyz");
const report = {
  target: base,
  scope: "loopback only; no remote host is contacted; response bodies are never recorded",
  ready: Boolean(ready?.ok),
  checks: results
};

console.log(JSON.stringify(report, null, 2));
if (!ready?.ok) process.exitCode = 1;
