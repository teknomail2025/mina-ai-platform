export const MINA_API_VERSION = "1";

const ERROR_CODES = Object.freeze({
  400: "VALIDATION_ERROR",
  401: "AUTHENTICATION_REQUIRED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  405: "METHOD_NOT_ALLOWED",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  422: "UNPROCESSABLE_REQUEST",
  426: "UNSUPPORTED_API_VERSION",
  429: "RATE_LIMITED",
  500: "INTERNAL_ERROR",
  502: "UPSTREAM_ERROR",
  503: "SERVICE_UNAVAILABLE"
});

const SAFE_TASK_ID = /^[A-Za-z0-9._:-]{8,128}$/;
const TASK_PRIORITIES = new Set(["low", "normal", "high", "critical"]);
const TASK_STATUSES = new Set(["proposed", "planned", "in_progress", "blocked", "completed", "cancelled"]);

export function createApiErrorEnvelope(data, status, cors = {}) {
  if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.error !== "string") return data;
  const code = typeof data.code === "string" && /^[A-Z][A-Z0-9_]{2,63}$/.test(data.code)
    ? data.code
    : (ERROR_CODES[Number(status)] || "REQUEST_FAILED");
  const requestId = typeof cors["X-Mina-Request-ID"] === "string" && cors["X-Mina-Request-ID"]
    ? cors["X-Mina-Request-ID"]
    : null;
  return {
    ...data,
    code,
    ...(requestId ? { requestId } : {})
  };
}

export function isSupportedApiVersion(value) {
  return value == null || value === "" || value === MINA_API_VERSION;
}

export function validateLoginApiPayload(value) {
  return !!value
    && typeof value === "object"
    && !Array.isArray(value)
    && typeof value.username === "string"
    && value.username.trim().length >= 1
    && value.username.trim().length <= 64
    && typeof value.password === "string"
    && value.password.length >= 1
    && value.password.length <= 256
    && (value.rememberMe === undefined || typeof value.rememberMe === "boolean");
}

export function validateAgentTaskCreateApiPayload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (typeof value.title !== "string" || !value.title.trim() || value.title.trim().length > 160) return false;
  if (typeof value.description !== "string" || !value.description.trim() || value.description.trim().length > 2000) return false;
  if (value.priority !== undefined && !TASK_PRIORITIES.has(String(value.priority).toLowerCase())) return false;
  if (value.dueAt !== undefined && value.dueAt !== null && typeof value.dueAt !== "string" && typeof value.dueAt !== "number") return false;
  if (value.dependencies !== undefined && (!Array.isArray(value.dependencies) || value.dependencies.length > 20 || value.dependencies.some(id => typeof id !== "string" || !SAFE_TASK_ID.test(id)) || new Set(value.dependencies).size !== value.dependencies.length)) return false;
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.length > 10 || value.tags.some(tag => typeof tag !== "string" || !/^[\p{L}\p{N} _-]{1,32}$/u.test(tag)))) return false;
  if (value.requiresApproval !== undefined && typeof value.requiresApproval !== "boolean") return false;
  return true;
}

export function validateAgentTaskTransitionApiPayload(value) {
  return !!value
    && typeof value === "object"
    && !Array.isArray(value)
    && Number.isSafeInteger(value.expectedVersion)
    && value.expectedVersion >= 1
    && typeof value.nextStatus === "string"
    && TASK_STATUSES.has(value.nextStatus)
    && (value.note === undefined || (typeof value.note === "string" && value.note.length <= 500));
}

export function describeApiContract() {
  return Object.freeze({
    version: MINA_API_VERSION,
    legacyHeaderOptional: true,
    errorFields: ["error", "code", "requestId"],
    requestSchemas: ["adminLogin", "agentTaskCreate", "agentTaskTransition"]
  });
}
