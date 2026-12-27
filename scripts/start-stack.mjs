import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { ensureGroqModelConfig, createProcessEnvironments } from "../src/model-config.mjs";

const gatewayToken = process.env.OPENCLAW_GATEWAY_TOKEN;
const gatewayPort = Number(process.env.OPENCLAW_GATEWAY_PORT || 18789);
if (typeof gatewayToken !== "string" || gatewayToken.length < 24) {
  throw new Error("OPENCLAW_GATEWAY_TOKEN must be a private token of at least 24 characters.");
}
if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535) {
  throw new Error("OPENCLAW_GATEWAY_PORT must be a valid TCP port.");
}
if (process.env.ALTARE !== "1" || !process.env.SERVER_PORT || !process.env.ALTARE_URL) {
  throw new Error("This production stack requires the verified Altare Docker App environment.");
}

const childEnvironments = createProcessEnvironments(process.env);
childEnvironments.gateway.OPENCLAW_GATEWAY_PORT = String(gatewayPort);
childEnvironments.bridge.OPENCLAW_GATEWAY_PORT = String(gatewayPort);
const modelConfig = await ensureGroqModelConfig({
  stateDir: process.env.OPENCLAW_STATE_DIR || "/data/openclaw",
  groqApiKey: process.env.GROQ_API_KEY,
  freePlanConfirmed: process.env.GROQ_FREE_PLAN_CONFIRMED,
  zdrConfirmed: process.env.GROQ_ZDR_CONFIRMED
});
if (modelConfig.configured) {
  process.stdout.write(`Owner-approved Groq Free model configured: ${modelConfig.model}.\n`);
} else if (process.env.GROQ_API_KEY && modelConfig.reason !== "existing_config_preserved") {
  process.stderr.write("Groq key is present but model use is disabled until the Free plan and Global ZDR are confirmed.\n");
}
let stopping = false;
let exitResolve;
const completion = new Promise(resolve => { exitResolve = resolve; });
const children = new Map();

function stopChildren(signal = "SIGTERM") {
  for (const child of children.values()) {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  }
}

function start(name, command, args, childEnv) {
  const child = spawn(command, args, { cwd: "/app", env: childEnv, stdio: "inherit" });
  children.set(name, child);
  child.once("error", error => {
    if (stopping) return;
    process.stderr.write(`${name} process failed to start: ${error.message}\n`);
    stopping = true;
    stopChildren();
    exitResolve(1);
  });
  child.once("exit", (code, signal) => {
    if (stopping) return;
    process.stderr.write(`${name} exited unexpectedly (code=${code}, signal=${signal}).\n`);
    stopping = true;
    stopChildren();
    exitResolve(code === 0 ? 1 : (code ?? 1));
  });
  return child;
}

const gateway = start("OpenClaw Gateway", process.execPath, [
  "/app/openclaw.mjs", "gateway",
  "--bind", "loopback",
  "--port", String(gatewayPort),
  "--auth", "token",
  "--allow-unconfigured"
], childEnvironments.gateway);

let gatewayReady = false;
for (let attempt = 0; attempt < 60 && !gatewayReady && !stopping; attempt += 1) {
  if (gateway.exitCode !== null || gateway.signalCode !== null) break;
  try {
    const response = await fetch(`http://127.0.0.1:${gatewayPort}/healthz`, {
      signal: AbortSignal.timeout(1500),
      redirect: "error"
    });
    gatewayReady = response.ok;
  } catch {
    await delay(1000);
  }
}

if (!gatewayReady && !stopping) {
  process.stderr.write("OpenClaw Gateway did not become healthy within 60 seconds.\n");
  stopping = true;
  stopChildren();
  exitResolve(1);
}

if (gatewayReady && !stopping) {
  start("Phone bridge", process.execPath, ["/app/bridge/scripts/start-bridge.mjs"], childEnvironments.bridge);
  process.stdout.write("OpenClaw Gateway and authenticated phone bridge are running.\n");
}

process.once("SIGTERM", () => {
  if (!stopping) { stopping = true; stopChildren(); exitResolve(0); }
});
process.once("SIGINT", () => {
  if (!stopping) { stopping = true; stopChildren(); exitResolve(0); }
});

const exitCode = await completion;
stopping = true;
stopChildren();
process.exitCode = exitCode;