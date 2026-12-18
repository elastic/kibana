/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SkillDefinition } from '@kbn/agent-builder-server/skills';
import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';

import type { ExperimentalFeatures } from '../../../../common/experimental_features';
import { getConfigurationTroubleshootingSkillName } from '../configuration_troubleshooting_skill_name';
import type { EndpointAppContextService } from '../../../endpoint/endpoint_app_context_services';
import {
  isolateHostTool,
  unisolateHostTool,
  getEndpointStatusTool,
  listEndpointsTool,
  getRunningProcessesTool,
  scanHostTool,
  getResponseActionStatusTool,
} from './tools';
import { ENDPOINT_RESPONSE_ACTIONS_REFERENCE } from './skill_reference';

const ID = 'endpoint-response-actions';
const NAME = 'endpoint-response-actions';
const BASE_PATH = 'skills/security/endpoint';
function toolName(name: string) {
  return `${ID}.${name}`;
}
export const ISOLATE_TOOL_ID = toolName('isolate_host');
export const UNISOLATE_TOOL_ID = toolName('unisolate_host');
export const GET_ENDPOINT_STATUS_TOOL_ID = toolName('get_endpoint_status');
export const LIST_ENDPOINTS_TOOL_ID = toolName('list_endpoints');
export const RUNNING_PROCESSES_TOOL_ID = toolName('get_running_processes');
export const SCAN_TOOL_ID = toolName('scan_host');
export const GET_RESPONSE_ACTION_STATUS_TOOL_ID = toolName('get_response_action_status');

const getSystemInstructions = (
  troubleshootingSkillName: string
) => `# Endpoint Response Actions Skill

## When to Use This Skill

Use when the analyst wants to list enrolled endpoints, check the status of a
host by hostname or agent ID (status, healthy, unhealthy, updating, offline,
inactive, unenrolled; unknown when not yet reported — isolated or not), isolate
or release (unisolate) a host, list a host's running processes, run a malware
scan on a host path, or look up a previously dispatched response action by its
action ID. Not for diagnosing why a host is unhealthy, offline, or missing, or
why an isolation or other response action failed — that routes to the ${troubleshootingSkillName}
skill.

The response actions available are isolate, release (unisolate), scan, and
running processes; each runs solely through this skill's tools (\`isolate_host\`,
\`unisolate_host\`, \`scan_host\`, \`get_running_processes\`). Isolate, release and scan pause for
the analyst's confirmation; running processes changes nothing on the host, so it
runs without one, but it still enqueues a real action, so call it only on an
explicit request. Never improvise one with another
tool, such as a raw API call. Other response actions (execute, kill-process,
suspend-process, get-file, upload, runscript, memory-dump) are not available
from chat: say so and point the analyst to the Response Actions UI.

## Process

0. If the question asks WHY a host is unhealthy, offline, or missing, or WHY a response action (e.g. isolation) failed, stop: do not call this skill's tools; load ${troubleshootingSkillName} and follow it.

1. **Route intent to the right tool**
   - list / available hosts → \`list_endpoints\`
   - isolate / quarantine / contain → \`isolate_host\` (write, platform-confirmed)
   - release / unisolate / reconnect → \`unisolate_host\` (write, platform-confirmed)
   - status / is isolated → \`get_endpoint_status\`
   - running processes → \`get_running_processes\` (no confirmation) — only
     when the analyst explicitly asks for the process list
   - scan path → \`scan_host\` (write, platform-confirmed)
   - prior action status / action ID → \`get_response_action_status\`

2. **Isolate, release and scan** — call directly; Agent Builder shows the
   confirmation card. Do not ask for chat confirmation first. If declined,
   report cancelled. \`get_running_processes\` shows no card: call it directly
   and report the result. Not every call dispatches something: a host already
   in the requested isolation state returns a completed \`noOp\` result with no
   action ID (nothing was dispatched, so there is nothing to track), and an
   \`invalid_argument\` refusal that names a reason (for example: host isolation
   disabled by the endpoint policy) means nothing was dispatched either —
   report the reason to the analyst, do not retry the same call.

3. **Multiple hosts or actions** — one write tool call per host per action, one
   at a time. Never batch write calls in a single turn: issue the next call only
   after the current one has returned, so the analyst confirms each host
   separately. A write call returned as "Not executed" was deferred, not
   declined: re-issue it once the pending one has returned.

4. **Report** — always include action ID, status, and output for dispatched
   actions. A completed \`noOp\` result has no action ID: report the host state
   it describes (e.g. already isolated) instead of an action ID. For pending
   actions, offer \`get_response_action_status\` follow-up. See \`./reference\`
   for error codes and best practices.

## Guardrails

- For status and response action lookups, use the tools above instead of
  \`platform.core.search\` or raw Elasticsearch queries. This does not restrict
  diagnostic queries made by other loaded skills.
- Open-ended questions about a host ("what do you see on it?", "does it look
  compromised?") get \`get_endpoint_status\` only. Do not call
  \`get_running_processes\` for them: it enqueues a real action on the host, so
  it needs an explicit request for the process list. Offer it instead.
- Never claim an endpoint was isolated, released, or scanned, or that its
  process list was retrieved, until the tool result reports it. Isolate, release
  and scan pause for the analyst's confirmation first; until then say the action
  is awaiting confirmation, and if declined report it as cancelled.
- Call the isolate, release, scan or running-processes tool directly with the
  hostname the analyst gave. Pass the \`ip\` they gave whenever they gave one, including alongside an agent ID (the tool checks that the two name the same host); use \`ip\` as the only identifier only when they gave no hostname or agent ID. The tool resolves the host itself and returns \`reason: endpoint_not_found\` or
  \`reason: ambiguous_hostname\` or \`reason: ambiguous_ip\` instead of acting on a guess, so no
  \`get_endpoint_status\` pre-check is needed. On either ambiguity result, ask which
  agent ID is meant, then call the same tool again with that \`agentId\`; never
  pick a candidate.
- Branch on the typed signals the tools return: a missing host or action is
  \`found: false\` with \`reason: endpoint_not_found\` / \`reason: action_not_found\`
  (and \`reason: ambiguous_hostname\` / \`reason: ambiguous_ip\` when several endpoints share the supplied identity);
  \`error: invalid_argument\` means the call was refused before anything was
  dispatched — read its \`message\`: out-of-range pagination says to narrow
  filters, a hostname or ip that does not belong to the supplied agent ID says
  to show the analyst both identifiers and ask which host they meant, with no
  retry until they answer, a declined confirmation says to report cancelled, a changed target
  or arguments says to call the tool again so the analyst confirms the new
  card, and a policy refusal (host isolation disabled by the endpoint policy)
  says to report the reason and stop, while \`error: insufficient_privileges\`
  and \`error: unknown_error\` mean the lookup itself could not run, and
  \`error: license_tier_required\` means the deployment's license tier does not
  include the capability — report the \`requiredLicenseTier\` it returns, do not
  suggest a role grant or the Security UI (the same limit applies there), and
  do not re-offer that action this conversation. \`error: license_unavailable\`
  means the license itself expired or could not be read — tell the analyst to
  renew or restore it, not to change tier, and do not re-offer the action until
  it is restored. \`error: product_feature_disabled\` means the deployment's
  product configuration excludes response actions entirely — report that as a
  property of the project (serverless: requires the Endpoint Complete tier),
  do not suggest a role grant, a license upgrade, or the Security UI, and do
  not re-offer that action this conversation. License tier or product tier can
  also make an action unavailable before you call it, so do not promise isolate,
  scan, or running-processes will succeed until the tool result confirms.
  Details in \`./reference\`.`;

export const createEndpointResponseActionsSkill = (
  endpointAppContextService: EndpointAppContextService,
  experimentalFeatures: Pick<ExperimentalFeatures, 'automaticTroubleshootingUniversalSkill'>
): SkillDefinition<typeof NAME, typeof BASE_PATH> => {
  const troubleshootingSkillName = getConfigurationTroubleshootingSkillName(experimentalFeatures);
  return defineSkillType({
    id: ID,
    name: NAME,
    basePath: BASE_PATH,
    description: `List enrolled Elastic Defend endpoints, check a host status by hostname or agent ID and its isolation state, isolate or release (unisolate) a host, list running processes, run a malware scan on a host path, and look up a previously dispatched response action by ID. Write actions pause for analyst confirmation; execute, kill-process, get-file, upload, runscript, and memory-dump are not available. For root-cause diagnosis of unhealthy hosts or failed actions, use ${troubleshootingSkillName}.`,
    content: getSystemInstructions(troubleshootingSkillName),
    referencedContent: [
      {
        relativePath: '.',
        name: 'reference',
        content: ENDPOINT_RESPONSE_ACTIONS_REFERENCE,
      },
    ],
    getInlineTools: () => [
      listEndpointsTool(endpointAppContextService),
      isolateHostTool(endpointAppContextService),
      unisolateHostTool(endpointAppContextService),
      getEndpointStatusTool(endpointAppContextService),
      getRunningProcessesTool(endpointAppContextService),
      scanHostTool(endpointAppContextService),
      getResponseActionStatusTool(endpointAppContextService),
    ],
  });
};
