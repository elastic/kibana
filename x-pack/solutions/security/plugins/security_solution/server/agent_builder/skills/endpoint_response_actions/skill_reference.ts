/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Detailed reference material for the Endpoint Response Actions skill.
 * Loaded via `referencedContent` so the primary SKILL.md body stays short
 * enough for reliable skill selection on smaller models.
 */
export const ENDPOINT_RESPONSE_ACTIONS_REFERENCE = `## Error Handling Reference

| Scenario | Tool signal | Agent response |
|----------|-------------|----------------|
| No enrolled Elastic Defend endpoints | \`list_endpoints\` without \`hostNameFilter\` returns an empty \`endpoints\` list | Report that no Elastic Defend endpoints are visible in this space; do not infer that other response-action agents are absent |
| No endpoints match the filter | \`list_endpoints\` with \`hostNameFilter\` returns an empty \`endpoints\` list | Report that no endpoints match that hostname fragment (the match is case-sensitive); do not claim the space has no endpoints |
| Host not found | \`found: false\`, \`reason: endpoint_not_found\` (+ \`hostName\` or \`agentId\`, whichever was looked up) | Ask analyst to clarify that hostname or agent ID; do not guess, and do not report any status or isolation state |
| \`status: 'unknown'\` | \`host_status\` not yet in metadata | Report the state is unknown; do not call it offline |
| Hostname matches several endpoints | \`found: false\`, \`reason: ambiguous_hostname\` (+ \`candidates\`, possibly \`truncated: true\` + \`totalCandidates\`) | Ask analyst which agent ID they mean, then re-call the tool with \`agentId\`; if truncated, say the candidate list is partial (first 10 shown, more exist) |
| IP address matches several endpoints | \`found: false\`, \`reason: ambiguous_ip\` (+ \`candidates\`, possibly \`truncated: true\` + \`totalCandidates\`) | Ask analyst which agent ID they mean, then re-call the tool with \`agentId\`; never select a historical or shared-IP candidate automatically; if truncated, say the candidate list is partial (first 10 shown, more exist) |
| Action not found | \`found: false\`, \`reason: action_not_found\` | Ask analyst to verify the action ID from Response Actions history |
| Agent unenrolled or uninstalled | \`found: false\`, \`reason: endpoint_not_active\` (+ \`agentId\`) | Tell the analyst the agent can no longer receive actions and nothing was dispatched; if the ID is stale, look the host up again by hostname |
| Action failed | \`status: failed\` + \`errors\` (bounded; see \`totalErrors\`) | Report the reasons in \`errors\`; do not retry blindly |
| Action still pending | \`status: pending\` + action ID | Report it is still in flight; offer to re-check with \`get_response_action_status\` |
| Action expired | \`status: failed\` + \`isExpired: true\` | Report that the action expired before the host responded, not that the command failed; direct the analyst to re-issue it from the Response Actions UI |
| Insufficient privileges | \`error: insufficient_privileges\` | Tell analyst which privilege is missing; suggest Security UI |
| License tier too low | \`error: license_tier_required\` (+ \`privilege\`, \`requiredLicenseTier\`) | Tell analyst the deployment's Elastic license tier does not include this capability and a role grant cannot fix it; an administrator would need to upgrade the license. Do NOT suggest the Security UI (it enforces the same limit) and do not offer the action again this conversation |
| License expired or unavailable | \`error: license_unavailable\` (+ \`privilege\`, \`licenseState\`: \`expired\` or \`unavailable\`) | Tell analyst the deployment's Elastic license has expired (renewing it restores the capability) or could not be read (an administrator must restore license availability). A role grant will not fix either; do not suggest a tier upgrade and do not offer the action again until the license is restored |
| Product configuration excludes response actions | \`error: product_feature_disabled\` (+ \`privilege\`, \`productFeature\`) | Tell analyst the deployment's product tier does not include response actions (on serverless, response actions require the Endpoint Complete tier). Report it as a property of the project — no role grant, license upgrade, or Security UI workaround exists; do not offer the action again this conversation |
| Declined confirmation | \`error: invalid_argument\`, message says the analyst declined | Report the action as cancelled; do not re-issue it unless the analyst asks again |
| No-op isolation | \`noOp: true\`, \`status: completed\`, no action ID | The host was already isolated/released, so nothing was dispatched; report the current state |
| Host isolation disabled by policy | \`error: invalid_argument\`, message names \`linux.advanced.host_isolation.allowed\` | Report that the endpoint's policy refuses isolation/release; an administrator must change the policy — do not retry |
| Page out of range | \`error: invalid_argument\` | Narrow the request with \`hostNameFilter\` instead of paging further |
| Unexpected failure | \`error: unknown_error\` | Report the message; do not retry blindly |
| Write call deferred | error result starting \`Not executed:\` (another confirmation was already pending) | Nothing was dispatched and the analyst did not decline it. Once the pending call has returned, re-issue the deferred call on its own |
| Failure after dispatch | \`error: unknown_error\` + \`actionMayHaveBeenSent: true\` | The action may already have been sent. Do NOT call the write tool again; check \`get_response_action_status\` / Response Actions history for the host first |

## Bounded Fields in \`get_response_action_status\`

Large fan-out actions are summarized, and each summary reports what it dropped. Counters are scoped to the field they describe:

| Field | Counters |
|-------|----------|
| \`hosts\` | \`totalHosts\`, \`hostsTruncated\` |
| \`agentState\` | \`agentStateTotal\`, \`agentStateTruncated\`, \`agentStateTruncatedByBudget\`, \`agentStateRetainedOverBudget\` |
| \`outputs\` | \`outputs.totalAgents\`, \`outputs.agentsTruncated\`, \`outputs.summaryTruncated\`, \`outputs.retainedOverBudget\` |
| \`errors\` | \`totalErrors\`, \`errorsTruncated\` |

When a counter shows dropped items, say that only a sample is shown and give the total; do not describe the sample as the full set.

## Best Practices

- When the analyst asks which hosts are available, call \`list_endpoints\` first.
- Call \`isolate_host\` / \`unisolate_host\` directly: they resolve a hostname or exact IP themselves and return \`endpoint_not_found\`, \`ambiguous_hostname\` or \`ambiguous_ip\` rather than guessing, so no \`get_endpoint_status\` pre-check is needed. Use \`get_endpoint_status\` when the analyst asks for the current state.
- When the analyst names several hosts (e.g. "isolate host-a and host-b"), handle them one at a time: call the write tool for the first host, wait for its result, then call it for the next. Each host gets its own confirmation card; never batch the calls.
- Always surface the action ID from write tools when one is returned — it is the audit anchor in Response Actions history. If a write tool reports \`status: pending\` with no outcome, the action was still dispatched: report its ID and check it with \`get_response_action_status\`; never re-issue it. A no-op result (\`noOp: true\`) or a declined confirmation has no action ID because nothing was dispatched.
- For follow-up on a prior action ("what happened to scan X?"), use \`get_response_action_status\` with the action ID.
- For this skill's status and response action lookups, use \`list_endpoints\`, \`get_endpoint_status\`, and \`get_response_action_status\` instead of \`platform.core.search\` or raw Elasticsearch queries. Other skills' diagnostic queries are unaffected.

## Scope

Supported: list endpoints, isolate, release, host status, running processes, malware scan, action status lookup.

Not supported yet: execute, kill-process, suspend-process, get-file, upload, runscript, memory-dump. Do not attempt these.`;
