import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ensureGroqModelConfig, gateGroqEnvironment, createProcessEnvironments } from "../src/model-config.mjs";

test("Groq model config is not created without an API key or explicit ZDR confirmation", async t => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), "openclaw-model-config-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  assert.deepEqual(await ensureGroqModelConfig({ stateDir }), { configured: false, reason: "no_provider_key" });
  assert.deepEqual(await ensureGroqModelConfig({ stateDir, groqApiKey: "test-key" }), { configured: false, reason: "free_plan_not_confirmed" });
  assert.deepEqual(await ensureGroqModelConfig({ stateDir, groqApiKey: "test-key", freePlanConfirmed: "1" }), { configured: false, reason: "zdr_not_confirmed" });
  await assert.rejects(readFile(path.join(stateDir, "openclaw.json")), { code: "ENOENT" });
});

test("Groq Free model config is created with owner ZDR confirmation and restrictive permissions", async t => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), "openclaw-model-config-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const result = await ensureGroqModelConfig({ stateDir, groqApiKey: "test-key", freePlanConfirmed: "1", zdrConfirmed: "1" });
  assert.deepEqual(result, { configured: true, model: "groq/openai/gpt-oss-120b" });
  const configPath = path.join(stateDir, "openclaw.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  assert.equal(config.gateway.mode, "local");
  assert.equal(config.agents.defaults.model.primary, "groq/openai/gpt-oss-120b");
  assert.equal((await stat(configPath)).mode & 0o777, 0o600);
  assert.equal(JSON.stringify(config).includes("test-key"), false);
});

test("existing OpenClaw configuration is never overwritten by provider bootstrap", async t => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), "openclaw-model-config-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const configPath = path.join(stateDir, "openclaw.json");
  const existing = JSON.stringify({ agents: { defaults: { model: { primary: "custom/provider" } } } });
  await writeFile(configPath, existing, { mode: 0o600 });
  const result = await ensureGroqModelConfig({ stateDir, groqApiKey: "test-key", freePlanConfirmed: "1", zdrConfirmed: "1" });
  assert.deepEqual(result, { configured: false, reason: "existing_config_preserved" });
  assert.equal(await readFile(configPath, "utf8"), existing);
});

test("Groq API key is withheld from the Gateway unless Free plan and ZDR are explicitly confirmed", () => {
  const original = { GROQ_API_KEY: "private-test-key", OTHER_SETTING: "keep" };
  const denied = gateGroqEnvironment(original);
  assert.equal(denied.GROQ_API_KEY, undefined);
  assert.equal(denied.OTHER_SETTING, "keep");
  const zdrOnly = gateGroqEnvironment({ ...original, GROQ_ZDR_CONFIRMED: "1" });
  assert.equal(zdrOnly.GROQ_API_KEY, undefined);
  const freePlanOnly = gateGroqEnvironment({ ...original, GROQ_FREE_PLAN_CONFIRMED: "1" });
  assert.equal(freePlanOnly.GROQ_API_KEY, undefined);
  const allowed = gateGroqEnvironment({ ...original, GROQ_FREE_PLAN_CONFIRMED: "1", GROQ_ZDR_CONFIRMED: "1" });
  assert.equal(allowed.GROQ_API_KEY, "private-test-key");
  assert.equal(original.GROQ_API_KEY, "private-test-key");
});

test("Gateway and bridge receive only the secrets they need", () => {
  const source = {
    OPENCLAW_GATEWAY_TOKEN: "gateway-secret",
    OPENCLAW_STATE_DIR: "/data/openclaw",
    OPENCLAW_WORKSPACE_DIR: "/data/workspace",
    OPENCLAW_AUTH_PROFILE_SECRET_DIR: "/data/auth",
    GROQ_API_KEY: "model-secret",
    GROQ_FREE_PLAN_CONFIRMED: "1",
    GROQ_ZDR_CONFIRMED: "1",
    BRIDGE_OWNER_TOKEN: "owner-secret",
    BRIDGE_DEVICE_STORE_KEY: "device-secret",
    BRIDGE_REPLAY_STORE_KEY: "replay-secret",
    BRIDGE_STATE_DIR: "/data/bridge",
    ALTARE: "1"
  };
  const { gateway, bridge } = createProcessEnvironments(source);
  assert.equal(gateway.GROQ_API_KEY, "model-secret");
  assert.equal(gateway.OPENCLAW_STATE_DIR, "/data/openclaw");
  assert.equal(gateway.BRIDGE_OWNER_TOKEN, undefined);
  assert.equal(gateway.BRIDGE_DEVICE_STORE_KEY, undefined);
  assert.equal(bridge.OPENCLAW_GATEWAY_TOKEN, "gateway-secret");
  assert.equal(bridge.BRIDGE_OWNER_TOKEN, "owner-secret");
  assert.equal(bridge.BRIDGE_DEVICE_STORE_KEY, "device-secret");
  assert.equal(bridge.GROQ_API_KEY, undefined);
  assert.equal(bridge.GROQ_FREE_PLAN_CONFIRMED, undefined);
  assert.equal(bridge.OPENCLAW_STATE_DIR, undefined);
});
