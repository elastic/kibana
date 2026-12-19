/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { i18n } from '@kbn/i18n';

export const REPORT_MAINTAINER_RUN_STEP_ID = 'entityStore.reportMaintainerRun' as const;

export const MAINTAINER_RUN_OUTCOMES = [
  'index_missing',
  'empty',
  'partial',
  'producing',
  'error',
] as const;

const MAX_ID_LENGTH = 256;
const MAX_ERROR_TYPE_LENGTH = 256;
/** The step truncates the message to what the telemetry event accepts. */
const MAX_ERROR_MESSAGE_LENGTH = 10_000;

const count = () => z.number().int().min(0);

export const reportMaintainerRunInputSchema = lazySchema(() =>
  z.object({
    maintainer_id: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .describe('The maintainer the run belongs to, e.g. "communicates_with"'),
    source_id: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .describe('The integration the run read from, e.g. "jamf_pro"'),
    outcome: z.enum(MAINTAINER_RUN_OUTCOMES).describe('How the run ended.'),
    failed_stage: z
      .string()
      .max(MAX_ID_LENGTH)
      .optional()
      .describe('The stage that failed. Only reported when the outcome is "error".'),
    error_type: z.string().max(MAX_ERROR_TYPE_LENGTH).optional(),
    error_message: z.string().max(MAX_ERROR_MESSAGE_LENGTH).optional(),
    iterations: count().describe('Pages the run read.'),
    truncated: z.boolean().describe('Whether the run stopped at its page limit.'),
    scanned: count().describe('Records read from the source.'),
    qualified: count().describe('Records that produced a relationship.'),
    applied: count().describe('Entities whose relationships were written.'),
    dropped_not_in_store: count().describe('Entities skipped because they are not in the store.'),
    target_ids_not_in_store: count()
      .optional()
      .describe(
        'Related entities left out because they are not in the store. Only reported by a run that checks them.'
      ),
    failed: count().describe('Entities whose write failed for any other reason.'),
    metadata_docs_applied: count(),
    metadata_docs_failed: count(),
  })
);

export const reportMaintainerRunOutputSchema = lazySchema(() =>
  z.object({
    reported: z.boolean(),
  })
);

export const reportMaintainerRunStepCommonDefinition: CommonStepDefinition<
  typeof reportMaintainerRunInputSchema,
  typeof reportMaintainerRunOutputSchema
> = {
  id: REPORT_MAINTAINER_RUN_STEP_ID,
  label: i18n.translate('entityStore.workflow.steps.reportMaintainerRun.label', {
    defaultMessage: 'Report Entity Maintainer Run',
  }),
  description: i18n.translate('entityStore.workflow.steps.reportMaintainerRun.description', {
    defaultMessage: 'Report the summary of an entity maintainer run as telemetry.',
  }),
  category: StepCategory.KibanaEntityStore,
  exposure: 'managed_only',
  inputSchema: reportMaintainerRunInputSchema,
  outputSchema: reportMaintainerRunOutputSchema,
  documentation: {
    details: i18n.translate(
      'entityStore.workflow.steps.reportMaintainerRun.documentation.details',
      {
        defaultMessage:
          'Reports one entity maintainer run summary event for a workflow that maintains entities ' +
          'from a single source. The step adds the space, the execution id as the run id, and the ' +
          'time since the execution started as the duration.',
      }
    ),
    examples: [
      `## Report a completed run
\`\`\`yaml
- name: report
  type: ${REPORT_MAINTAINER_RUN_STEP_ID}
  with:
    maintainer_id: "communicates_with"
    source_id: "jamf_pro"
    outcome: "producing"
    iterations: "\${{ variables.iterations }}"
    truncated: false
    scanned: "\${{ variables.scanned }}"
    qualified: "\${{ variables.qualified }}"
    applied: "\${{ variables.applied }}"
    dropped_not_in_store: "\${{ variables.dropped_not_in_store }}"
    failed: "\${{ variables.failed }}"
    metadata_docs_applied: "\${{ variables.metadata_docs_applied }}"
    metadata_docs_failed: "\${{ variables.metadata_docs_failed }}"
\`\`\``,
    ],
  },
};
