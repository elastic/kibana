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
import {
  GetScorecardReportStepTypeId,
  ReportLinksSchema,
  ScorecardReportSchema,
} from './get_scorecard_report_step';
import { MAX_PDF_BYTES } from '../report_link';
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
    links: ReportLinksSchema.optional().describe(
      'The `links` output of the scorecard step: the PDF links to the live scorecard and to the scorecard of each worst page. Left out, the PDF has no links.'
    ),
  })
);

export const PDF_DETAILS = ['full', 'compact', 'omitted'] as const;

export const OutputSchema = lazySchema(() =>
  z.object({
    attachments: z
      .array(PdfAttachmentSchema)
      .max(1)
      .describe(
        'The PDF as an email attachment, to use as the `attachments` of an email step. Empty when the PDF is left out for its size.'
      ),
    detail: z
      .enum(PDF_DETAILS)
      .describe(
        '`full`; `compact` when the full PDF is over the size limit (no worst pages, baselines, samples or rating bars); `omitted` when even that is, and the delivery goes without a PDF.'
      ),
    size_bytes: z.number().int().min(0).describe('The size of the PDF; 0 when omitted.'),
  })
);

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
        'Renders the {report} of the scorecard step as a PDF, with the {links} of the step as links back to Kibana. The {attachments} of the output are for an email step. A PDF over {limit} is rendered in a compact version, and left out when that is over as well: {detail} says which, so the other deliveries can check it.',
      values: {
        report: '`report`',
        links: '`links`',
        attachments: '`attachments`',
        detail: '`detail`',
        limit: `${MAX_PDF_BYTES / (1024 * 1024)} MB`,
      },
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
    links: \${{ steps.scorecard.output.links }}
    time_zone: "UTC"
- name: send_email
  type: email
  connector-id: my-email-connector
  with:
    to: ["team@example.com"]
    subject: "Weekly scorecard"
    message: "{{ steps.scorecard.output.summary }}"
    attachments: \${{ steps.scorecard_pdf.output.attachments }}
\`\`\``,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
};
