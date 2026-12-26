const ID_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/u;
const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;
const RISK_LEVELS = new Set([
  "read",
  "prepare",
  "reversible_write",
  "consequential_write",
  "sensitive_irreversible"
]);
const LIFECYCLE = new Set([
  "discovered", "reviewed", "available", "awaiting_owner_authentication",
  "connected", "authorised", "tested", "operational", "degraded",
  "suspended", "revoked", "removed"
]);
const COST_MODELS = new Set(["free", "paid", "freemium", "unknown"]);
const SOURCE_TYPES = new Set(["official_api", "official_sdk", "mcp", "local", "community"]);

function fail(message) {
  throw new TypeError(`Invalid connector manifest: ${message}`);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireText(value, label, max = 500) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    fail(`${label} must be a non-empty string of at most ${max} characters.`);
  }
}

function requireStringArray(value, label, { maxItems = 32, pattern } = {}) {
  if (!Array.isArray(value) || value.length > maxItems ||
      value.some(item => typeof item !== "string" || !item.trim() ||
        item.length > 128 || (pattern && !pattern.test(item)))) {
    fail(`${label} must be an array of valid strings.`);
  }
}

function validateInputSchema(schema, label) {
  if (!isPlainObject(schema) || schema.type !== "object" ||
      schema.additionalProperties !== false || !isPlainObject(schema.properties)) {
    fail(`${label}.inputSchema must be a closed JSON object schema.`);
  }
  const keys = Object.keys(schema.properties);
  if (keys.length > 64) fail(`${label}.inputSchema has too many properties.`);
  for (const [key, rule] of Object.entries(schema.properties)) {
    if (!ID_PATTERN.test(key) || !isPlainObject(rule) ||
        !["string", "number", "integer", "boolean"].includes(rule.type)) {
      fail(`${label}.inputSchema property ${key} has an unsupported definition.`);
    }
    if (rule.enum !== undefined &&
        (!Array.isArray(rule.enum) || rule.enum.length > 100 ||
          rule.enum.some(value => !["string", "number", "boolean"].includes(typeof value)))) {
      fail(`${label}.inputSchema property ${key} has an invalid enum.`);
    }
    if (rule.maxLength !== undefined &&
        (!Number.isInteger(rule.maxLength) || rule.maxLength < 0 || rule.maxLength > 10000)) {
      fail(`${label}.inputSchema property ${key} has an invalid maxLength.`);
    }
  }
  if (schema.required !== undefined) {
    requireStringArray(schema.required, `${label}.inputSchema.required`, { maxItems: 64 });
    if (schema.required.some(key => !Object.hasOwn(schema.properties, key))) {
      fail(`${label}.inputSchema.required references an unknown property.`);
    }
  }
}

function validateAction(action, index) {
  const label = `actions[${index}]`;
  if (!isPlainObject(action)) fail(`${label} must be an object.`);
  if (typeof action.id !== "string" || !ID_PATTERN.test(action.id)) {
    fail(`${label}.id is invalid.`);
  }
  requireText(action.description, `${label}.description`, 1000);
  if (!RISK_LEVELS.has(action.risk)) fail(`${label}.risk is unsupported.`);
  requireStringArray(action.requiredScopes, `${label}.requiredScopes`);
  validateInputSchema(action.inputSchema, label);
  const forbidden = Object.keys(action).filter(key =>
    /^(?:credential|credentials|password|secret|token|apiKey|privateKey)$/iu.test(key));
  if (forbidden.length) fail(`${label} must not contain credentials or secret material.`);
}

function validateManifest(manifest) {
  if (!isPlainObject(manifest)) fail("root must be an object.");
  if (typeof manifest.schemaVersion !== "string" || manifest.schemaVersion !== "1.0") {
    fail("schemaVersion must be 1.0.");
  }
  if (typeof manifest.id !== "string" || !ID_PATTERN.test(manifest.id)) fail("id is invalid.");
  requireText(manifest.name, "name", 120);
  if (typeof manifest.version !== "string" || !SEMVER_PATTERN.test(manifest.version)) {
    fail("version must be semantic versioning.");
  }
  if (!isPlainObject(manifest.publisher)) fail("publisher must be an object.");
  requireText(manifest.publisher.name, "publisher.name", 120);
  if (manifest.publisher.url !== undefined) {
    let url;
    try { url = new URL(manifest.publisher.url); } catch { fail("publisher.url must be HTTPS."); }
    if (url.protocol !== "https:") fail("publisher.url must be HTTPS.");
  }
  if (!isPlainObject(manifest.source) || !SOURCE_TYPES.has(manifest.source.type)) {
    fail("source.type is unsupported.");
  }
  requireText(manifest.source.url, "source.url", 2048);
  let sourceUrl;
  try { sourceUrl = new URL(manifest.source.url); } catch { fail("source.url must be HTTPS or a local URI."); }
  if (sourceUrl.protocol !== "https:" &&
      !(manifest.source.type === "local" && ["file:", "http:"].includes(sourceUrl.protocol))) {
    fail("remote connector sources must use HTTPS.");
  }
  if (manifest.source.commit !== undefined &&
      (typeof manifest.source.commit !== "string" || !/^[a-f0-9]{40}$/iu.test(manifest.source.commit))) {
    fail("source.commit must be a full Git commit SHA.");
  }
  requireStringArray(manifest.categories, "categories", { maxItems: 32 });
  requireStringArray(manifest.dataClasses, "dataClasses", { maxItems: 32 });
  requireStringArray(manifest.networkOrigins, "networkOrigins", { maxItems: 32 });
  for (const origin of manifest.networkOrigins) {
    let url;
    try { url = new URL(origin); } catch { fail("networkOrigins entries must be HTTPS origins."); }
    if (url.protocol !== "https:" || url.origin !== origin || url.pathname !== "/" ||
        url.search || url.hash) fail("networkOrigins entries must be exact HTTPS origins.");
  }
  if (!isPlainObject(manifest.cost) || !COST_MODELS.has(manifest.cost.model)) {
    fail("cost.model is unsupported.");
  }
  requireText(manifest.cost.details, "cost.details", 500);
  if (!Array.isArray(manifest.actions) || manifest.actions.length < 1 ||
      manifest.actions.length > 100) fail("actions must contain 1–100 entries.");
  const actionIds = new Set();
  manifest.actions.forEach((action, index) => {
    validateAction(action, index);
    if (actionIds.has(action.id)) fail(`duplicate action id: ${action.id}.`);
    actionIds.add(action.id);
  });
  if (manifest.lifecycle !== undefined && !LIFECYCLE.has(manifest.lifecycle)) {
    fail("lifecycle is unsupported.");
  }
  return structuredClone(manifest);
}

function validateActionInput(schema, input) {
  if (!isPlainObject(input)) throw new TypeError("Action input must be a JSON object.");
  const allowed = new Set(Object.keys(schema.properties));
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new TypeError(`Unexpected action input property: ${key}.`);
  }
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(input, key)) throw new TypeError(`Missing required action input: ${key}.`);
  }
  for (const [key, value] of Object.entries(input)) {
    const rule = schema.properties[key];
    const valid = rule.type === "string" ? typeof value === "string" :
      rule.type === "number" ? typeof value === "number" && Number.isFinite(value) :
      rule.type === "integer" ? Number.isSafeInteger(value) :
      typeof value === "boolean";
    if (!valid) throw new TypeError(`Invalid type for action input: ${key}.`);
    if (rule.maxLength !== undefined && value.length > rule.maxLength) {
      throw new TypeError(`Action input too long: ${key}.`);
    }
    if (rule.enum && !rule.enum.includes(value)) {
      throw new TypeError(`Unsupported value for action input: ${key}.`);
    }
  }
}

const APPROVAL_RISKS = new Set([
  "consequential_write", "sensitive_irreversible"
]);

/**
 * Validates an untrusted connector manifest. This does not load or execute code.
 */
export function validateConnectorManifest(manifest) {
  return validateManifest(manifest);
}

/**
 * Fail-closed policy decision. Caller must independently authenticate the owner,
 * enforce the approval challenge, isolate the connector process, and verify writes.
 */
export function evaluateConnectorAction({
  manifest,
  actionId,
  input,
  grantedScopes,
  ownerApproval = false,
  accountId
}) {
  const trusted = validateManifest(manifest);
  if (typeof accountId !== "string" || !accountId.trim() || accountId.length > 256) {
    throw new TypeError("A verified connected account identity is required.");
  }
  if (!Array.isArray(grantedScopes) ||
      grantedScopes.some(scope => typeof scope !== "string" || !scope.trim())) {
    throw new TypeError("Granted scopes must be an explicit string array.");
  }
  if (trusted.lifecycle !== "tested" && trusted.lifecycle !== "operational") {
    throw new Error("Connector is not in a tested or operational lifecycle state.");
  }
  const action = trusted.actions.find(item => item.id === actionId);
  if (!action) throw new Error("Connector action is not declared.");
  validateActionInput(action.inputSchema, input);
  const granted = new Set(grantedScopes);
  const missingScopes = action.requiredScopes.filter(scope => !granted.has(scope));
  if (missingScopes.length) {
    throw new Error("Required connector scopes have not been granted.");
  }
  if (APPROVAL_RISKS.has(action.risk) && ownerApproval !== true) {
    throw new Error("Explicit owner approval is required for this action.");
  }
  return Object.freeze({
    allowed: true,
    connectorId: trusted.id,
    connectorVersion: trusted.version,
    actionId: action.id,
    risk: action.risk,
    accountId,
    requiredScopes: [...action.requiredScopes],
    approvalSatisfied: APPROVAL_RISKS.has(action.risk),
    execution: "not_started"
  });
}
