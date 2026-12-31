const finite = value => typeof value === "number" && Number.isFinite(value);
function reject(reason) { return { allowed: false, reason }; }

/**
 * Pure safety gate for normalized robot motion requests.
 * This function never talks to motors or hardware.
 */
export function validateRobotMotionRequest({ command, safetyState, limits, now = Date.now() }) {
  if (!command || typeof command !== "object" || !command.joints || typeof command.joints !== "object" || Array.isArray(command.joints)) return reject("invalid_motion_command");
  if (!safetyState || safetyState.emergencyStop !== false) return reject("emergency_stop_active_or_unknown");
  if (safetyState.calibrated !== true) return reject("calibration_not_confirmed");
  if (safetyState.supervisorPresent !== true) return reject("human_supervisor_required");
  if (safetyState.hardwareInterlocksHealthy !== true) return reject("hardware_interlock_unhealthy_or_unknown");
  if (!limits || !limits.joints || typeof limits.joints !== "object") return reject("calibrated_limits_missing");
  if (!finite(limits.maxSensorAgeMs) || limits.maxSensorAgeMs <= 0) return reject("sensor_age_limit_missing");
  if (!finite(limits.maxCommandDurationMs) || limits.maxCommandDurationMs <= 0) return reject("command_duration_limit_missing");
  if (!finite(command.durationMs) || command.durationMs <= 0 || command.durationMs > limits.maxCommandDurationMs) return reject("command_duration_out_of_range");

  const sensorTimestamps = safetyState.sensorTimestamps;
  if (!sensorTimestamps || typeof sensorTimestamps !== "object") return reject("sensor_timestamps_missing");
  const requiredSensors = Array.isArray(limits.requiredSensors) ? limits.requiredSensors : [];
  if (!requiredSensors.length) return reject("required_sensor_list_missing");
  for (const sensor of requiredSensors) {
    const timestamp = sensorTimestamps[sensor];
    if (!finite(timestamp) || timestamp > now || now - timestamp > limits.maxSensorAgeMs) return reject("sensor_data_stale_or_missing");
  }

  const configuredJoints = Object.keys(limits.joints);
  const requestedJoints = Object.keys(command.joints);
  if (!configuredJoints.length || requestedJoints.length !== configuredJoints.length || configuredJoints.some(name => !Object.hasOwn(command.joints, name))) return reject("joint_set_mismatch");

  for (const name of configuredJoints) {
    const bound = limits.joints[name];
    const target = command.joints[name];
    if (!bound || !finite(bound.minPosition) || !finite(bound.maxPosition) || bound.minPosition >= bound.maxPosition || !finite(bound.maxVelocity) || bound.maxVelocity <= 0) return reject("invalid_calibrated_joint_limits");
    if (!target || !finite(target.position) || !finite(target.velocity)) return reject("invalid_joint_target");
    if (target.position < bound.minPosition || target.position > bound.maxPosition) return reject("joint_position_limit_exceeded");
    if (Math.abs(target.velocity) > bound.maxVelocity) return reject("joint_velocity_limit_exceeded");
    if (target.force !== undefined) {
      if (!finite(bound.maxForce) || bound.maxForce <= 0 || !finite(target.force) || Math.abs(target.force) > bound.maxForce) return reject("joint_force_limit_exceeded_or_unconfigured");
    }
  }

  return {
    allowed: true,
    command: {
      durationMs: command.durationMs,
      joints: Object.fromEntries(configuredJoints.map(name => [name, {
        position: command.joints[name].position,
        velocity: command.joints[name].velocity,
        ...(command.joints[name].force === undefined ? {} : { force: command.joints[name].force })
      }]))
    },
    safety: { supervised: true, sensorFreshnessChecked: true, calibratedLimitsApplied: true }
  };
}
