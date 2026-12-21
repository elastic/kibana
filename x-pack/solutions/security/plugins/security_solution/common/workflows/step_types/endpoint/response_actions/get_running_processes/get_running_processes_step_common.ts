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
  buildProcessListResultFieldsShape,
  GET_RUNNING_PROCESSES_MAX_PROCESSES,
  GET_RUNNING_PROCESSES_MAX_PROCESSES_PATTERN,
} from '../process_list';

export const GetRunningProcessesStepId = 'security.getRunningProcesses' as const;
export const getRunningProcessesInputSchema = lazySchema(() =>
  buildResponseActionStepCommonInputSchema('retrieve', { maxEndpointIds: 25 }).extend({
    max_processes: z
      .union([
        z.number().int().min(1).max(GET_RUNNING_PROCESSES_MAX_PROCESSES),
        z
          .string()
          .max(4)
          .regex(GET_RUNNING_PROCESSES_MAX_PROCESSES_PATTERN)
          .transform(Number)
          .pipe(z.number().int().min(1).max(GET_RUNNING_PROCESSES_MAX_PROCESSES)),
      ])
      .optional()
      .describe('Maximum number of processes to return per host. 1-1000, default 100.'),
  })
);
export const getRunningProcessesOutputSchema = lazySchema(() =>
  buildResponseActionStepOutputSchemaWithResultFields(buildProcessListResultFieldsShape())
);
export type GetRunningProcessesInput = z.infer<typeof getRunningProcessesInputSchema>;

export const getRunningProcessesStepCommonDefinition: BaseStepDefinition<
  typeof getRunningProcessesInputSchema,
  typeof getRunningProcessesOutputSchema
> = {
  id: GetRunningProcessesStepId,
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  label: i18n.translate('xpack.securitySolution.workflows.steps.getRunningProcesses.label', {
    defaultMessage: 'Get running processes (Elastic Defend)',
  }),
  description: i18n.translate(
    'xpack.securitySolution.workflows.steps.getRunningProcesses.description',
    {
      defaultMessage:
        'Get the running processes on Elastic Defend hosts and wait for their results.',
    }
  ),
  inputSchema: getRunningProcessesInputSchema,
  outputSchema: getRunningProcessesOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.getRunningProcesses.documentation.details',
      {
        defaultMessage:
          'The step sends one running-processes action and waits up to wait_timeout (default 30m, max 24h). Set the workflow settings.timeout (default 6h) to cover the wait. endpoint_ids accepts up to 25 hosts. max_processes limits the returned processes per host to 1-1000 (default 100).\n\n' +
          'After the request is accepted, the outcome is in status (success/partial/failed/timed_out) and error_code. Each success host with readable entries has process_count (the full reported count) and processes (the first max_processes usable entries). processes_truncated is true when the output byte budget cuts the list. Use fewer hosts or a lower max_processes and keep max-step-size at its default to avoid output size failures. Process fields are missing when the final status read fails or the step ends with RESULT_TOO_LARGE. RESULT_TOO_LARGE can mean the action ran on every host but its results could not be read.\n\n' +
          'Each process has pid, user, command and entity_id when reported. pid is a string and can be passed to security.killProcess, except for "0" or a non-numeric pid, which kill rejects with INVALID_INPUT.\n\n' +
          "The step isn't idempotent: every run creates a new action. Do not use on-failure.retry or a step-level timeout: retry sends another action, and a timeout fails the step while the action keeps running. Use settings.concurrency to prevent overlapping runs. If Kibana restarts while the request is in flight, the resumed run can also send a second action.\n\n" +
          "The run's user needs Security (Read), Process Operations (All) and Response Actions History (Read) on an Enterprise license. The route enforces Security access, Process Operations and the license. The history probe checks Response Actions History before dispatch: without it, the step returns MISSING_PRIVILEGE and no action is created. After waitForApproval, the approver is that user unless the workflow runs as a service account. If history access is lost after dispatch, the step returns failed with STATUS_UNREADABLE_FORBIDDEN.\n\n" +
          'An endpoint ID that is unknown or belongs to another space is rejected with AGENTS_NOT_IN_SPACE and no action is created. ACTION_NOT_VISIBLE and STATUS_UNREADABLE_FORBIDDEN mean the action was created but its results could not be read. DISPATCH_UNCONFIRMED means the request could not be confirmed and the action may have been sent, even if it is missing from Response Actions history. Check the history before sending it again.',
      }
    ),
    examples: [
      `## Get processes on the alert's host
\`\`\`yaml
- name: ps
  type: security.getRunningProcesses
  # Do not retry: each run creates a new action.
  with:
    endpoint_ids: ["{{ event.alerts[0].agent.id }}"]
    alert_ids: ["{{ event.alerts[0]._id }}"]
    max_processes: 100
    wait_timeout: 30m
# processes is missing unless the host succeeded: compact turns a missing list into an empty one.
- name: each_process
  type: foreach
  foreach: '\${{ steps.ps.output.results[0].processes | compact }}'
  steps:
    - name: process_evidence
      type: console
      with:
        message: '{{ foreach.item }}'
\`\`\``,
    ],
  },
};
