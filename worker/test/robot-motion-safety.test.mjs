import test from "node:test";
import assert from "node:assert/strict";
import { validateRobotMotionRequest } from "../src/robot-motion-safety.mjs";

const now = 1800000000000;
const base = {
 command: { durationMs: 100, joints: { shoulder: { position: 0.4, velocity: 0.2 }, elbow: { position: 0.1, velocity: -0.1 } } },
 safetyState: { emergencyStop: false, calibrated: true, supervisorPresent: true, hardwareInterlocksHealthy: true, sensorTimestamps: { imu: now, depth: now } },
 limits: { maxSensorAgeMs: 100, maxCommandDurationMs: 500, requiredSensors: ["imu", "depth"], joints: {
  shoulder: { minPosition: -1, maxPosition: 1, maxVelocity: 0.5 },
  elbow: { minPosition: -0.5, maxPosition: 0.8, maxVelocity: 0.4 }
 } }
};
test("allows only a fresh, supervised, calibrated command within every configured joint limit", () => {
 const result = validateRobotMotionRequest({ ...base, now });
 assert.equal(result.allowed, true);
 assert.equal(result.command.joints.shoulder.position, 0.4);
});
test("fails closed for emergency stop, missing supervisor, calibration or interlock", () => {
 for (const patch of [
  { safetyState: { ...base.safetyState, emergencyStop: true } },
  { safetyState: { ...base.safetyState, supervisorPresent: false } },
  { safetyState: { ...base.safetyState, calibrated: false } },
  { safetyState: { ...base.safetyState, hardwareInterlocksHealthy: false } }
 ]) assert.equal(validateRobotMotionRequest({ ...base, ...patch, now }).allowed, false);
});
test("rejects missing and stale safety sensor readings", () => {
 assert.equal(validateRobotMotionRequest({ ...base, safetyState: { ...base.safetyState, sensorTimestamps: { imu: now } }, now }).reason, "sensor_data_stale_or_missing");
 assert.equal(validateRobotMotionRequest({ ...base, safetyState: { ...base.safetyState, sensorTimestamps: { imu: now - 101, depth: now } }, now }).reason, "sensor_data_stale_or_missing");
});
test("rejects out-of-range position, velocity and duration", () => {
 assert.equal(validateRobotMotionRequest({ ...base, command: { ...base.command, joints: { ...base.command.joints, shoulder: { position: 2, velocity: 0 } } }, now }).reason, "joint_position_limit_exceeded");
 assert.equal(validateRobotMotionRequest({ ...base, command: { ...base.command, joints: { ...base.command.joints, elbow: { position: 0, velocity: 1 } } }, now }).reason, "joint_velocity_limit_exceeded");
 assert.equal(validateRobotMotionRequest({ ...base, command: { ...base.command, durationMs: 501 }, now }).reason, "command_duration_out_of_range");
});
test("rejects unconfigured force limits and mismatched joint sets", () => {
 const forceCommand = { ...base.command, joints: { ...base.command.joints, shoulder: { position: 0, velocity: 0, force: 2 } } };
 assert.equal(validateRobotMotionRequest({ ...base, command: forceCommand, now }).reason, "joint_force_limit_exceeded_or_unconfigured");
 assert.equal(validateRobotMotionRequest({ ...base, command: { ...base.command, joints: { shoulder: { position: 0, velocity: 0 } } }, now }).reason, "joint_set_mismatch");
});
test("rejects absent hardware-derived safety limits instead of guessing", () => {
 assert.equal(validateRobotMotionRequest({ ...base, limits: { ...base.limits, joints: {} }, now }).reason, "joint_set_mismatch");
 assert.equal(validateRobotMotionRequest({ ...base, limits: { ...base.limits, maxSensorAgeMs: 0 }, now }).reason, "sensor_age_limit_missing");
});
