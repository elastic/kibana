/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema } from '@kbn/zod/v4';
import type { z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { BaseStepDefinition } from '@kbn/workflows';
import { i18n } from '@kbn/i18n';
import {
  buildResponseActionStepCommonInputSchema,
  responseActionStepOutputSchema,
} from '../schemas';

export const IsolateHostStepId = 'security.isolateHost' as const;
export const isolateHostInputSchema = lazySchema(() =>
  buildResponseActionStepCommonInputSchema('confirm')
);
export const isolateHostOutputSchema = responseActionStepOutputSchema;
export type IsolateHostInput = z.infer<typeof isolateHostInputSchema>;

export const isolateHostStepCommonDefinition: BaseStepDefinition<
  typeof isolateHostInputSchema,
  typeof isolateHostOutputSchema
> = {
  id: IsolateHostStepId,
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  label: i18n.translate('xpack.securitySolution.workflows.steps.isolateHost.label', {
    defaultMessage: 'Isolate host (Elastic Defend)',
  }),
  description: i18n.translate('xpack.securitySolution.workflows.steps.isolateHost.description', {
    defaultMessage:
      'Isolate Elastic Defend hosts from the network and wait for each host to confirm.',
  }),
  inputSchema: isolateHostInputSchema,
  outputSchema: isolateHostOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.isolateHost.documentation.details',
      {
        defaultMessage:
          'The step sends one isolate action for endpoint_ids and waits up to wait_timeout (default 15m, max 1h). Isolation keeps running on the host after the step returns.\n\n' +
          'After the request is accepted, the step never fails. The outcome is in status (success/partial/failed/timed_out) and error_code.\n\n' +
          "The step isn't idempotent: every run creates a new action. on-failure.retry sends it again, and a step-level timeout fails the step while the action keeps running, so don't use either on this step. To prevent overlapping runs, use the workflow's settings.concurrency. If Kibana restarts while the request is in flight, the resumed run can also send a second isolate action.\n\n" +
          "The run's user needs Security (Read), Host Isolation (All) and Response Actions History (Read). The response actions API checks them as the run's user before and when the request is sent, and a refusal fails the step with MISSING_PRIVILEGE and creates no action. This step adds no license check of its own; Workflows requires Enterprise. After an in-Kibana waitForApproval, the approver is that user, unless the workflow runs as a service account.\n\n" +
          "Response Actions History (Read) needs a Platinum or higher license, and the step uses it to report whether each host confirmed. If that access is lost after the isolate is sent, the host may be isolated and the step returns failed with STATUS_UNREADABLE_FORBIDDEN.\n\n" +
          'Unknown endpoint_ids are skipped and listed in dropped_endpoint_ids. If none is known, or if any belongs to another space, the request is rejected with AGENTS_NOT_IN_SPACE and no action is created.\n\n' +
          "ACTION_NOT_VISIBLE and STATUS_UNREADABLE_FORBIDDEN mean the action was created, so the host may be isolated even though the step can't read its status. DISPATCH_UNCONFIRMED means the step couldn't confirm the request, so the action may have been sent and the host may already be isolating, even if it is missing from Response Actions history. Check the host's isolation status before sending it again.",
      }
    ),
    examples: [
      `## Isolate the alert's host after approval
\`\`\`yaml
- name: approve
  type: waitForApproval
  with:
    message: "Isolate {{ event.alerts[0].host.name }}?"
# waitForApproval resumes the run on Decline too: isolate only when approved.
- name: if_approved
  type: if
  condition: "\${{ steps.approve.output.response.approved == true }}"
  steps:
    - name: isolate
      type: security.isolateHost
      # Do not retry this step: each run creates a new isolate action.
      with:
        endpoint_ids: ["{{ event.alerts[0].agent.id }}"]
        comment: "Isolated by workflow {{ workflow.name }}"
        alert_ids: ["{{ event.alerts[0]._id }}"]
        wait_timeout: 15m
\`\`\``,
    ],
  },
};
