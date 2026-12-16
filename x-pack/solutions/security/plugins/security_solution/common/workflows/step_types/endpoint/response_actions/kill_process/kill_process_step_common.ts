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
  refinePidTargetsOneHost,
} from '../process_target';

export const KillProcessStepId = 'security.killProcess' as const;
export const killProcessInputSchema = lazySchema(() =>
  buildResponseActionStepCommonInputSchema('confirm')
    .extend({
      ...buildProcessTargetInputShape(),
      kill_descendants: z
        .boolean()
        .optional()
        .describe('Also kill the child processes. Elastic Defend 9.6+ only. Default false.'),
    })
    // A `superRefine` is not part of the generated JSON Schema, so the workflow editor does not flag a missing
    // or doubled target live. The server rejects it on save and on run.
    .superRefine((input, ctx) => {
      refineExactlyOneProcessTarget(input, ctx);
      refinePidTargetsOneHost(input, ctx);
    })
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
    defaultMessage: 'Kill a process on Elastic Defend hosts and wait for each host to confirm.',
  }),
  inputSchema: killProcessInputSchema,
  outputSchema: killProcessOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.killProcess.documentation.details',
      {
        defaultMessage:
          'The step sends one kill-process action for endpoint_ids and waits up to wait_timeout (default 15m, max 1h).\n\n' +
          'Set exactly one of pid or entity_id. A pid identifies a process on one host only, so pid with several endpoint_ids is rejected: use entity_id.\n\n' +
          'kill_descendants also kills child processes, needs Elastic Defend 9.6 or later on every host. If any host does not support it, the request is rejected with UNSUPPORTED_AGENT_CAPABILITY and no action is created.\n\n' +
          'After the request is accepted, the step never fails. The outcome is in status (success/partial/failed/timed_out) and error_code. Each result has pid, entity_id and command when the host reports them. These fields are missing when the final status read fails.\n\n' +
          "The step isn't idempotent: every run creates a new action. on-failure.retry sends it again, and a step-level timeout fails the step while the action keeps running, so don't use either on this step. To prevent overlapping runs, use the workflow's settings.concurrency. If Kibana restarts while the request is in flight, the resumed run can also send a second kill-process action.\n\n" +
          "The run's user needs Security (Read), Process Operations (All) and Response Actions History (Read) on an Enterprise license. The route enforces Security access, Process Operations and the license. The history probe checks Response Actions History access before dispatch: without it, the step returns MISSING_PRIVILEGE and no action is created. After an in-Kibana waitForApproval, the approver is that user, unless the workflow runs as a service account. If history access is lost after the action is sent, the process may already be killed and the step returns failed with STATUS_UNREADABLE_FORBIDDEN.\n\n" +
          'Unknown endpoint_ids are skipped and listed in dropped_endpoint_ids. If none is known, or if any belongs to another space, the request is rejected with AGENTS_NOT_IN_SPACE and no action is created.\n\n' +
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
