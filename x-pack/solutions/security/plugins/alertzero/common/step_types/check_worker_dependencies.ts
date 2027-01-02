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

export const CHECK_WORKER_DEPENDENCIES_STEP_ID = 'alertzero.checkWorkerDependencies' as const;

/** How the step's attempt to turn the Worker off ended. */
export const WORKER_TURN_OFF_OUTCOMES = [
  'turned_off',
  'already_off',
  'target_unavailable',
  'write_failed',
] as const;

export type WorkerTurnOffOutcome = (typeof WORKER_TURN_OFF_OUTCOMES)[number];

const MAX_MESSAGE_LENGTH = 1000;

export const checkWorkerDependenciesStepInputSchema = lazySchema(() =>
  z.strictObject({
    worker_id: z
      .string()
      .max(128)
      .optional()
      .describe(
        'The Worker this workflow belongs to. Only an assertion: a different Worker is refused'
      ),
  })
);

export const checkWorkerDependenciesStepOutputSchema = lazySchema(() =>
  z.object({
    missing: z
      .array(z.string().max(64))
      .max(16)
      .describe('Dependencies that are definitely missing'),
    unknown: z
      .array(z.string().max(64))
      .max(16)
      .describe('Dependencies that could not be read. They never block the run'),
    turnOff: z
      .enum(WORKER_TURN_OFF_OUTCOMES)
      .optional()
      .describe('How turning the Worker off ended; absent when nothing is missing'),
    message: z
      .string()
      .max(MAX_MESSAGE_LENGTH)
      .describe('Why the run should fail, for the failed output; empty when nothing is missing'),
  })
);

export type CheckWorkerDependenciesStepInput = z.output<
  typeof checkWorkerDependenciesStepInputSchema
>;
export type CheckWorkerDependenciesStepOutput = z.output<
  typeof checkWorkerDependenciesStepOutputSchema
>;

export const checkWorkerDependenciesStepCommonDefinition: CommonStepDefinition<
  typeof checkWorkerDependenciesStepInputSchema,
  typeof checkWorkerDependenciesStepOutputSchema
> = {
  id: CHECK_WORKER_DEPENDENCIES_STEP_ID,
  label: i18n.translate('xpack.alertzero.workflows.steps.checkWorkerDependencies.label', {
    defaultMessage: 'Check AlertZero Worker dependencies',
  }),
  description: i18n.translate(
    'xpack.alertzero.workflows.steps.checkWorkerDependencies.description',
    {
      defaultMessage:
        'Turns the running AlertZero Worker off when a required dependency is missing, so its run fails once instead of on every tick.',
    }
  ),
  category: StepCategory.Kibana,
  stability: 'beta',
  exposure: 'internal',
  inputSchema: checkWorkerDependenciesStepInputSchema,
  outputSchema: checkWorkerDependenciesStepOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.alertzero.workflows.steps.checkWorkerDependencies.documentation.details',
      {
        defaultMessage:
          'Place it first in the top-level workflow of a managed AlertZero Worker, followed by a report step and `workflow.fail` that run when `output.missing` is not empty. The Worker and space come from the running execution; other workflows get step_not_authorized. A dependency that cannot be read never blocks.',
      }
    ),
    examples: [
      `## See the guard at the top of a Worker's workflow
\`\`\`yaml
- name: check_worker_dependencies
  type: ${CHECK_WORKER_DEPENDENCIES_STEP_ID}
\`\`\``,
    ],
  },
};
