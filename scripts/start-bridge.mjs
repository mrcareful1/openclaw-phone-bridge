import path from "node:path";
import os from "node:os";
import { createDeviceStore } from "../src/device-store.mjs";
import { createReplayStore } from "../src/replay-store.mjs";
import { createPairingManager } from "../src/pairing.mjs";
import { createPairingStore } from "../src/pairing-store.mjs";
import { createBridgeServer } from "../src/bridge-server.mjs";
import { createMemoryStore } from "../src/memory-store.mjs";
import { createMemoryGrantStore } from "../src/memory-grant-store.mjs";
import { createDeviceMemoryReader } from "../src/device-memory-reader.mjs";
import { createDeviceMemoryContextReader } from "../src/device-memory-context-reader.mjs";

const required = ["BRIDGE_DEVICE_STORE_KEY", "BRIDGE_REPLAY_STORE_KEY", "BRIDGE_OWNER_TOKEN"];
const missing = required.filter(name => !process.env[name]);
if (missing.length) {
  process.stderr.write(`Missing required environment secrets: ${missing.join(", ")}\n`);
  process.exitCode = 1;
} else {
  const stateDir = process.env.BRIDGE_STATE_DIR || path.join(os.homedir(), ".openclaw-phone-bridge");
  const port = Number(process.env.BRIDGE_PORT || 18790);
  const deviceStore = createDeviceStore({
    filePath: path.join(stateDir, "devices.enc"),
    masterKey: process.env.BRIDGE_DEVICE_STORE_KEY
  });
  const replayStore = createReplayStore({
    filePath: path.join(stateDir, "replays.enc"),
    masterKey: process.env.BRIDGE_REPLAY_STORE_KEY
  });
  const pairingStore = createPairingStore({
    filePath: path.join(stateDir, "pairing.enc"),
    masterKey: process.env.BRIDGE_DEVICE_STORE_KEY
  });

  const memorySecrets = ["BRIDGE_MEMORY_STORE_KEY", "BRIDGE_MEMORY_GRANTS_KEY"];
  const configuredMemorySecrets = memorySecrets.filter(name => Boolean(process.env[name]));
  if (configuredMemorySecrets.length !== 0 && configuredMemorySecrets.length !== memorySecrets.length) {
    throw new Error("Memory integration requires both BRIDGE_MEMORY_STORE_KEY and BRIDGE_MEMORY_GRANTS_KEY.");
  }
  let memoryGrantStore;
  let memoryReader;
  let memoryContextReader;
  if (configuredMemorySecrets.length === memorySecrets.length) {
    const memoryStore = createMemoryStore({
      filePath: path.join(stateDir, "memory.enc"),
      masterKey: process.env.BRIDGE_MEMORY_STORE_KEY
    });
    memoryGrantStore = createMemoryGrantStore({
      filePath: path.join(stateDir, "memory-grants.enc"),
      masterKey: process.env.BRIDGE_MEMORY_GRANTS_KEY
    });
    memoryReader = createDeviceMemoryReader({
      store: memoryStore,
      resolveAuthorizedScope: ({ deviceId }) => memoryGrantStore.getScopeForDevice({ deviceId })
    });
    memoryContextReader = createDeviceMemoryContextReader({
      store: memoryStore,
      resolveAuthorizedContextScope: ({ deviceId }) => memoryGrantStore.getModelContextScopeForDevice({ deviceId })
    });
  }

  // The only caller of approvePairing is the server's owner-token-protected
  // approval route. The pairing manager itself never trusts the device code.
  const pairingManager = createPairingManager({
    deviceStore,
    pairingStore,
    approveOwner: async () => true
  });
  const bridge = createBridgeServer({
    deviceStore,
    replayStore,
    pairingManager,
    ownerToken: process.env.BRIDGE_OWNER_TOKEN,
    gatewayUrl: process.env.OPENCLAW_GATEWAY_TOKEN
      ? `http://127.0.0.1:${Number(process.env.OPENCLAW_GATEWAY_PORT || 18789)}`
      : undefined,
    gatewayToken: process.env.OPENCLAW_GATEWAY_TOKEN,
    memoryReader,
    memoryContextReader,
    memoryGrantStore
  });

  try {
    const address = await bridge.listen(port);
    process.stdout.write(`Bridge listening on http://${address.host}:${address.port}\n`);
    process.stdout.write(process.env.OPENCLAW_GATEWAY_TOKEN ? "Loopback only. Local Gateway forwarding is configured.\n" : "Loopback only. Gateway forwarding is not configured.\n");
    const shutdown = async () => {
      await bridge.close();
      process.exit(0);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (error) {
    process.stderr.write(`Bridge startup failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
