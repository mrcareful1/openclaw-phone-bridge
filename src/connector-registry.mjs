import { validateConnectorManifest } from "./connector-policy.mjs";

const TRANSITIONS = Object.freeze({
  discovered: new Set(["reviewed", "removed"]),
  reviewed: new Set(["available", "suspended", "removed"]),
  available: new Set(["awaiting_owner_authentication", "suspended", "removed"]),
  awaiting_owner_authentication: new Set(["connected", "available", "suspended"]),
  connected: new Set(["authorised", "revoked", "suspended"]),
  authorised: new Set(["tested", "revoked", "suspended"]),
  tested: new Set(["operational", "degraded", "suspended", "revoked"]),
  operational: new Set(["degraded", "suspended", "revoked"]),
  degraded: new Set(["operational", "suspended", "revoked"]),
  suspended: new Set(["reviewed", "revoked", "removed"]),
  revoked: new Set(["removed"]),
  removed: new Set()
});

const OWNER_GATED = new Set(["connected", "authorised"]);
const EVIDENCE_GATED = new Set(["tested", "operational"]);

function copy(value) {
  return structuredClone(value);
}

/**
 * In-memory metadata registry only. It never loads, imports, or executes
 * connector code and it never stores credentials or access tokens.
 */
export function createConnectorRegistry() {
  const records = new Map();
  const events = [];

  function requireId(id) {
    if (typeof id !== "string" || !records.has(id)) {
      throw new Error("Connector is not registered.");
    }
  }

  return Object.freeze({
    register(manifest) {
      const validated = validateConnectorManifest(manifest);
      if (records.has(validated.id)) throw new Error("Connector ID is already registered.");
      const record = {
        manifest: { ...copy(validated), lifecycle: "discovered" },
        lifecycle: "discovered",
        registeredAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      records.set(validated.id, record);
      events.push({
        connectorId: validated.id,
        from: null,
        to: "discovered",
        at: record.registeredAt
      });
      return copy(record);
    },

    get(id) {
      requireId(id);
      return copy(records.get(id));
    },

    list({ lifecycle, category, query } = {}) {
      const normalizedQuery = typeof query === "string" ? query.trim().toLowerCase() : "";
      return [...records.values()]
        .filter(record => !lifecycle || record.lifecycle === lifecycle)
        .filter(record => !category || record.manifest.categories.includes(category))
        .filter(record => !normalizedQuery ||
          record.manifest.id.toLowerCase().includes(normalizedQuery) ||
          record.manifest.name.toLowerCase().includes(normalizedQuery) ||
          record.manifest.publisher.name.toLowerCase().includes(normalizedQuery))
        .map(copy);
    },

    transition(id, next, { ownerApproved = false, evidence } = {}) {
      requireId(id);
      const record = records.get(id);
      const allowed = TRANSITIONS[record.lifecycle];
      if (!allowed?.has(next)) {
        throw new Error(`Connector lifecycle transition not allowed: ${record.lifecycle} -> ${next}.`);
      }
      if (OWNER_GATED.has(next) && ownerApproved !== true) {
        throw new Error("Owner approval is required for this connection-state transition.");
      }
      if (EVIDENCE_GATED.has(next) &&
          (typeof evidence !== "string" || !evidence.trim() || evidence.length > 1000)) {
        throw new Error("Verification evidence is required for this lifecycle transition.");
      }
      const previous = record.lifecycle;
      record.lifecycle = next;
      record.manifest.lifecycle = next;
      record.updatedAt = new Date().toISOString();
      events.push({
        connectorId: id,
        from: previous,
        to: next,
        at: record.updatedAt,
        evidence: EVIDENCE_GATED.has(next) ? evidence.trim() : undefined
      });
      return copy(record);
    },

    history(id) {
      requireId(id);
      return events.filter(event => event.connectorId === id).map(copy);
    }
  });
}
