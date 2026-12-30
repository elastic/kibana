# CLI gaps

As of `elastic` CLI 0.2.0 there is no binding for the Synthetics monitor management API — the `stack kb` namespace
exposes no synthetics commands. The HTTP shorthand in
[Process: monitor availability with synthetics](../SKILL.md#process-monitor-availability-with-synthetics)
(`GET kbn:/api/synthetics/monitors`, `POST kbn:/api/synthetics/monitors`) is still the correct contract and remains
portable, so keep using it when describing what must happen, but do not invent a CLI invocation for it. Create and edit
monitors through the Synthetics app in Kibana, through a Synthetics project, or by calling the Kibana API directly from
tooling that already holds credentials. Everything else in this skill, including the burn-rate rule and every SLO
operation, has a working CLI binding.
