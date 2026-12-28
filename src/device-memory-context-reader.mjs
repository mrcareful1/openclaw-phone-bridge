/**
 * Read-only, owner-consented memory context for the authenticated device's
 * OpenClaw chat requests. Sensitive records are excluded by default.
 */
export function createDeviceMemoryContextReader({
  store,
  resolveAuthorizedContextScope,
  maxRecords = 30,
  maxCharacters = 16_000
} = {}) {
  if (!store || typeof store.getCurrent !== "function") throw new TypeError("An encrypted memory store is required.");
  if (typeof resolveAuthorizedContextScope !== "function") throw new TypeError("A trusted model-context scope resolver is required.");
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 1 || maxRecords > 100) throw new TypeError("maxRecords must be between 1 and 100.");
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1_000 || maxCharacters > 64_000) throw new TypeError("maxCharacters must be between 1000 and 64000.");

  return Object.freeze({
    async readContextForDevice({ device } = {}) {
      if (!device || typeof device.id !== "string" || !device.id.trim()) throw new TypeError("An authenticated device identity is required.");
      let scope;
      try { scope = await resolveAuthorizedContextScope({ deviceId: device.id }); }
      catch { throw new Error("Model-context scope authorization failed."); }
      if (!scope) return [];
      if (typeof scope !== "object" || !scope.ownerId || !["person", "project", "business", "owner"].includes(scope.subjectType) ||
          !scope.subjectId || !scope.namespace) {
        throw new Error("The device has no valid owner-authorized model-context scope.");
      }
      const records = await store.getCurrent({ scope });
      if (!Array.isArray(records)) throw new Error("Memory context reader returned invalid records.");
      const safe = records.filter(record => record && record.sensitivity !== "sensitive");
      if (safe.length > maxRecords) throw new Error("Authorized memory context exceeds the record limit.");
      const context = safe.map(({ memoryId, content, source, status, sensitivity, confidence, createdAt, expiresAt }) => ({
        memoryId, content, source, status, sensitivity, confidence, createdAt, expiresAt
      }));
      if (JSON.stringify(context).length > maxCharacters) throw new Error("Authorized memory context exceeds the size limit.");
      return context;
    }
  });
}
