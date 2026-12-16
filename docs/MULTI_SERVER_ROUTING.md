# Multi-server workload distribution foundation

## Current status

This repository currently serves Mina through Cloudflare Workers. The VPS runtime is a future deployment target and has not been provisioned. The router in `ops/load-balancing/upstream-router.cjs` is an isolated, dependency-free selection primitive for a future Node.js gateway; it does not proxy requests, probe servers, or change production traffic.

## Routing policy

- Weighted round-robin selection across configured upstream nodes.
- Only nodes marked healthy are eligible.
- Health can be changed by a future health-monitor integration.
- Returns `null` when no healthy upstream is available; callers must fail closed and return a controlled 503 rather than silently send work to an unhealthy node.
- Validates unique IDs, HTTP(S) URLs, credential-free URLs, and weights from 1 to 100.
- Does not persist secrets, credentials, or mutable state.

## Required integration before production

1. Provision at least two VPS application nodes and a separate gateway/load balancer.
2. Add authenticated health probes with timeouts and hysteresis; do not infer health from a single transient failure.
3. Integrate the router in the gateway request path, with request IDs and structured routing logs.
4. Define retry policy by operation idempotency. Never automatically replay non-idempotent writes without an idempotency key.
5. Keep sessions and durable state externalized (D1/R2 or an approved shared store); do not rely on per-process memory for cross-node state.
6. Add graceful drain, connection limits, TLS, rate limits, and gateway-level overload protection.
7. Test node loss, recovery, partial network partitions, and all-nodes-down behavior in staging before any production cutover.

## Validation

The unit tests cover weighted distribution, unhealthy-node exclusion/recovery, empty healthy pools, configuration validation, and immutable snapshots. They do not constitute a live multi-VPS failover test.
