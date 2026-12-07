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
import { VITAL_RATINGS } from '../core_web_vitals';
import { CHANGE_UNITS } from '../negligible_change';
import { OVERVIEW_KUERY_MAX_LENGTH } from '../overview_filters';
import { OVERVIEW_FILTERS_PARAM_MAX_LENGTH } from '../overview_filters_param';
import { environmentParam, serviceNameParam } from '../param_schemas';
import {
  ASSESSED_CORE_WEB_VITALS,
  CORE_WEB_VITALS_ASSESSMENT_STATUSES,
  MAX_WORST_PAGE_LENGTH,
  MAX_WORST_PAGES,
  MEASURE_UNITS,
  SCORECARD_SECTION_IDS,
  SCORECARD_VERDICTS,
} from '../types/scorecard';

export const GetScorecardReportStepTypeId = 'digital-experience.getScorecardReport';

/** Longest period the step reports on. */
export const MAX_LOOKBACK_DAYS = 90;
export const DEFAULT_LOOKBACK_DAYS = 7;
const MAX_TIME_ZONE_LENGTH = 64;
/** Bounds for a report passed in by a workflow, which is not validated by the runner. */
const MAX_SECTIONS = 10;
const MAX_SECTION_MEASURES = 50;
/** The longest label, title and measure id: what the scorecard writes is short, and a PDF draws what it is given. */
const MAX_LABEL_LENGTH = 256;
const MAX_MEASURE_ID_LENGTH = 64;
const MAX_ENVIRONMENTS = 200;

export const InputSchema = lazySchema(() =>
  z.object({
    service_name: serviceNameParam().describe('The name of the EDOT Browser application.'),
    environment: environmentParam()
      .optional()
      .describe('Only this environment; all of them when left out or set to ENVIRONMENT_ALL.'),
    filters: z
      .string()
      .max(OVERVIEW_FILTERS_PARAM_MAX_LENGTH)
      .optional()
      .describe('Encoded Digital Experience Overview filters (rison Filter[]), or empty for none.'),
    kuery: z
      .string()
      .max(OVERVIEW_KUERY_MAX_LENGTH)
      .optional()
      .describe('KQL query narrowing the report to matching OTel documents.'),
    lookback_days: z
      .number()
      .int()
      .min(1)
      .max(MAX_LOOKBACK_DAYS)
      .default(DEFAULT_LOOKBACK_DAYS)
      .describe(
        'How many full days ending yesterday to report on, compared with the same number before.'
      ),
    only_on_regression: z
      .boolean()
      .default(false)
      .describe(
        'When true, `should_send` is true only if something got worse than in the previous period, or the run was started by hand.'
      ),
    time_zone: z
      .string()
      .min(1)
      .max(MAX_TIME_ZONE_LENGTH)
      .default('UTC')
      .describe('IANA time zone used to snap the report to full-day boundaries.'),
  })
);

/** The latest moment a timestamp of a report can be, the year 2100: later is not a date of a report. */
const MAX_TIMESTAMP = 4102444800000;

const TimestampSchema = lazySchema(() => z.number().int().min(0).max(MAX_TIMESTAMP));

const PeriodSchema = lazySchema(() => z.object({ start: TimestampSchema, end: TimestampSchema }));

/** The share of the samples of a vital that are of one rating. */
const ShareSchema = lazySchema(() => z.number().min(0).max(1));

const VitalRatingsSchema = lazySchema(() =>
  z.object({
    good: ShareSchema,
    needsImprovement: ShareSchema,
    poor: ShareSchema,
  })
);

const CoreWebVitalsAssessmentSchema = lazySchema(() =>
  z.object({
    status: z.enum(CORE_WEB_VITALS_ASSESSMENT_STATUSES),
    failing: z.array(z.enum(ASSESSED_CORE_WEB_VITALS)).max(ASSESSED_CORE_WEB_VITALS.length),
  })
);

const WorstPageSchema = lazySchema(() =>
  z.object({
    page: z.string().min(1).max(MAX_WORST_PAGE_LENGTH),
    pageLoads: z.number().int().min(0),
    lcpP75Ms: z.number().min(0).nullable(),
    inpP75Ms: z.number().min(0).nullable(),
    clsP75: z.number().min(0).nullable(),
    failing: z.array(z.enum(ASSESSED_CORE_WEB_VITALS)).max(ASSESSED_CORE_WEB_VITALS.length),
    jsErrors: z.number().int().min(0).nullable(),
  })
);

const MeasureSchema = lazySchema(() =>
  z.object({
    id: z.string().max(MAX_MEASURE_ID_LENGTH),
    label: z.string().max(MAX_LABEL_LENGTH),
    unit: z.enum(MEASURE_UNITS),
    value: z.number().nullable(),
    previous: z.number().nullable(),
    change: z.number().nullable(),
    changeUnit: z.enum(CHANGE_UNITS),
    direction: z.enum(SCORECARD_VERDICTS),
    baseline: z.number().nullable(),
    baselineChange: z.number().nullable(),
    sampleCount: z.number().int().min(0).nullable(),
    rating: z.enum(VITAL_RATINGS).nullable(),
    ratings: VitalRatingsSchema.nullable(),
  })
);

/** The longest link: the scorecard's filters are in its URL. */
const MAX_LINK_LENGTH = 4096;

/** A link a report can carry: absolute, http(s) and plain ASCII, which a PDF link and an email both take as is. */
export const ReportLinkSchema = lazySchema(() =>
  z
    .string()
    .max(MAX_LINK_LENGTH)
    .regex(/^https?:\/\/[\x21-\x7e]+$/, 'Must be an absolute http(s) URL of printable ASCII.')
);

/** Where a report links to in Kibana: the live scorecard, and the scorecard of each worst page. */
export const ReportLinksSchema = lazySchema(() =>
  z.object({
    report: ReportLinkSchema.optional().describe('The live scorecard, with the report scope.'),
    pages: z
      .record(z.string().min(1).max(MAX_WORST_PAGE_LENGTH), ReportLinkSchema)
      .refine((pages) => Object.keys(pages).length <= MAX_WORST_PAGES, {
        message: `At most ${MAX_WORST_PAGES} pages.`,
      })
      .describe('The scorecard filtered to a page, by the page of the worst pages.'),
  })
);

/** The scorecard as data; the PDF step takes it as its input. */
export const ScorecardReportSchema = lazySchema(() =>
  z.object({
    serviceName: serviceNameParam(),
    environment: environmentParam().optional(),
    environments: z.array(environmentParam()).max(MAX_ENVIRONMENTS),
    period: PeriodSchema,
    previousPeriod: PeriodSchema,
    baselinePeriod: PeriodSchema,
    coreWebVitals: z.object({
      current: CoreWebVitalsAssessmentSchema,
      previous: CoreWebVitalsAssessmentSchema,
    }),
    generatedAt: TimestampSchema,
    sections: z
      .array(
        z.object({
          id: z.enum(SCORECARD_SECTION_IDS),
          title: z.string().max(MAX_LABEL_LENGTH),
          measures: z.array(MeasureSchema).max(MAX_SECTION_MEASURES),
        })
      )
      .max(MAX_SECTIONS),
    worstPages: z.array(WorstPageSchema).max(MAX_WORST_PAGES),
  })
);

export const OutputSchema = lazySchema(() =>
  z.object({
    report: ScorecardReportSchema,
    summary: z.string().describe('The key numbers and their change, as email Markdown.'),
    links: ReportLinksSchema.describe(
      'Links back to Kibana: the live scorecard and the scorecard of each worst page. Pass it to the PDF step.'
    ),
    slack_summary: z
      .string()
      .describe('The key numbers and their change, as a short Slack message (mrkdwn).'),
    teams_summary: z
      .string()
      .describe('The key numbers and their change, as a short Microsoft Teams message (Markdown).'),
    has_regression: z
      .boolean()
      .describe(
        'Whether a measure got worse than in the previous period, or the Core Web Vitals assessment starts to fail.'
      ),
    should_send: z
      .boolean()
      .describe(
        'Whether to deliver the report: always, unless `only_on_regression` is set and nothing got worse. A run started by hand always delivers. Use it as the `if` of the steps that deliver.'
      ),
  })
);

export type GetScorecardReportStepInputSchema = typeof InputSchema;
export type GetScorecardReportStepOutputSchema = typeof OutputSchema;

export const getScorecardReportStepCommonDefinition: CommonStepDefinition<
  GetScorecardReportStepInputSchema,
  GetScorecardReportStepOutputSchema
> = {
  id: GetScorecardReportStepTypeId,
  category: StepCategory.Kibana,
  exposure: 'internal',
  label: i18n.translate('xpack.digitalExperience.workflows.getScorecardReport.label', {
    defaultMessage: 'Digital Experience scorecard',
  }),
  description: i18n.translate('xpack.digitalExperience.workflows.getScorecardReport.description', {
    defaultMessage:
      'Gets the scorecard of an EDOT Browser application: page loads, load time, errors and Core Web Vitals, compared with the previous period.',
  }),
  documentation: {
    details: i18n.translate('xpack.digitalExperience.workflows.getScorecardReport.details', {
      defaultMessage:
        'Returns the scorecard as data in {report}, as an email Markdown {summary} and as the shorter messages {slackSummary} and {teamsSummary}, for the last {lookbackDays} full days ending yesterday in {timeZone} compared with the same number of days before them. It reads the data as the user the workflow runs as.',
      values: {
        report: '`report`',
        summary: '`summary`',
        slackSummary: '`slack_summary`',
        teamsSummary: '`teams_summary`',
        lookbackDays: '`lookback_days`',
        timeZone: '`time_zone`',
      },
    }),
    examples: [
      `## Weekly scorecard
\`\`\`yaml
- name: scorecard
  type: ${GetScorecardReportStepTypeId}
  with:
    service_name: "storefront-web"
    environment: "production"
    lookback_days: 7
    time_zone: "UTC"
\`\`\`
Set \`only_on_regression: true\` and give the steps that deliver the report \`if: "\${{ steps.scorecard.output.should_send == true }}"\` to send it only when something got worse. Use \`{{ steps.scorecard.output.summary }}\` as the message of an email step, \`{{ steps.scorecard.output.slack_summary }}\` as the text of a Slack step and \`{{ steps.scorecard.output.teams_summary }}\` as the message of a Microsoft Teams step.`,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
};
