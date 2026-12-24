/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, type z } from '@kbn/zod/v4';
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

export const SuspendProcessStepId = 'security.suspendProcess' as const;
export const suspendProcessInputSchema = lazySchema(() =>
  // One host only: a pid or an entity_id identifies a process on a single host. To act on several hosts,
  // run the step once per host with that host's process target.
  buildResponseActionStepCommonInputSchema('confirm', { maxEndpointIds: 1 })
    .extend(buildProcessTargetInputShape())
    // A `superRefine` is not part of the generated JSON Schema, so the workflow editor does not flag a missing
    // or doubled target live. The server rejects it on save and on run.
    .superRefine(refineExactlyOneProcessTarget)
);
export const suspendProcessOutputSchema = lazySchema(() =>
  buildResponseActionStepOutputSchemaWithResultFields(buildProcessResultFieldsShape())
);
export type SuspendProcessInput = z.infer<typeof suspendProcessInputSchema>;

export const suspendProcessStepCommonDefinition: BaseStepDefinition<
  typeof suspendProcessInputSchema,
  typeof suspendProcessOutputSchema
> = {
  id: SuspendProcessStepId,
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  label: i18n.translate('xpack.securitySolution.workflows.steps.suspendProcess.label', {
    defaultMessage: 'Suspend process (Elastic Defend)',
  }),
  description: i18n.translate('xpack.securitySolution.workflows.steps.suspendProcess.description', {
    defaultMessage:
      'Suspend a process on one Elastic Defend host and wait for the host to confirm.',
  }),
  inputSchema: suspendProcessInputSchema,
  outputSchema: suspendProcessOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.suspendProcess.documentation.details',
      {
        defaultMessage:
          'The step sends one suspend-process action to one host and waits up to wait_timeout (default 15m, max 1h). endpoint_ids takes exactly one ID, because a pid or an entity_id identifies a process on a single host. To suspend processes on several hosts, run the step once per host, for example in a foreach, with the process target of that host.\n\n' +
          'Set exactly one of pid or entity_id. A suspended process stays suspended until it is killed or the host restarts.\n\n' +
          'After the request is accepted, the step never fails. The outcome is in status (success/failed/timed_out) and error_code. The result has pid, entity_id and command when the host reports them. These fields are missing when the final status read fails.\n\n' +
          "The step isn't idempotent: every run creates a new action. on-failure.retry sends it again, and a step-level timeout fails the step while the action keeps running, so don't use either on this step. To prevent overlapping runs, use the workflow's settings.concurrency. If Kibana restarts while the request is in flight, the resumed run can also send a second suspend-process action.\n\n" +
          "The run's user needs Security (Read), Process Operations (All) and Response Actions History (Read) on an Enterprise license. The route enforces Security access, Process Operations and the license. The history probe checks Response Actions History access before dispatch: without it, the step returns MISSING_PRIVILEGE and no action is created. After an in-Kibana waitForApproval, the approver is that user, unless the workflow runs as a service account. If history access is lost after the action is sent, the process may already be suspended and the step returns failed with STATUS_UNREADABLE_FORBIDDEN.\n\n" +
          'If the endpoint ID is unknown or belongs to another space, the request is rejected with AGENTS_NOT_IN_SPACE and no action is created.\n\n' +
          "ACTION_NOT_VISIBLE and STATUS_UNREADABLE_FORBIDDEN mean the action was created, so the process may already be suspended even though the step can't read its status. DISPATCH_UNCONFIRMED means the step couldn't confirm the request, so the action may have been sent and the process may already be suspended, even if it is missing from Response Actions history. Check the process on the host before sending it again.",
      }
    ),
    examples: [
      `## Suspend the alert's process after approval
\`\`\`yaml
- name: approve
  type: waitForApproval
  with:
    message: "Suspend process {{ event.alerts[0].process.entity_id }} on {{ event.alerts[0].host.name }}?"
# waitForApproval resumes the run on Decline too: suspend only when approved.
- name: if_approved
  type: if
  condition: "\${{ steps.approve.output.response.approved == true }}"
  steps:
    - name: suspend_process
      type: security.suspendProcess
      # Do not retry this step: each run creates a new suspend-process action.
      with:
        endpoint_ids: ["{{ event.alerts[0].agent.id }}"]
        entity_id: "{{ event.alerts[0].process.entity_id }}"
        alert_ids: ["{{ event.alerts[0]._id }}"]
        comment: "Process suspended by workflow {{ workflow.name }}"
        wait_timeout: 15m
\`\`\``,
    ],
  },
};
