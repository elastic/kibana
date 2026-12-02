/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ManagedWorkflowDefinition, ManagedWorkflowTemplateValues } from '../../types';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

export const DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID =
  'system-digital-experience-scorecard-report';

export const DIGITAL_EXPERIENCE_REPORT_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type DigitalExperienceReportFrequency =
  (typeof DIGITAL_EXPERIENCE_REPORT_FREQUENCIES)[number];

export const DIGITAL_EXPERIENCE_REPORT_WEEKDAYS = [
  'MO',
  'TU',
  'WE',
  'TH',
  'FR',
  'SA',
  'SU',
] as const;
export type DigitalExperienceReportWeekday = (typeof DIGITAL_EXPERIENCE_REPORT_WEEKDAYS)[number];

export interface DigitalExperienceScorecardReportTemplateValues extends ManagedWorkflowTemplateValues {
  name: string;
  serviceName: string;
  environment?: string;
  /** Encoded Digital Experience Overview filters (rison Filter[]). */
  filters?: string;
  /** KQL query narrowing the report's OTel documents. */
  kuery?: string;
  lookbackDays: number;
  frequency: DigitalExperienceReportFrequency;
  /** Used when `frequency === 'WEEKLY'`. */
  weekday?: DigitalExperienceReportWeekday;
  /** Day of month (1..28) used when `frequency === 'MONTHLY'`. */
  monthday?: number;
  /** Hour (0..23) in `timeZone`. */
  hour: number;
  /** Minute (0..59). */
  minute: number;
  /** IANA time zone name (e.g. `'UTC'`). */
  timeZone: string;
  connectorId: string;
  recipients: string[];
}

// Mirrors `@kbn/apm-types`, which `@kbn/workflows` does not depend on.
const ENVIRONMENT_ALL_VALUE = 'ENVIRONMENT_ALL';
const ENVIRONMENT_NOT_DEFINED_VALUE = 'ENVIRONMENT_NOT_DEFINED';

const TEMPLATE_TOKEN = /__[A-Z_]+__/g;

const renderJsonTemplate = (template: string, values: Record<string, unknown>): string =>
  template.replace(TEMPLATE_TOKEN, (token) =>
    token in values ? (JSON.stringify(values[token]) ?? 'null') : token
  );

const describeScope = (serviceName: string, environment?: string): string => {
  if (!environment || environment === ENVIRONMENT_ALL_VALUE) {
    return serviceName;
  }
  const label = environment === ENVIRONMENT_NOT_DEFINED_VALUE ? 'Not defined' : environment;
  return `${serviceName} (${label})`;
};

const renderScorecardReportYaml = ({
  name,
  serviceName,
  environment,
  filters,
  kuery,
  lookbackDays,
  frequency,
  weekday,
  monthday,
  hour,
  minute,
  timeZone,
  connectorId,
  // Default for registry-wide tests that render every yamlTemplate with placeholder values.
  recipients = [],
}: DigitalExperienceScorecardReportTemplateValues): string => {
  const rrule = {
    freq: frequency,
    interval: 1,
    tzid: timeZone,
    ...(frequency === 'WEEKLY' ? { byweekday: [weekday ?? 'MO'] } : {}),
    ...(frequency === 'MONTHLY' ? { bymonthday: [monthday ?? 1] } : {}),
    byhour: [hour],
    byminute: [minute],
  };

  // User-supplied strings live in `consts` so Liquid does not evaluate template syntax at runtime;
  // every token is JSON-encoded so invalid values cannot change YAML structure.
  return renderJsonTemplate(readManagedWorkflowYaml(__dirname, 'scorecard_report.yaml'), {
    __NAME__: name,
    __DESCRIPTION__: `Emails the Digital Experience scorecard of ${describeScope(serviceName, environment)}`,
    __SERVICE_NAME__: serviceName,
    __ENVIRONMENT__: environment || ENVIRONMENT_ALL_VALUE,
    __FILTERS__: filters ?? '',
    __KUERY__: kuery ?? '',
    __EMAIL_SUBJECT__: name,
    __RRULE__: rrule,
    __LOOKBACK_DAYS__: lookbackDays,
    __TIME_ZONE__: timeZone,
    __CONNECTOR_ID__: connectorId,
    __RECIPIENTS__: recipients,
  });
};

// `restorable` preserves enablement (and its Task Manager schedule) across managed upgrades.
export const DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW = {
  id: DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
  pluginId: 'digitalExperience',
  version: 1,
  billable: false,
  yamlTemplate: renderScorecardReportYaml,
  management: {
    lifecycle: 'dynamic',
    versionStrategy: 'auto',
    enablement: 'restorable',
  },
} as const satisfies ManagedWorkflowDefinition<DigitalExperienceScorecardReportTemplateValues>;
