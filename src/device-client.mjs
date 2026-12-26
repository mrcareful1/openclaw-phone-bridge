const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/u;

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/gu, "").replace(/\+/gu, "-").replace(/\//gu, "_");
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/gu, "+").replace(/_/gu, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function hex(bytes) {
  return [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
}

/**
 * Browser/Android-WebView client. credentialStore MUST be backed by the
 * platform secure keystore; this module deliberately provides no localStorage
 * or plaintext persistence fallback.
 */
export function createBridgeDeviceClient({
  baseUrl = "http://127.0.0.1:18790",
  credentialStore,
  fetchImpl = globalThis.fetch,
  cryptoImpl = globalThis.crypto
} = {}) {
  let endpoint;
  try { endpoint = new URL(baseUrl); } catch {
    throw new TypeError("Bridge URL must be a valid loopback URL.");
  }
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" ||
      endpoint.username || endpoint.password || endpoint.pathname !== "/" ||
      endpoint.search || endpoint.hash) {
    throw new TypeError("Only a loopback HTTP bridge URL is allowed.");
  }
  if (!credentialStore || typeof credentialStore.getCredential !== "function" ||
      typeof credentialStore.setCredential !== "function" ||
      typeof credentialStore.deleteCredential !== "function") {
    throw new TypeError("A platform secure credential store is required.");
  }
  if (typeof fetchImpl !== "function" || !cryptoImpl?.subtle ||
      typeof cryptoImpl.getRandomValues !== "function") {
    throw new TypeError("Fetch and Web Crypto are required.");
  }

  async function post(path, payload) {
    const response = await fetchImpl(new URL(path, endpoint), {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({ error: "invalid_server_response" }));
    if (!response.ok) throw new Error(data.error || `Bridge request failed (${response.status}).`);
    return data;
  }

  const authenticatedRequest = async ({ method, path, body = "" }) => {
      if (typeof method !== "string" || !/^[A-Z]{3,10}$/u.test(method) ||
          typeof path !== "string" || !path.startsWith("/v1/") ||
          /[\r\n?#]/u.test(path) || typeof body !== "string") {
        throw new TypeError("Invalid authenticated bridge request.");
      }
      const stored = await credentialStore.getCredential();
      if (!stored || typeof stored.deviceId !== "string" || !KEY_PATTERN.test(stored.credential || "")) {
        throw new Error("This device is not paired.");
      }
      const timestamp = Date.now();
      const nonceBytes = cryptoImpl.getRandomValues(new Uint8Array(18));
      const nonce = bytesToBase64Url(nonceBytes);
      if (!NONCE_PATTERN.test(nonce)) throw new Error("Could not generate a valid request nonce.");
      const bodyBytes = new TextEncoder().encode(body);
      const digest = new Uint8Array(await cryptoImpl.subtle.digest("SHA-256", bodyBytes));
      const canonical = [method, path, String(timestamp), nonce, hex(digest)].join("\n");
      const key = await cryptoImpl.subtle.importKey(
        "raw", base64UrlToBytes(stored.credential),
        { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
      );
      const signatureBytes = new Uint8Array(await cryptoImpl.subtle.sign(
        "HMAC", key, new TextEncoder().encode(canonical)
      ));
      const response = await fetchImpl(new URL(path, endpoint), {
        method,
        redirect: "error",
        headers: {
          "content-type": "application/json",
          "x-bridge-device": stored.deviceId,
          "x-bridge-timestamp": String(timestamp),
          "x-bridge-nonce": nonce,
          "x-bridge-signature": bytesToBase64Url(signatureBytes)
        },
        body: method === "GET" || method === "HEAD" ? undefined : body,
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({ error: "invalid_server_response" }));
      if (!response.ok) throw new Error(data.error || `Bridge request failed (${response.status}).`);
      return data;
      };

  return Object.freeze({
    async requestPairing(name) {
      if (typeof name !== "string" || !name.trim() || name.length > 80) {
        throw new TypeError("Device name must contain 1–80 characters.");
      }
      const result = await post("/v1/pairing/request", { name: name.trim() });
      if (typeof result.requestId !== "string" || !/^\d{8}$/u.test(result.pairingCode)) {
        throw new Error("Bridge returned an invalid pairing challenge.");
      }
      return { requestId: result.requestId, pairingCode: result.pairingCode, expiresAt: result.expiresAt };
    },

    async claimPairing({ requestId, pairingCode }) {
      if (typeof requestId !== "string" || !requestId || !/^\d{8}$/u.test(pairingCode)) {
        throw new TypeError("A pairing request ID and eight-digit code are required.");
      }
      const result = await post("/v1/pairing/claim", { requestId, pairingCode });
      if (!result.ok || !result.device?.id || !KEY_PATTERN.test(result.credential || "")) {
        throw new Error("Pairing claim response is invalid.");
      }
      await credentialStore.setCredential({
        deviceId: result.device.id,
        credential: result.credential
      });
      return { device: result.device };
    },

    async clearCredential() {
      await credentialStore.deleteCredential();
    },

    createQueueIdempotencyKey() {
      return bytesToBase64Url(cryptoImpl.getRandomValues(new Uint8Array(32)));
    },

    async queueChat({ messages, temperature, max_tokens, top_p, idempotencyKey } = {}) {
      const key = idempotencyKey || bytesToBase64Url(cryptoImpl.getRandomValues(new Uint8Array(32)));
      if (!/^[A-Za-z0-9_-]{16,128}$/u.test(key)) {
        throw new TypeError("Offline queue idempotency key is invalid.");
      }
      const stored = await credentialStore.getCredential();
      if (!stored || typeof stored.deviceId !== "string" || !KEY_PATTERN.test(stored.credential || "")) {
        throw new Error("This device is not paired.");
      }
      const sessionDigest = new Uint8Array(await cryptoImpl.subtle.digest(
        "SHA-256", new TextEncoder().encode(stored.deviceId)
      ));
      const conversationUser = `phone-bridge:${hex(sessionDigest)}`;
      sessionDigest.fill(0);
      const payload = { model: "openclaw/default", user: conversationUser, messages };
      if (temperature !== undefined) payload.temperature = temperature;
      if (max_tokens !== undefined) payload.max_tokens = max_tokens;
      if (top_p !== undefined) payload.top_p = top_p;
      try {
        const result = await authenticatedRequest({
          method: "POST",
          path: "/v1/offline/outbox",
          body: JSON.stringify({ idempotencyKey: key, payload })
        });
        return { ...result, idempotencyKey: key };
      } catch (cause) {
        const error = new Error(cause?.message || "Offline queue submission failed.", { cause });
        error.idempotencyKey = key;
        throw error;
      }
    },

    async listQueued() {
      return authenticatedRequest({ method: "GET", path: "/v1/offline/outbox" });
    },

    async getQueued(id) {
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/iu.test(id)) {
        throw new TypeError("Offline queue item ID is invalid.");
      }
      return authenticatedRequest({ method: "GET", path: `/v1/offline/outbox/${id}` });
    },

    async cancelQueued(id) {
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/iu.test(id)) {
        throw new TypeError("Offline queue item ID is invalid.");
      }
      return authenticatedRequest({ method: "DELETE", path: `/v1/offline/outbox/${id}` });
    },

    async request(options) {
      return authenticatedRequest(options);
    }
  });
}
