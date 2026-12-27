import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { verifyRequestDurable } from "./durable-request-auth.mjs";
import { OWNER_UI_HTML } from "./owner-ui.mjs";

const HOST = "127.0.0.1";
const PUBLIC_HOST = "0.0.0.0";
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
 * Loopback-only bridge control API and optional local OpenClaw chat forwarder.
 * Keep ownerToken and gatewayToken out of source control.
 */
export function createBridgeServer({
  deviceStore,
  replayStore,
  pairingManager,
  ownerToken,
  gatewayUrl,
  gatewayToken,
  maxBodyBytes = MAX_BODY_BYTES,
  bindHost = HOST,
  publicOrigin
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
  if (bindHost !== HOST && bindHost !== PUBLIC_HOST) {
    throw new TypeError("Bridge bind host must be loopback or the explicit public-interface mode.");
  }
  let publicEndpoint = null;
  if (bindHost === PUBLIC_HOST) {
    try { publicEndpoint = new URL(publicOrigin); } catch {
      throw new TypeError("Public bridge mode requires a valid HTTPS publicOrigin.");
    }
    if (publicEndpoint.protocol !== "https:" || publicEndpoint.username || publicEndpoint.password ||
        publicEndpoint.pathname !== "/" || publicEndpoint.search || publicEndpoint.hash) {
      throw new TypeError("Public bridge origin must be an HTTPS origin without path, query or credentials.");
    }
  } else if (publicOrigin !== undefined) {
    throw new TypeError("publicOrigin is allowed only in explicit public-interface mode.");
  }
  const rateBuckets = new Map();
  function allowRate(key, limit, windowMs) {
    const now = Date.now();
    for (const [bucketKey, bucket] of rateBuckets) {
      if (bucket.resetAt <= now) rateBuckets.delete(bucketKey);
    }
    let bucket = rateBuckets.get(key);
    if (!bucket) {
      if (rateBuckets.size >= 2048) return false;
      bucket = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, bucket);
    }
    if (bucket.count >= limit) return false;
    bucket.count += 1;
    return true;
  }
  function requireOwner(request, response) {
    const bucket = `owner-auth:${request.socket.remoteAddress || "unknown"}`;
    if (!allowRate(bucket, 30, 60_000)) {
      json(response, 429, { error: "owner_authentication_rate_limited" });
      return false;
    }
    if (!tokenMatches(request.headers.authorization?.replace(/^Bearer /u, ""), ownerToken)) {
      json(response, 401, { error: "owner_authentication_required" });
      return false;
    }
    return true;
  }
  let gatewayEndpoint = null;
  if (gatewayUrl !== undefined || gatewayToken !== undefined) {
    let parsed;
    try { parsed = new URL(gatewayUrl); } catch {
      throw new TypeError("Gateway URL must be a valid loopback HTTP URL.");
    }
    if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" ||
        parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash ||
        typeof gatewayToken !== "string" || gatewayToken.length < 24) {
      throw new TypeError("Gateway must use a loopback HTTP URL and a valid private token.");
    }
    gatewayEndpoint = parsed;
  }

  async function gatewayReadiness() {
    if (!gatewayEndpoint) return "not_connected";
    try {
      const result = await fetch(new URL("/readyz", gatewayEndpoint), {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(2000)
      });
      return result.ok ? "ready" : "not_ready";
    } catch {
      return "not_ready";
    }
  }

  async function forwardChat(body, response) {
    if (!gatewayEndpoint) return json(response, 503, { error: "gateway_not_configured" });
    const payload = parseJson(body);
    if (Object.keys(payload).some(key => key !== "model" && key !== "messages") ||
        !Array.isArray(payload.messages) || payload.messages.length < 1 ||
        payload.messages.length > 20 ||
        (payload.model !== undefined && payload.model !== "openclaw/default") ||
        payload.messages.some(message =>
          !message || typeof message !== "object" || Array.isArray(message) ||
          Object.keys(message).some(key => key !== "role" && key !== "content") ||
          message.role !== "user" || typeof message.content !== "string" ||
          !message.content.trim() || message.content.length > 8000)) {
      return json(response, 400, { error: "invalid_chat_request" });
    }
    payload.model = "openclaw/default";
    let upstream;
    try {
      upstream = await fetch(new URL("/v1/chat/completions", gatewayEndpoint), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          authorization: `Bearer ${gatewayToken}`,
          "content-type": "application/json",
          accept: "application/json"
        },
        body: JSON.stringify(payload)
      });
    } catch {
      return json(response, 502, { error: "gateway_unavailable" });
    }
    const chunks = [];
    let total = 0;
    if (upstream.body) {
      for await (const chunk of upstream.body) {
        total += chunk.length;
        if (total > 1024 * 1024) {
          upstream.body.cancel().catch(() => {});
          return json(response, 502, { error: "gateway_response_too_large" });
        }
        chunks.push(chunk);
      }
    }
    const output = Buffer.concat(chunks);
    response.writeHead(upstream.status, {
      "content-type": upstream.headers.get("content-type") || "application/json",
      "content-length": output.length,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    });
    response.end(output);
  }

  async function handler(request, response) {
    try {
      if (typeof request.url !== "string" || !request.url.startsWith("/")) {
        return json(response, 400, { error: "invalid_request_target" });
      }
      const url = new URL(request.url, "http://127.0.0.1");
      if (publicEndpoint) {
        if (request.headers.host !== publicEndpoint.host ||
            request.headers["x-forwarded-proto"] !== "https" ||
            (request.headers["x-forwarded-host"] !== undefined && request.headers["x-forwarded-host"] !== publicEndpoint.host) ||
            (request.headers.origin !== undefined && request.headers.origin !== publicEndpoint.origin)) {
          return json(response, 400, { error: "invalid_public_origin_or_transport" });
        }
        response.setHeader("strict-transport-security", "max-age=300");
      } else if (request.headers.host !== `127.0.0.1:${request.socket.localPort}`) {
        return json(response, 400, { error: "invalid_host_header" });
      }
      if (url.search || url.hash) return json(response, 400, { error: "query_or_fragment_not_allowed" });
      if (!allowRate(`incoming:${request.socket.remoteAddress || "unknown"}`, 600, 60_000)) {
        return json(response, 429, { error: "request_rate_limited" });
      }
      const rawBody = await readBody(request, maxBodyBytes);

      if (request.method === "GET" && url.pathname === "/owner") {
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
          "x-content-type-options": "nosniff"
        });
        return response.end(OWNER_UI_HTML);
      }

      if (request.method === "GET" && url.pathname === "/healthz") {
        return json(response, 200, { ok: true, service: "openclaw-phone-bridge", gateway: await gatewayReadiness() });
      }

      if (request.method === "POST" && url.pathname === "/v1/pairing/request") {
        if (!allowRate(`pairing-request:${request.socket.remoteAddress || "unknown"}`, 5, 60_000)) {
          return json(response, 429, { error: "pairing_request_rate_limited" });
        }
        const body = parseJson(rawBody);
        const requestInfo = pairingManager.requestPairing({ name: body.name });
        return json(response, 201, requestInfo);
      }


      if (request.method === "GET" && url.pathname === "/v1/pairing/pending") {
        if (!requireOwner(request, response)) return;
        return json(response, 200, { pending: pairingManager.listPending() });
      }

      if (request.method === "POST" && url.pathname === "/v1/pairing/approve") {
        if (!requireOwner(request, response)) return;
        const body = parseJson(rawBody);
        const result = await pairingManager.approvePairing({
          requestId: body.requestId
        });
        return json(response, result.ok ? 200 : 403, result);
      }

      if (request.method === "POST" && url.pathname === "/v1/pairing/reject") {
        if (!requireOwner(request, response)) return;
        const body = parseJson(rawBody);
        const rejected = pairingManager.rejectPairing({ requestId: body.requestId });
        return json(response, rejected ? 200 : 404, { ok: rejected });
      }

      if (request.method === "POST" && url.pathname === "/v1/pairing/claim") {
        if (!allowRate(`pairing-claim:${request.socket.remoteAddress || "unknown"}`, 10, 60_000)) {
          return json(response, 429, { error: "pairing_claim_rate_limited" });
        }
        const body = parseJson(rawBody);
        const result = await pairingManager.claimCredential({
          requestId: body.requestId,
          pairingCode: body.pairingCode
        });
        return json(response, result.ok ? 200 : 403, result);
      }

      if (request.method === "POST" && url.pathname === "/v1/devices/revoke") {
        if (!requireOwner(request, response)) return;
        if (typeof deviceStore.revokeDevice !== "function") {
          return json(response, 501, { error: "device_revocation_unavailable" });
        }
        const body = parseJson(rawBody);
        const revoked = await deviceStore.revokeDevice(body.deviceId);
        return json(response, revoked ? 200 : 404, { ok: revoked });
      }

      if (request.method === "GET" && url.pathname === "/v1/devices") {
        if (!requireOwner(request, response)) return;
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
          return json(response, 200, { ok: true, gateway: await gatewayReadiness() });
        }
        if (request.method === "POST" && url.pathname === "/v1/chat/completions") {
          if (!allowRate(`chat-device:${device.id}`, 30, 60_000)) {
            return json(response, 429, { error: "device_chat_rate_limited" });
          }
          return forwardChat(rawBody, response);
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
        server.listen(port, bindHost, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      const address = server.address();
      return { host: bindHost, port: address.port };
    },
    async close() {
      if (!server.listening) return;
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
}
