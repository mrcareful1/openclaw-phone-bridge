import path from "node:path";
import os from "node:os";
import { createDeviceStore } from "../src/device-store.mjs";
import { createReplayStore } from "../src/replay-store.mjs";
import { createPairingManager } from "../src/pairing.mjs";
import { createBridgeServer } from "../src/bridge-server.mjs";

const required = ["BRIDGE_DEVICE_STORE_KEY", "BRIDGE_REPLAY_STORE_KEY", "BRIDGE_OWNER_TOKEN"];
const missing = required.filter(name => !process.env[name]);
if (missing.length) {
  process.stderr.write(`Missing required environment secrets: ${missing.join(", ")}\n`);
  process.exitCode = 1;
} else {
  const publicOrigin = process.env.ALTARE_URL;
  const publicMode = Boolean(publicOrigin);
  if (publicMode && (process.env.ALTARE !== "1" || !process.env.SERVER_PORT)) {
    throw new Error("Public bridge mode requires Altare's HTTPS app environment and SERVER_PORT.");
  }
  if (publicMode) {
    const parsedOrigin = new URL(publicOrigin);
    if (parsedOrigin.protocol !== "https:" || !parsedOrigin.hostname.endsWith(".go.altare.global")) {
      throw new Error("Public bridge mode is restricted to an HTTPS Altare app hostname.");
    }
  }
  const stateDir = process.env.BRIDGE_STATE_DIR ||
    (process.env.ALTARE === "1" ? "/data/bridge" : path.join(os.homedir(), ".openclaw-phone-bridge"));
  const port = Number(publicMode ? process.env.SERVER_PORT : (process.env.BRIDGE_PORT || 18790));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Bridge port must be a valid assigned TCP port.");
  }
  if (process.env.ALTARE === "1" && !stateDir.startsWith("/data/")) {
    throw new Error("Altare bridge state must be stored under the configured persistent /data folder.");
  }
  const deviceStore = createDeviceStore({
    filePath: path.join(stateDir, "devices.enc"),
    masterKey: process.env.BRIDGE_DEVICE_STORE_KEY
  });
  const replayStore = createReplayStore({
    filePath: path.join(stateDir, "replays.enc"),
    masterKey: process.env.BRIDGE_REPLAY_STORE_KEY
  });

  // The only caller of approvePairing is the server's owner-token-protected
  // approval route. The pairing manager itself never trusts the device code.
  const pairingManager = createPairingManager({
    deviceStore,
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
    bindHost: publicMode ? "0.0.0.0" : "127.0.0.1",
    publicOrigin
  });

  try {
    const address = await bridge.listen(port);
    process.stdout.write(`Bridge listening on ${publicMode ? "Altare HTTPS edge" : "loopback"} port ${address.port}\n`);
    process.stdout.write(process.env.OPENCLAW_GATEWAY_TOKEN ? "Private Gateway forwarding is configured.\n" : "Gateway forwarding is not configured.\n");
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
