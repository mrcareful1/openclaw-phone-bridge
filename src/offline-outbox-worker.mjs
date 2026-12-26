const MAX_RESPONSE_BYTES = 1024 * 1024;

function parseLoopbackUrl(value) {
  let url;
  try { url = new URL(value); } catch {
    throw new TypeError("Gateway URL must be a valid loopback URL.");
  }
  const port = Number(url.port);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" ||
      !Number.isInteger(port) || port < 1 || port > 65_535 ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new TypeError("Outbox worker may connect only to the loopback Gateway.");
  }
  return url;
}

async function readJsonBounded(response) {
  if (!response.body) throw new Error("gateway_response_missing");
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_RESPONSE_BYTES) {
      throw new Error("gateway_response_too_large");
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  const value = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("gateway_response_invalid");
  }
  return value;
}

/**
 * Single-flight, at-most-once dispatcher for the encrypted offline outbox.
 * It never retries an item after an ambiguous network/server outcome. A
 * process restart converts an in-flight item to unknown; provider-side
 * idempotency is sent as a hint but is never assumed to exist.
 */
export function createOfflineOutboxWorker({
  outbox,
  gatewayUrl,
  gatewayToken,
  fetchImpl = globalThis.fetch,
  intervalMs = 5_000
}) {
  if (!outbox || typeof outbox.list !== "function" ||
      typeof outbox.claimNext !== "function" || typeof outbox.markDelivered !== "function" ||
      typeof outbox.markUnknown !== "function" ||
      typeof outbox.markFailed !== "function") {
    throw new TypeError("A durable offline outbox is required.");
  }
  const endpoint = parseLoopbackUrl(gatewayUrl);
  if (typeof gatewayToken !== "string" || gatewayToken.length < 24) {
    throw new TypeError("A private Gateway token is required.");
  }
  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1_000 || intervalMs > 60_000) {
    throw new RangeError("Outbox worker interval must be between 1 and 60 seconds.");
  }

  let timer = null;
  let active = null;
  let closed = false;

  async function runOnce() {
    if (closed) return { status: "closed" };
    if (active) return { status: "busy" };
    active = (async () => {
      let claimed = null;
      try {
        const pending = await outbox.list();
        if (!pending.some(item => item.status === "queued")) return { status: "idle" };

        let ready;
        try {
          ready = await fetchImpl(new URL("/readyz", endpoint), {
            method: "GET",
            redirect: "error",
            signal: AbortSignal.timeout(2_000)
          });
        } catch {
          return { status: "gateway_not_ready" };
        }
        if (!ready.ok) {
          await ready.body?.cancel().catch(() => {});
          return { status: "gateway_not_ready" };
        }
        await ready.body?.cancel().catch(() => {});

        claimed = await outbox.claimNext();
        if (!claimed) return { status: "idle" };

        let response;
        try {
          response = await fetchImpl(new URL("/v1/chat/completions", endpoint), {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(30_000),
            headers: {
              authorization: `Bearer ${gatewayToken}`,
              "content-type": "application/json",
              accept: "application/json",
              "idempotency-key": claimed.idempotencyKey
            },
            body: JSON.stringify(claimed.payload)
          });
        } catch {
          await outbox.markUnknown({
            id: claimed.id,
            claimToken: claimed.claimToken,
            reason: "gateway_transport_unknown"
          });
          return { status: "unknown", id: claimed.id };
        }

        if (response.status >= 200 && response.status < 300) {
          try {
            const result = await readJsonBounded(response);
            await outbox.markDelivered({
              id: claimed.id,
              claimToken: claimed.claimToken,
              response: result,
              responseStatus: response.status
            });
            return { status: "delivered", id: claimed.id };
          } catch {
            await outbox.markUnknown({
              id: claimed.id,
              claimToken: claimed.claimToken,
              reason: "gateway_response_unknown"
            });
            return { status: "unknown", id: claimed.id };
          }
        }

        if (response.status >= 400 && response.status < 500) {
          await response.body?.cancel().catch(() => {});
          await outbox.markFailed({
            id: claimed.id,
            claimToken: claimed.claimToken,
            reason: `gateway_http_${response.status}`
          });
          return { status: "failed", id: claimed.id };
        }

        await response.body?.cancel().catch(() => {});
        await outbox.markUnknown({
          id: claimed.id,
          claimToken: claimed.claimToken,
          reason: `gateway_http_${response.status}_unknown`
        });
        return { status: "unknown", id: claimed.id };
      } catch {
        if (claimed) {
          await outbox.markUnknown({
            id: claimed.id,
            claimToken: claimed.claimToken,
            reason: "worker_internal_outcome_unknown"
          }).catch(() => {});
          return { status: "unknown", id: claimed.id };
        }
        return { status: "error" };
      }
    })();

    try { return await active; }
    finally { active = null; }
  }

  function start() {
    if (closed) throw new Error("Outbox worker is closed.");
    if (timer) return;
    void runOnce();
    timer = setInterval(() => { void runOnce(); }, intervalMs);
    timer.unref?.();
  }

  async function close() {
    if (closed) return;
    closed = true;
    if (timer) clearInterval(timer);
    timer = null;
    if (active) await active;
  }

  return Object.freeze({ runOnce, start, close });
}
