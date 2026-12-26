import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { verifyRequestDurable } from "./durable-request-auth.mjs";

const HOST = "127.0.0.1";
const MAX_BODY_BYTES = 64 * 1024;

function json(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(body);
}

function tokenMatches(supplied, expected) {
  if (typeof supplied !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Request body too large."), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseJson(buffer) {
  if (!buffer.length) return {};
  try {
    const value = JSON.parse(buffer.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw Object.assign(new Error("Request body must be a JSON object."), { status: 400 });
  }
}

/**
 * Loopback-only bridge control API. This is not a public listener and does not
 * forward messages to OpenClaw yet. Keep ownerToken out of source control.
 */
export function createBridgeServer({
  deviceStore,
  replayStore,
  pairingManager,
  ownerToken,
  maxBodyBytes = MAX_BODY_BYTES
}) {
  if (!deviceStore || typeof deviceStore.getDevice !== "function" ||
      typeof deviceStore.listDevices !== "function") {
    throw new TypeError("A device registry is required.");
  }
  if (!replayStore || typeof replayStore.claimNonce !== "function") {
    throw new TypeError("A durable replay store is required.");
  }
  if (!pairingManager || typeof pairingManager.requestPairing !== "function" ||
      typeof pairingManager.approvePairing !== "function") {
    throw new TypeError("A pairing manager is required.");
  }
  if (typeof ownerToken !== "string" || ownerToken.length < 32) {
    throw new TypeError("Owner token must contain at least 32 characters.");
  }
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1 || maxBodyBytes > MAX_BODY_BYTES) {
    throw new TypeError("maxBodyBytes must be between 1 and 65536.");
  }

  async function handler(request, response) {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      if (url.search || url.hash) return json(response, 400, { error: "query_or_fragment_not_allowed" });
      const rawBody = await readBody(request, maxBodyBytes);

      if (request.method === "GET" && url.pathname === "/healthz") {
        return json(response, 200, { ok: true, service: "openclaw-phone-bridge", gateway: "not_connected" });
      }

      if (request.method === "POST" && url.pathname === "/v1/pairing/request") {
        const body = parseJson(rawBody);
        const requestInfo = pairingManager.requestPairing({ name: body.name });
        return json(response, 201, requestInfo);
      }

      if (request.headers.host !== "127.0.0.1" && request.headers.host !== "127.0.0.1:0") {
        return json(response, 400, { error: "invalid_host_header" });
      }

      if (request.method === "GET" && url.pathname === "/v1/pairing/pending") {
        if (!tokenMatches(request.headers.authorization?.replace(/^Bearer /u, ""), ownerToken)) {
          return json(response, 401, { error: "owner_authentication_required" });
        }
        return json(response, 200, { pending: pairingManager.listPending() });
      }

      if (request.method === "POST" && url.pathname === "/v1/pairing/approve") {
        if (!tokenMatches(request.headers.authorization?.replace(/^Bearer /u, ""), ownerToken)) {
          return json(response, 401, { error: "owner_authentication_required" });
        }
        const body = parseJson(rawBody);
        const result = await pairingManager.approvePairing({
          requestId: body.requestId,
          pairingCode: body.pairingCode
        });
        return json(response, result.ok ? 200 : 403, result);
      }

      if (request.method === "GET" && url.pathname === "/v1/devices") {
        if (!tokenMatches(request.headers.authorization?.replace(/^Bearer /u, ""), ownerToken)) {
          return json(response, 401, { error: "owner_authentication_required" });
        }
        return json(response, 200, { devices: await deviceStore.listDevices() });
      }

      if (url.pathname.startsWith("/v1/")) {
        const deviceId = request.headers["x-bridge-device"];
        const device = typeof deviceId === "string" ? await deviceStore.getDevice(deviceId) : null;
        if (!device) return json(response, 401, { error: "device_authentication_failed" });

        const timestamp = Number(request.headers["x-bridge-timestamp"]);
        const nonce = request.headers["x-bridge-nonce"];
        const signature = request.headers["x-bridge-signature"];
        if (!Number.isSafeInteger(timestamp) || typeof nonce !== "string" || typeof signature !== "string") {
          return json(response, 401, { error: "device_authentication_failed" });
        }
        const verified = await verifyRequestDurable({
          key: device.key,
          method: request.method,
          path: url.pathname,
          timestamp,
          nonce,
          signature,
          body: rawBody
        }, { replayStore, deviceId: device.id });
        if (!verified.ok) return json(response, 401, { error: verified.reason });
        if (request.method === "GET" && url.pathname === "/v1/status") {
          return json(response, 200, { ok: true, gateway: "not_connected" });
        }
      }

      return json(response, 404, { error: "not_found" });
    } catch (error) {
      return json(response, Number.isInteger(error.status) ? error.status : 500, {
        error: Number.isInteger(error.status) ? error.message : "internal_error"
      });
    }
  }

  const server = createServer(handler);
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.keepAliveTimeout = 5_000;

  return Object.freeze({
    server,
    async listen(port = 0) {
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new TypeError("Port must be an integer between 0 and 65535.");
      }
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, HOST, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      const address = server.address();
      return { host: HOST, port: address.port };
    },
    async close() {
      if (!server.listening) return;
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
}
