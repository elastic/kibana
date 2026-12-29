/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { BaseStepDefinition } from '@kbn/workflows';
import { i18n } from '@kbn/i18n';
import {
  buildResponseActionStepCommonInputSchema,
  buildResponseActionStepOutputSchemaWithResultFields,
} from '../schemas';
import {
  buildProcessTargetInputShape,
  buildProcessResultFieldsShape,
  refineExactlyOneProcessTarget,
} from '../process_target';

export const KillProcessStepId = 'security.killProcess' as const;
export const killProcessInputSchema = lazySchema(() =>
  // One host only: a pid or an entity_id identifies a process on a single host. To act on several hosts,
  // run the step once per host with that host's process target.
  buildResponseActionStepCommonInputSchema('confirm', { maxEndpointIds: 1 })
    .extend({
      ...buildProcessTargetInputShape(),
      kill_descendants: z
        .boolean()
        .optional()
        .describe('Also kill the child processes. Elastic Defend 9.6+ only. Default false.'),
    })
    // A `superRefine` is not part of the generated JSON Schema, so Monaco's schema check does not flag a missing
    // or doubled target. The editor's refinement check and the server report it.
    .superRefine(refineExactlyOneProcessTarget)
);
export const killProcessOutputSchema = lazySchema(() =>
  buildResponseActionStepOutputSchemaWithResultFields(buildProcessResultFieldsShape())
);
export type KillProcessInput = z.infer<typeof killProcessInputSchema>;

export const killProcessStepCommonDefinition: BaseStepDefinition<
  typeof killProcessInputSchema,
  typeof killProcessOutputSchema
> = {
  id: KillProcessStepId,
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  label: i18n.translate('xpack.securitySolution.workflows.steps.killProcess.label', {
    defaultMessage: 'Kill process (Elastic Defend)',
  }),
  description: i18n.translate('xpack.securitySolution.workflows.steps.killProcess.description', {
    defaultMessage: 'Kill a process on one Elastic Defend host and wait for the host to confirm.',
  }),
  inputSchema: killProcessInputSchema,
  outputSchema: killProcessOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.killProcess.documentation.details',
      {
        defaultMessage:
          'The step sends one kill-process action to one host and waits up to wait_timeout (default 15m, max 1h). endpoint_ids takes exactly one ID, because a pid or an entity_id identifies a process on a single host. To kill processes on several hosts, run the step once per host, for example in a foreach, with the process target of that host.\n\n' +
          'Set exactly one of pid or entity_id.\n\n' +
          'kill_descendants also kills child processes, needs Elastic Defend 9.6 or later on the host. If the host does not support it, the request is rejected with UNSUPPORTED_AGENT_CAPABILITY and no action is created.\n\n' +
          'After the request is accepted, the step never fails. The outcome is in status (success/failed/timed_out) and error_code. The result has pid, entity_id and command when the host reports them. These fields are missing when the final status read fails.\n\n' +
          "The step isn't idempotent: every run creates a new action. on-failure.retry sends it again, and a step-level timeout fails the step while the action keeps running, so don't use either on this step. To prevent overlapping runs, use the workflow's settings.concurrency. If Kibana restarts while the request is in flight, the resumed run can also send a second kill-process action.\n\n" +
          "The run's user needs Security (Read), Process Operations (All) and Response Actions History (Read) on an Enterprise license. The route enforces Security access, Process Operations and the license. The history probe checks Response Actions History access before dispatch: without it, the step returns MISSING_PRIVILEGE and no action is created. After an in-Kibana waitForApproval, the approver is that user, unless the workflow runs as a service account. If history access is lost after the action is sent, the process may already be killed and the step returns failed with STATUS_UNREADABLE_FORBIDDEN.\n\n" +
          'If the endpoint ID is unknown or belongs to another space, the request is rejected with AGENTS_NOT_IN_SPACE and no action is created.\n\n' +
          "ACTION_NOT_VISIBLE and STATUS_UNREADABLE_FORBIDDEN mean the action was created, so the process may already be killed even though the step can't read its status. DISPATCH_UNCONFIRMED means the step couldn't confirm the request, so the action may have been sent and the process may already be killed, even if it is missing from Response Actions history. Check the process on the host before sending it again.",
      }
    ),
    examples: [
      `## Kill the alert's process after approval
\`\`\`yaml
- name: approve
  type: waitForApproval
  with:
    message: "Kill process {{ event.alerts[0].process.entity_id }} on {{ event.alerts[0].host.name }}?"
# waitForApproval resumes the run on Decline too: kill only when approved.
- name: if_approved
  type: if
  condition: "\${{ steps.approve.output.response.approved == true }}"
  steps:
    - name: kill_process
      type: security.killProcess
      # Do not retry this step: each run creates a new kill-process action.
      with:
        endpoint_ids: ["{{ event.alerts[0].agent.id }}"]
        entity_id: "{{ event.alerts[0].process.entity_id }}"
        alert_ids: ["{{ event.alerts[0]._id }}"]
        comment: "Process killed by workflow {{ workflow.name }}"
        wait_timeout: 15m
\`\`\``,
    ],
  },
};
