import { GatewayClient } from "@openclaw/gateway-client";
import { validateGatewayEndpoint } from "./endpoint-policy.mjs";

const REQUIRED_HOST_DEPENDENCIES = [
  "loadOrCreateDeviceIdentity",
  "signDevicePayload",
  "publicKeyRawBase64UrlFromPem",
  "loadDeviceAuthToken",
  "storeDeviceAuthToken",
  "clearDeviceAuthToken"
];

function validateHostDependencies(hostDeps) {
  if (!hostDeps || typeof hostDeps !== "object") {
    throw new TypeError("Secure device identity and token storage must be supplied by the host.");
  }
  const missing = REQUIRED_HOST_DEPENDENCIES.filter((name) => typeof hostDeps[name] !== "function");
  if (missing.length) {
    throw new TypeError(`Missing secure host dependencies: ${missing.join(", ")}`);
  }
}

/**
 * Creates an OpenClaw Android operator session using the official Gateway client.
 * Identity and device-token persistence remain owned by the host's secure storage.
 * No pairing is approved automatically and no credential is logged.
 */
export function createGatewaySession(options) {
  if (!options || typeof options !== "object") throw new TypeError("Session options are required.");
  const endpoint = validateGatewayEndpoint(options.url);
  if (!endpoint.ok) {
    const error = new Error(endpoint.message);
    error.code = endpoint.code;
    throw error;
  }
  if (typeof options.token !== "string" && typeof options.password !== "string") {
    throw new TypeError("Provide the configured Gateway token or password.");
  }
  validateHostDependencies(options.hostDeps);

  const deviceIdentity = options.hostDeps.loadOrCreateDeviceIdentity();
  if (!deviceIdentity?.deviceId || !deviceIdentity?.privateKeyPem || !deviceIdentity?.publicKeyPem) {
    throw new Error("The host did not provide a complete persistent device identity.");
  }

  let state = "idle";
  let stopped = false;
  const notifyState = (next, details) => {
    state = next;
    options.onState?.({ state: next, ...details });
  };

  const client = new GatewayClient({
    url: options.url,
    token: options.token,
    password: options.password,
    tlsFingerprint: options.tlsFingerprint,
    deviceIdentity,
    hostDeps: options.hostDeps,
    clientName: "openclaw-android",
    clientDisplayName: options.deviceName ?? "Android companion",
    clientVersion: options.clientVersion ?? "0.1.0",
    platform: "android",
    deviceFamily: "android",
    mode: "ui",
    role: "operator",
    scopes: ["operator.read", "operator.write"],
    onEvent: (event) => options.onEvent?.(event),
    onHelloOk: (hello) => {
      notifyState("connected");
      options.onHelloOk?.(hello);
    },
    onConnectError: (error) => {
      notifyState("connection-error", { code: error?.code ?? "CONNECT_FAILED" });
      options.onConnectError?.(error);
    },
    onClose: (code, reason, info) => {
      if (!stopped) notifyState("disconnected", { code, reason: String(reason ?? "").slice(0, 160) });
      options.onClose?.(code, reason, info);
    }
  });

  return Object.freeze({
    get state() { return state; },
    start() {
      if (stopped) throw new Error("This Gateway session has been closed.");
      if (state !== "idle") return;
      notifyState("connecting");
      client.start();
    },
    request(method, params, requestOptions) {
      if (stopped) return Promise.reject(new Error("Gateway session is closed."));
      if (!client.connected) return Promise.reject(new Error("Gateway session is not connected."));
      return client.request(method, params, requestOptions);
    },
    async close() {
      if (stopped) return;
      stopped = true;
      notifyState("closing");
      await client.stopAndWait();
      notifyState("closed");
    }
  });
}
