import { isIP } from "node:net";

function isPrivateIPv4(host) {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254);
}

function isPrivateIPv6(host) {
  const value = host.toLowerCase().replace(/^\[|\]$/g, "");
  return value === "::1" || value.startsWith("fc") || value.startsWith("fd") ||
    value.startsWith("fe8") || value.startsWith("fe9") ||
    value.startsWith("fea") || value.startsWith("feb");
}

function isLocalHost(host) {
  const value = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (value === "localhost" || value.endsWith(".local")) return true;
  const version = isIP(value);
  return version === 4 ? isPrivateIPv4(value) : version === 6 && isPrivateIPv6(value);
}

/**
 * Validate an Android companion Gateway URL against OpenClaw's transport rules.
 * Never returns credentials, query strings, or fragments.
 */
export function validateGatewayEndpoint(input) {
  if (typeof input !== "string" || input.trim() === "") {
    return { ok: false, code: "empty", message: "Enter a Gateway URL." };
  }

  let url;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, code: "invalid_url", message: "Enter a valid Gateway URL." };
  }

  if (url.protocol !== "wss:" && url.protocol !== "ws:") {
    return { ok: false, code: "unsupported_scheme", message: "Use wss:// or ws://." };
  }
  if (!url.hostname || url.username || url.password) {
    return { ok: false, code: "unsafe_url", message: "The URL must include a host and must not embed credentials." };
  }
  if (url.protocol === "ws:" && !isLocalHost(url.hostname)) {
    return { ok: false, code: "insecure_remote", message: "Remote Gateway connections require wss:// with trusted TLS." };
  }

  return {
    ok: true,
    protocol: url.protocol,
    host: url.hostname,
    port: url.port || (url.protocol === "wss:" ? "443" : "80"),
    path: url.pathname || "/",
    transport: url.protocol === "wss:" ? "secure-websocket" : "private-network-websocket",
    access: url.protocol === "ws:" && !["localhost", "127.0.0.1", "::1"].includes(url.hostname.toLowerCase())
      ? "limited"
      : "gateway-policy",
    secretMaterialIncluded: false
  };
}
