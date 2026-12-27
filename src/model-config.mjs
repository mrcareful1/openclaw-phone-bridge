import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const DEFAULT_MODEL = "groq/openai/gpt-oss-120b";

/**
 * Create a first-run Groq model config only after the owner has explicitly
 * attested that Global Zero Data Retention is enabled. Existing config is
 * never edited or replaced.
 */
export async function ensureGroqModelConfig({ stateDir, groqApiKey, freePlanConfirmed, zdrConfirmed }) {
  if (!groqApiKey) return { configured: false, reason: "no_provider_key" };
  if (freePlanConfirmed !== "1") return { configured: false, reason: "free_plan_not_confirmed" };
  if (zdrConfirmed !== "1") return { configured: false, reason: "zdr_not_confirmed" };

  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const configPath = path.join(stateDir, "openclaw.json");
  try {
    await readFile(configPath);
    return { configured: false, reason: "existing_config_preserved" };
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const temporaryPath = path.join(stateDir, `.openclaw-config-${randomUUID()}.tmp`);
  const config = {
    gateway: { mode: "local" },
    agents: { defaults: { model: { primary: DEFAULT_MODEL } } }
  };
  try {
    await writeFile(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, {
      encoding: "utf8", mode: 0o600, flag: "wx"
    });
    try {
      await link(temporaryPath, configPath);
    } catch (error) {
      if (error?.code === "EEXIST") return { configured: false, reason: "existing_config_preserved" };
      throw error;
    }
    return { configured: true, model: DEFAULT_MODEL };
  } finally {
    await unlink(temporaryPath).catch(() => {});
  }
}

/** Never pass a Groq key to the Gateway unless the owner attests to Global ZDR. */
export function gateGroqEnvironment(environment) {
  const gated = { ...environment };
  if (gated.GROQ_FREE_PLAN_CONFIRMED !== "1" || gated.GROQ_ZDR_CONFIRMED !== "1") delete gated.GROQ_API_KEY;
  return gated;
}


/** Keep provider credentials away from the bridge and bridge secrets away from the Gateway. */
export function createProcessEnvironments(environment) {
  const gateway = gateGroqEnvironment(environment);
  const bridge = { ...environment };
  for (const key of Object.keys(gateway)) {
    if (key.startsWith("BRIDGE_")) delete gateway[key];
  }
  for (const key of Object.keys(bridge)) {
    if (key.startsWith("GROQ_")) delete bridge[key];
  }
  delete bridge.OPENCLAW_STATE_DIR;
  delete bridge.OPENCLAW_WORKSPACE_DIR;
  delete bridge.OPENCLAW_AUTH_PROFILE_SECRET_DIR;
  return { gateway, bridge };
}
