/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { z, lazySchema } from '@kbn/zod/v4';
import { GetScorecardReportStepTypeId, ScorecardReportSchema } from './get_scorecard_report_step';
import { PdfAttachmentSchema } from './pdf_attachment';

export const RenderScorecardPdfStepTypeId = 'digital-experience.renderScorecardPdf';

const MAX_TIME_ZONE_LENGTH = 64;

export const InputSchema = lazySchema(() =>
  z.object({
    report: ScorecardReportSchema.describe(
      'The scorecard to render, the `report` output of the scorecard step.'
    ),
    time_zone: z
      .string()
      .min(1)
      .max(MAX_TIME_ZONE_LENGTH)
      .default('UTC')
      .describe('IANA time zone of the days the periods in the PDF are written in.'),
  })
);

export const OutputSchema = PdfAttachmentSchema;

export type RenderScorecardPdfStepInputSchema = typeof InputSchema;
export type RenderScorecardPdfStepOutputSchema = typeof OutputSchema;

export const renderScorecardPdfStepCommonDefinition: CommonStepDefinition<
  RenderScorecardPdfStepInputSchema,
  RenderScorecardPdfStepOutputSchema
> = {
  id: RenderScorecardPdfStepTypeId,
  category: StepCategory.Kibana,
  exposure: 'internal',
  label: i18n.translate('xpack.digitalExperience.workflows.renderScorecardPdf.label', {
    defaultMessage: 'Digital Experience scorecard PDF',
  }),
  description: i18n.translate('xpack.digitalExperience.workflows.renderScorecardPdf.description', {
    defaultMessage: 'Renders the scorecard of an EDOT Browser application as a PDF.',
  }),
  documentation: {
    details: i18n.translate('xpack.digitalExperience.workflows.renderScorecardPdf.details', {
      defaultMessage:
        'Renders the {report} of the scorecard step as a PDF. The output is an email attachment: put it in the {attachments} of an email step.',
      values: { report: '`report`', attachments: '`attachments`' },
    }),
    examples: [
      `## Weekly scorecard as a PDF attachment
\`\`\`yaml
- name: scorecard
  type: ${GetScorecardReportStepTypeId}
  with:
    service_name: "storefront-web"
- name: scorecard_pdf
  type: ${RenderScorecardPdfStepTypeId}
  with:
    report: \${{ steps.scorecard.output.report }}
    time_zone: "UTC"
- name: send_email
  type: email
  connector-id: my-email-connector
  with:
    to: ["team@example.com"]
    subject: "Weekly scorecard"
    message: "{{ steps.scorecard.output.summary }}"
    attachments:
      - \${{ steps.scorecard_pdf.output }}
\`\`\``,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
};
