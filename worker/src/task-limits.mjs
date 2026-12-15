const DEFAULT_TASK_CHECKPOINT_LIMIT_BYTES = 20_000;

export function isTaskCheckpointWithinLimit(serialized, maxBytes = DEFAULT_TASK_CHECKPOINT_LIMIT_BYTES) {
  if (typeof serialized !== "string" || !Number.isSafeInteger(maxBytes) || maxBytes < 0) return false;
  return new TextEncoder().encode(serialized).byteLength <= maxBytes;
}
