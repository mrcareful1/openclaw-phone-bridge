/**
 * Read-only memory access for an authenticated, owner-approved bridge device.
 *
 * The host resolver is the authorization boundary: it must return a scope only
 * when the owner has explicitly granted this device memory-read access. Device
 * IDs and scopes are never accepted from request bodies.
 */
export function createDeviceMemoryReader({ store, resolveAuthorizedScope } = {}) {
  if (!store || typeof store.getCurrent !== "function") {
    throw new TypeError("An encrypted memory store is required.");
  }
  if (typeof resolveAuthorizedScope !== "function") {
    throw new TypeError("A trusted device memory-scope resolver is required.");
  }

  return Object.freeze({
    async readForDevice({ device } = {}) {
      if (!device || typeof device.id !== "string" || !device.id.trim()) {
        throw new TypeError("An authenticated device identity is required.");
      }
      let scope;
      try {
        scope = await resolveAuthorizedScope({ deviceId: device.id });
      } catch {
        throw new Error("Memory scope authorization failed.");
      }
      if (!scope || typeof scope !== "object" ||
          typeof scope.ownerId !== "string" || !scope.ownerId.trim() ||
          !["person", "project", "business", "owner"].includes(scope.subjectType) ||
          typeof scope.subjectId !== "string" || !scope.subjectId.trim() ||
          typeof scope.namespace !== "string" || !scope.namespace.trim()) {
        throw new Error("This device has no owner-authorized memory scope.");
      }
      return store.getCurrent({ scope });
    }
  });
}
