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
import { MAX_ENVIRONMENT_LENGTH, MAX_SERVICE_NAME_LENGTH } from '../filter_lengths';
import { environmentParam, serviceNameParam } from '../param_schemas';
import {
  ASSESSED_CORE_WEB_VITALS,
  CORE_WEB_VITALS_ASSESSMENT_STATUSES,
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
    time_zone: z
      .string()
      .min(1)
      .max(MAX_TIME_ZONE_LENGTH)
      .default('UTC')
      .describe('IANA time zone used to snap the report to full-day boundaries.'),
  })
);

const PeriodSchema = lazySchema(() => z.object({ start: z.number(), end: z.number() }));

const VitalRatingsSchema = lazySchema(() =>
  z.object({
    good: z.number(),
    needsImprovement: z.number(),
    poor: z.number(),
  })
);

const CoreWebVitalsAssessmentSchema = lazySchema(() =>
  z.object({
    status: z.enum(CORE_WEB_VITALS_ASSESSMENT_STATUSES),
    failing: z.array(z.enum(ASSESSED_CORE_WEB_VITALS)),
  })
);

const WorstPageSchema = lazySchema(() =>
  z.object({
    page: z.string(),
    pageLoads: z.number(),
    lcpP75Ms: z.number().nullable(),
    inpP75Ms: z.number().nullable(),
    clsP75: z.number().nullable(),
    failing: z.array(z.enum(ASSESSED_CORE_WEB_VITALS)),
    jsErrors: z.number().nullable(),
  })
);

const MeasureSchema = lazySchema(() =>
  z.object({
    id: z.string(),
    label: z.string(),
    unit: z.enum(MEASURE_UNITS),
    value: z.number().nullable(),
    previous: z.number().nullable(),
    change: z.number().nullable(),
    changeUnit: z.enum(CHANGE_UNITS),
    direction: z.enum(SCORECARD_VERDICTS),
    baseline: z.number().nullable(),
    baselineChange: z.number().nullable(),
    sampleCount: z.number().nullable(),
    rating: z.enum(VITAL_RATINGS).nullable(),
    ratings: VitalRatingsSchema.nullable(),
  })
);

/** The scorecard as data; the PDF step takes it as its input. */
export const ScorecardReportSchema = lazySchema(() =>
  z.object({
    serviceName: z.string().max(MAX_SERVICE_NAME_LENGTH),
    environment: z.string().max(MAX_ENVIRONMENT_LENGTH).optional(),
    environments: z.array(z.string()),
    period: PeriodSchema,
    previousPeriod: PeriodSchema,
    baselinePeriod: PeriodSchema,
    coreWebVitals: z.object({
      current: CoreWebVitalsAssessmentSchema,
      previous: CoreWebVitalsAssessmentSchema,
    }),
    generatedAt: z.number(),
    sections: z
      .array(
        z.object({
          id: z.enum(SCORECARD_SECTION_IDS),
          title: z.string(),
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
        'Returns the scorecard as data in {report} and as an email Markdown {summary}, for the last {lookbackDays} full days ending yesterday in {timeZone} compared with the same number of days before them. It reads the data as the user the workflow runs as.',
      values: {
        report: '`report`',
        summary: '`summary`',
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
Use \`{{ steps.scorecard.output.summary }}\` as the message of an email step.`,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
};
