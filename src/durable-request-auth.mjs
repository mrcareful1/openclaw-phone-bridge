import { verifyRequest, REQUEST_AUTH_MAX_SKEW_MS } from "./request-auth.mjs";

/**
 * Durable replay-aware verifier. deviceId MUST come from the trusted device
 * registry lookup for the key used to verify this request, never from the
 * unauthenticated request body.
 */
export async function verifyRequestDurable(input, { nowMs = Date.now(), replayStore, deviceId } = {}) {
  if (!replayStore || typeof replayStore.claimNonce !== "function") {
    throw new TypeError("A durable replay store is required.");
  }
  if (typeof deviceId !== "string" || !deviceId) {
    throw new TypeError("A trusted authenticated device ID is required.");
  }

  const verified = verifyRequest(input, { nowMs, seenNonces: new Map() });
  if (!verified.ok) return verified;

  const claim = await replayStore.claimNonce({
    deviceId,
    nonce: input.nonce,
    nowMs,
    expiresAt: input.timestamp + REQUEST_AUTH_MAX_SKEW_MS
  });
  return claim.ok ? { ok: true } : claim;
}
