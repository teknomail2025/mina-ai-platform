export function isAllowedRequestOrigin(origin, env = {}) {
  if (typeof origin !== "string" || !origin) return true; // Native clients do not send Origin.
  const configured = String(env.ALLOWED_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);
  if (!configured.includes(origin)) return false;
  const local = origin === "http://localhost:8000" || origin === "http://127.0.0.1:8000";
  const nonProduction = env.DEPLOYMENT_ENV === "development" || env.DEPLOYMENT_ENV === "preview";
  return !local || nonProduction && env.ALLOW_LOCAL_ORIGINS === "true";
}

export function isJsonContentType(value) {
  if (typeof value !== "string") return false;
  const mediaType = value.split(";", 1)[0].trim().toLowerCase();
  return mediaType === "application/json" || /^application\/[a-z0-9!#$&^_.+-]+\+json$/.test(mediaType);
}

export function isAdminSessionPrincipal(payload, expectedAdmin) {
  if (!payload || typeof payload !== "object" || typeof expectedAdmin !== "string" || !expectedAdmin) return false;
  if (payload.sub !== expectedAdmin) return false;
  // Older server-signed sessions predate the explicit role claim; they are still
  // admin sessions because the subject is bound to ADMIN_USERNAME by the HMAC.
  return payload.role === undefined || payload.role === "admin";
}

export function isTaskApproverSessionPrincipal(payload, expectedApprover, expectedAdmin) {
  return !!payload
    && typeof payload === "object"
    && typeof expectedApprover === "string"
    && expectedApprover.length > 0
    && typeof expectedAdmin === "string"
    && expectedAdmin.length > 0
    && expectedApprover !== expectedAdmin
    && payload.sub === expectedApprover
    && payload.role === "task_approver";
}

export function isTextFilePayload(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return false;
  if (bytes.some(byte => byte === 0 || byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function apiSecurityHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store"
  };
}
