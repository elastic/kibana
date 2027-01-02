/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { BaseStepDefinition } from '@kbn/workflows';
import { i18n } from '@kbn/i18n';
import { BULK_CREATE_ALERT_NOTES_LIMIT } from '../../../constants';
import {
  MAX_DOCUMENT_ID_LENGTH,
  MAX_NOTE_TEXT_LENGTH,
  MAX_WORKFLOW_MESSAGE_LENGTH,
} from '../common/constants';

export const BulkCreateAlertNotesStepId = 'security.bulkCreateAlertNotes' as const;

export const bulkCreateAlertNotesInputSchema = lazySchema(() =>
  z.object({
    text: z
      .string()
      .min(1)
      .max(MAX_NOTE_TEXT_LENGTH)
      .describe('The text content of the note. Markdown is supported.'),
    alert_ids: z
      .array(z.string().min(1).max(MAX_DOCUMENT_ID_LENGTH))
      .min(1)
      .max(BULK_CREATE_ALERT_NOTES_LIMIT)
      .describe('The Elasticsearch `_id`s of the alerts to add the note to.'),
  })
);

export const bulkCreateAlertNotesOutputSchema = lazySchema(() =>
  z.object({
    success: z.boolean().describe('True when every alert got the note.'),
    created: z
      .array(z.object({ note_id: z.string(), alert_id: z.string() }))
      .describe('The notes that were created.'),
    failed: z
      .array(z.object({ alert_id: z.string(), message: z.string() }))
      .describe('The alerts that did not get the note, with the reason.'),
    message: z.string().max(MAX_WORKFLOW_MESSAGE_LENGTH).optional(),
  })
);

export const bulkCreateAlertNotesStepCommonDefinition: BaseStepDefinition<
  typeof bulkCreateAlertNotesInputSchema,
  typeof bulkCreateAlertNotesOutputSchema
> = {
  id: BulkCreateAlertNotesStepId,
  label: i18n.translate('xpack.securitySolution.workflows.steps.bulkCreateAlertNotes.label', {
    defaultMessage: 'Add Note to Alerts',
  }),
  description: i18n.translate(
    'xpack.securitySolution.workflows.steps.bulkCreateAlertNotes.description',
    {
      defaultMessage: 'Add the same note to many alerts. Each alert gets its own note.',
    }
  ),
  category: StepCategory.KibanaSecurity,
  inputSchema: bulkCreateAlertNotesInputSchema,
  outputSchema: bulkCreateAlertNotesOutputSchema,
  stability: 'tech_preview',
  documentation: {
    details: i18n.translate(
      'xpack.securitySolution.workflows.steps.bulkCreateAlertNotes.documentation.details',
      {
        defaultMessage:
          'Creates one independent note on each alert in `alert_ids`, up to {limit} alerts. A failure on one alert does not fail the step. The output lists the created notes and the failed alerts.',
        values: { limit: BULK_CREATE_ALERT_NOTES_LIMIT },
      }
    ),
    examples: [
      `## Add a note to the alerts of a trigger
\`\`\`yaml
- name: note_alerts
  type: security.bulkCreateAlertNotes
  with:
    text: "Triaged automatically by the enrichment workflow."
    alert_ids: "\${{ event.alerts | map: '_id' }}"
\`\`\``,
    ],
  },
};
