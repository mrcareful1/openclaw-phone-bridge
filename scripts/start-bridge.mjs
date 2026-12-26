import path from "node:path";
import os from "node:os";
import { createDeviceStore } from "../src/device-store.mjs";
import { createReplayStore } from "../src/replay-store.mjs";
import { createPairingManager } from "../src/pairing.mjs";
import { createBridgeServer } from "../src/bridge-server.mjs";
import { createOfflineOutbox } from "../src/offline-outbox.mjs";
import { createOfflineOutboxWorker } from "../src/offline-outbox-worker.mjs";

const required = ["BRIDGE_DEVICE_STORE_KEY", "BRIDGE_REPLAY_STORE_KEY", "BRIDGE_OWNER_TOKEN"];
const missing = required.filter(name => !process.env[name]);
let offlineOutbox;
let outboxWorker;
let bridge;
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
  offlineOutbox = createOfflineOutbox({
    filePath: path.join(stateDir, "offline-outbox.enc"),
    masterKey: process.env.BRIDGE_DEVICE_STORE_KEY
  });

  const gatewayUrl = process.env.OPENCLAW_GATEWAY_TOKEN
    ? `http://127.0.0.1:${Number(process.env.OPENCLAW_GATEWAY_PORT || 18789)}`
    : undefined;
  outboxWorker = gatewayUrl ? createOfflineOutboxWorker({
    outbox: offlineOutbox,
    gatewayUrl,
    gatewayToken: process.env.OPENCLAW_GATEWAY_TOKEN
  }) : null;

  // The only caller of approvePairing is the server's owner-token-protected
  // approval route. The pairing manager itself never trusts the device code.
  const pairingManager = createPairingManager({
    deviceStore,
    approveOwner: async () => true
  });
  bridge = createBridgeServer({
    deviceStore,
    replayStore,
    pairingManager,
    ownerToken: process.env.BRIDGE_OWNER_TOKEN,
    gatewayUrl,
    gatewayToken: process.env.OPENCLAW_GATEWAY_TOKEN,
    offlineOutbox
  });

  try {
    const address = await bridge.listen(port);
    outboxWorker?.start();
    process.stdout.write(`Bridge listening on http://${address.host}:${address.port}\n`);
    process.stdout.write(process.env.OPENCLAW_GATEWAY_TOKEN
      ? "Loopback only. Local Gateway forwarding and encrypted offline queue dispatch are configured.\n"
      : "Loopback only. Offline messages can be queued; Gateway dispatch is not configured.\n");
    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      await outboxWorker?.close();
      await bridge.close();
      await offlineOutbox.close();
      process.exit(0);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (error) {
    await outboxWorker?.close().catch(() => {});
    await bridge?.close().catch(() => {});
    await offlineOutbox?.close().catch(() => {});
    process.stderr.write(`Bridge startup failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
