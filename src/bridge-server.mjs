import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { verifyRequestDurable } from "./durable-request-auth.mjs";
import { OWNER_UI_HTML } from "./owner-ui.mjs";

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

function conversationUser(deviceId) {
  return `phone-bridge:${createHash("sha256").update(deviceId, "utf8").digest("hex")}`;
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
  offlineOutbox,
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
  if (offlineOutbox !== undefined &&
      (!offlineOutbox || typeof offlineOutbox.enqueue !== "function" ||
        typeof offlineOutbox.list !== "function" || typeof offlineOutbox.get !== "function" ||
        typeof offlineOutbox.cancel !== "function" || typeof offlineOutbox.purgeTerminal !== "function")) {
    throw new TypeError("Offline outbox must implement enqueue, list, get, cancel, and purgeTerminal.");
  }
  if (typeof ownerToken !== "string" || ownerToken.length < 32) {
    throw new TypeError("Owner token must contain at least 32 characters.");
  }
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1 || maxBodyBytes > MAX_BODY_BYTES) {
    throw new TypeError("maxBodyBytes must be between 1 and 65536.");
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

  function validOfflineChatPayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
        !Array.isArray(payload.messages) || payload.messages.length < 1 ||
        payload.messages.length > 100 || payload.stream === true ||
        (payload.model !== undefined && payload.model !== "openclaw/default") ||
        Object.keys(payload).some(key => !["model", "messages", "temperature", "max_tokens", "top_p", "user"].includes(key)) ||
        (payload.user !== undefined && (typeof payload.user !== "string" ||
          payload.user.length < 1 || payload.user.length > 128 || /[\u0000-\u001f\u007f]/u.test(payload.user)))) {
      return false;
    }
    if (payload.messages.some(message =>
      !message || typeof message !== "object" || Array.isArray(message) ||
      !["system", "user", "assistant"].includes(message.role) ||
      typeof message.content !== "string" || !message.content.trim() || message.content.length > 16_000
    )) return false;
    if (!payload.messages.some(message => message.role === "user")) return false;
    if (payload.temperature !== undefined &&
        (typeof payload.temperature !== "number" || !Number.isFinite(payload.temperature) ||
          payload.temperature < 0 || payload.temperature > 2)) return false;
    if (payload.top_p !== undefined &&
        (typeof payload.top_p !== "number" || !Number.isFinite(payload.top_p) ||
          payload.top_p < 0 || payload.top_p > 1)) return false;
    if (payload.max_tokens !== undefined &&
        (!Number.isSafeInteger(payload.max_tokens) || payload.max_tokens < 1 || payload.max_tokens > 4096)) {
      return false;
    }
    return Buffer.byteLength(JSON.stringify(payload)) <= MAX_BODY_BYTES;
  }

  async function forwardChat(body, response, deviceId) {
    if (!gatewayEndpoint) return json(response, 503, { error: "gateway_not_configured" });
    const payload = parseJson(body);
    if (!Array.isArray(payload.messages) || payload.messages.length < 1 ||
        (payload.model !== undefined && payload.model !== "openclaw/default") ||
        payload.stream === true) {
      return json(response, 400, { error: "invalid_chat_request" });
    }
    payload.model = "openclaw/default";
    // Bind Gateway conversation identity to the authenticated device, never client input.
    payload.user = conversationUser(deviceId);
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
      const url = new URL(request.url, "http://127.0.0.1");
      if (request.headers.host !== `127.0.0.1:${request.socket.localPort}`) {
        return json(response, 400, { error: "invalid_host_header" });
      }
      if (url.search || url.hash) return json(response, 400, { error: "query_or_fragment_not_allowed" });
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
        const body = parseJson(rawBody);
        const requestInfo = pairingManager.requestPairing({ name: body.name });
        return json(response, 201, requestInfo);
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
          requestId: body.requestId
        });
        return json(response, result.ok ? 200 : 403, result);
      }

      if (request.method === "POST" && url.pathname === "/v1/pairing/reject") {
        if (!tokenMatches(request.headers.authorization?.replace(/^Bearer /u, ""), ownerToken)) {
          return json(response, 401, { error: "owner_authentication_required" });
        }
        const body = parseJson(rawBody);
        const rejected = pairingManager.rejectPairing({ requestId: body.requestId });
        return json(response, rejected ? 200 : 404, { ok: rejected });
      }

      if (request.method === "POST" && url.pathname === "/v1/pairing/claim") {
        const body = parseJson(rawBody);
        const result = pairingManager.claimCredential({
          requestId: body.requestId,
          pairingCode: body.pairingCode
        });
        return json(response, result.ok ? 200 : 403, result);
      }

      if (request.method === "POST" && url.pathname === "/v1/devices/revoke") {
        if (!tokenMatches(request.headers.authorization?.replace(/^Bearer /u, ""), ownerToken)) {
          return json(response, 401, { error: "owner_authentication_required" });
        }
        if (typeof deviceStore.revokeDevice !== "function") {
          return json(response, 501, { error: "device_revocation_unavailable" });
        }
        const body = parseJson(rawBody);
        const revoked = await deviceStore.revokeDevice(body.deviceId);
        return json(response, revoked ? 200 : 404, { ok: revoked });
      }

      if (request.method === "POST" && url.pathname === "/v1/offline/outbox/purge") {
        if (!tokenMatches(request.headers.authorization?.replace(/^Bearer /u, ""), ownerToken)) {
          return json(response, 401, { error: "owner_authentication_required" });
        }
        if (!offlineOutbox) return json(response, 503, { error: "offline_outbox_unavailable" });
        const body = rawBody.length ? parseJson(rawBody) : {};
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return json(response, 400, { error: "invalid_outbox_purge_request" });
        }
        const retentionCutoff = Date.now();
        const beforeMs = body.beforeMs ?? retentionCutoff;
        if (!Number.isSafeInteger(beforeMs) || beforeMs > retentionCutoff) {
          return json(response, 400, { error: "invalid_outbox_purge_cutoff" });
        }
        return json(response, 200, {
          removed: await offlineOutbox.purgeTerminal({ beforeMs })
        });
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
        if (request.method === "POST" && url.pathname === "/v1/offline/outbox") {
          if (!offlineOutbox) return json(response, 503, { error: "offline_outbox_unavailable" });
          const body = parseJson(rawBody);
          if (!body || typeof body !== "object" || Array.isArray(body) ||
              typeof body.idempotencyKey !== "string" || !validOfflineChatPayload(body.payload)) {
            return json(response, 400, { error: "invalid_offline_chat_request" });
          }
          const payload = { ...body.payload, model: "openclaw/default", user: conversationUser(device.id) };
          let queued;
          try {
            queued = await offlineOutbox.enqueue({
              deviceId: device.id,
              idempotencyKey: body.idempotencyKey,
              payload
            });
          } catch (error) {
            if (/different payload/u.test(error.message)) {
              return json(response, 409, { error: "idempotency_key_conflict" });
            }
            if (/outbox is full/u.test(error.message)) {
              return json(response, 429, { error: "offline_outbox_full" });
            }
            throw error;
          }
          return json(response, queued.duplicate ? 200 : 202, queued);
        }

        if (request.method === "GET" && url.pathname === "/v1/offline/outbox") {
          if (!offlineOutbox) return json(response, 503, { error: "offline_outbox_unavailable" });
          return json(response, 200, { items: await offlineOutbox.list({ deviceId: device.id }) });
        }

        const outboxItem = url.pathname.match(/^\/v1\/offline\/outbox\/([0-9a-f-]{36})$/u);
        if (outboxItem && request.method === "GET") {
          if (!offlineOutbox) return json(response, 503, { error: "offline_outbox_unavailable" });
          const item = await offlineOutbox.get({ id: outboxItem[1], deviceId: device.id });
          return item ? json(response, 200, item) : json(response, 404, { error: "outbox_item_not_found" });
        }
        if (outboxItem && request.method === "DELETE") {
          if (!offlineOutbox) return json(response, 503, { error: "offline_outbox_unavailable" });
          const cancelled = await offlineOutbox.cancel({ id: outboxItem[1], deviceId: device.id });
          return json(response, cancelled ? 200 : 409, { ok: cancelled });
        }

        if (request.method === "GET" && url.pathname === "/v1/status") {
          return json(response, 200, { ok: true, gateway: await gatewayReadiness() });
        }
        if (request.method === "POST" && url.pathname === "/v1/chat/completions") {
          return forwardChat(rawBody, response, device.id);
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
