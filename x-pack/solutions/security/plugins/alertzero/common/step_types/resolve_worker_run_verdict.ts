/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { lazySchema, z } from '@kbn/zod/v4';
import { WORKER_DEGRADED_REASONS, WORKER_RUN_OUTCOMES } from '../telemetry/constants';
import { countInput, flagInput, toAbsent } from '../telemetry/report_step_input_fields';

export const RESOLVE_WORKER_RUN_VERDICT_STEP_ID = 'alertzero.resolveWorkerRunVerdict' as const;

/** The longest `item_label`, which the step puts into the failure message. */
export const MAX_ITEM_LABEL_LENGTH = 40;

/** The longest failure message the step returns. */
export const MAX_VERDICT_MESSAGE_LENGTH = 300;

/** The longest `where_to_look`, which the step puts into the failure message. */
export const MAX_WHERE_TO_LOOK_LENGTH = 120;

const DEFAULT_ITEM_LABEL = 'items';
const DEFAULT_WHERE_TO_LOOK = 'the executions this run started';

export const resolveWorkerRunVerdictStepInputSchema = lazySchema(() =>
  z.strictObject({
    items_total: countInput(
      'Work items the run attempted and waited for, such as generation batches; 0 when it found none'
    ),
    items_failed: countInput('Work items among them that failed or could not be started'),
    results_produced: countInput(
      'Results the run produced from the items that succeeded, such as persisted attacks'
    ),
    source_read_failed: flagInput(
      'Whether reading the source of the work items failed, so none could be found'
    ),
    fail_on_partial: flagInput(
      'Whether a run where only some items failed also ends as failed; by default only a run where every item failed does'
    ),
    item_label: z
      .preprocess(
        toAbsent,
        z
          .string()
          .regex(/^[a-z][a-z ]*$/)
          .max(MAX_ITEM_LABEL_LENGTH)
          .default(DEFAULT_ITEM_LABEL)
      )
      .describe(
        'Lowercase plural noun for the work items, for the failure message (for example "generation batches")'
      ),
    where_to_look: z
      .preprocess(
        toAbsent,
        z
          .string()
          .regex(/^[A-Za-z0-9_ ,.'-]+$/)
          .max(MAX_WHERE_TO_LOOK_LENGTH)
          .default(DEFAULT_WHERE_TO_LOOK)
      )
      .describe(
        'Where the Worker keeps its per-item errors, for the failure message. The failed Worker and runner executions carry only that message, so name the output or execution that holds the cause'
      ),
  })
);

export const resolveWorkerRunVerdictStepOutputSchema = lazySchema(() =>
  z.object({
    run_outcome: z
      .enum(WORKER_RUN_OUTCOMES)
      .describe('How the run ended, in the shared vocabulary'),
    degraded_reason: z
      .enum(WORKER_DEGRADED_REASONS)
      .describe('Main reason the run did less than the work it found; none when it did all of it'),
    should_fail: z
      .boolean()
      .describe(
        'Whether the run should end as failed, so the failed-scan callout lists the Worker'
      ),
    message: z
      .string()
      .max(MAX_VERDICT_MESSAGE_LENGTH)
      .describe('Why the run should fail, for the failed output; empty when it should not'),
  })
);

export type ResolveWorkerRunVerdictStepInput = z.output<
  typeof resolveWorkerRunVerdictStepInputSchema
>;
export type ResolveWorkerRunVerdictStepOutput = z.output<
  typeof resolveWorkerRunVerdictStepOutputSchema
>;

export const resolveWorkerRunVerdictStepCommonDefinition: CommonStepDefinition<
  typeof resolveWorkerRunVerdictStepInputSchema,
  typeof resolveWorkerRunVerdictStepOutputSchema
> = {
  id: RESOLVE_WORKER_RUN_VERDICT_STEP_ID,
  label: i18n.translate('xpack.alertzero.workflows.steps.resolveWorkerRunVerdict.label', {
    defaultMessage: 'Resolve AlertZero Worker run verdict',
  }),
  description: i18n.translate(
    'xpack.alertzero.workflows.steps.resolveWorkerRunVerdict.description',
    {
      defaultMessage:
        'Turns how many work items a Worker run attempted, failed and produced results from into the shared run outcome and whether the run should end as failed.',
    }
  ),
  category: StepCategory.Kibana,
  stability: 'beta',
  exposure: 'internal',
  inputSchema: resolveWorkerRunVerdictStepInputSchema,
  outputSchema: resolveWorkerRunVerdictStepOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.alertzero.workflows.steps.resolveWorkerRunVerdict.documentation.details',
      {
        defaultMessage:
          'A pure calculation: it reads nothing and never fails the workflow. A run where every item failed, or where the source could not be read, should end as failed so the failed-scan callout lists the Worker. A run where only some items failed ends completed with the degraded_partial outcome, unless fail_on_partial is set. Run it with on-failure continue, after the run has handed on what it produced.',
      }
    ),
    examples: [
      `## Fail a Worker run when every generation batch failed
\`\`\`yaml
- name: resolve_run_verdict
  type: ${RESOLVE_WORKER_RUN_VERDICT_STEP_ID}
  on-failure:
    continue: true
  with:
    items_total: "\${{ steps.run_generation.output.batches_total | default: 0 }}"
    items_failed: "\${{ steps.run_generation.output.batches_failed | default: 0 }}"
    results_produced: "\${{ steps.resolve_fanout.output.attack_count | default: 0 }}"
    item_label: generation batches
    where_to_look: the batch_errors output of the Attack Discovery Batched Generation execution

# \`status\` must be a literal, so failure and success are two steps.
- name: emit_failed_result
  type: workflow.output
  if: "\${{ steps.resolve_run_verdict.output.should_fail == true }}"
  status: failed
  with:
    message: "{{ steps.resolve_run_verdict.output.message }}"
\`\`\``,
    ],
  },
};
