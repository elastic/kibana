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

/**
 * The Slack connector types a report can post to. Slack (v2) posts the summary and attaches the
 * PDF; the legacy Slack API and webhook connectors post the summary and a link to the live view.
 */
export const DIGITAL_EXPERIENCE_REPORT_SLACK_CONNECTOR_TYPES = [
  '.slack2',
  '.slack_api',
  '.slack',
] as const;
export type DigitalExperienceReportSlackConnectorType =
  (typeof DIGITAL_EXPERIENCE_REPORT_SLACK_CONNECTOR_TYPES)[number];

export interface DigitalExperienceReportSlackDelivery {
  connectorId: string;
  connectorTypeId: DigitalExperienceReportSlackConnectorType;
  /**
   * The conversation to post to: its ID, or `#name` for the Slack API connector. Not used by the
   * webhook connector, which posts to the channel its webhook belongs to.
   */
  channel?: string;
  /**
   * False for a Slack (v2) connector that cannot upload a file, which is one that uses the Elastic
   * Slack app: it posts the summary only. Unset for the others, which also upload the PDF.
   */
  attachesPdf?: false;
}

export interface DigitalExperienceReportTeamsDelivery {
  connectorId: string;
}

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
  /** The email connector. The report is emailed to `recipients` when both are set. */
  connectorId?: string;
  recipients?: string[];
  /** Posts the report to Slack when set. */
  slack?: DigitalExperienceReportSlackDelivery;
  /** Posts the report to Microsoft Teams when set. */
  teams?: DigitalExperienceReportTeamsDelivery;
  /**
   * Delivers the report only when something got worse than in the previous period, unless it is
   * run by hand.
   */
  onlyOnRegression?: boolean;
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

// Every Slack connector posts the summary. A Slack (v2) connector with a token of its own then also
// uploads the PDF, with a snippet of its own.
const SLACK_DELIVERY_FILES = {
  '.slack2': 'delivery_slack_v2_message.yaml',
  '.slack_api': 'delivery_slack_api.yaml',
  '.slack': 'delivery_slack_webhook.yaml',
} as const satisfies Record<DigitalExperienceReportSlackConnectorType, string>;

// Only a Slack (v2) connector with a token of its own uploads the PDF; the others post the summary.
const slackAttachesPdf = ({
  connectorTypeId,
  attachesPdf,
}: DigitalExperienceReportSlackDelivery): boolean =>
  connectorTypeId === '.slack2' && attachesPdf !== false;

// The PDF is rendered only for the channels that read it, as its base64 is kept in the execution.
const readsPdf = (sendsEmail: boolean, slack?: DigitalExperienceReportSlackDelivery): boolean =>
  sendsEmail || (slack !== undefined && slackAttachesPdf(slack));

const getSlackDeliveryFiles = (slack: DigitalExperienceReportSlackDelivery): string[] => [
  SLACK_DELIVERY_FILES[slack.connectorTypeId],
  ...(slackAttachesPdf(slack) ? ['delivery_slack_v2_upload.yaml'] : []),
];

const joinWithAnd = (items: string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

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
  slack,
  teams,
  onlyOnRegression = false,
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

  const sendsEmail = Boolean(connectorId) && recipients.length > 0;
  const channels = [
    ...(sendsEmail ? ['email'] : []),
    ...(slack ? ['Slack'] : []),
    ...(teams ? ['Microsoft Teams'] : []),
  ];

  // User-supplied strings live in `consts` so Liquid does not evaluate template syntax at runtime;
  // every token is JSON-encoded so invalid values cannot change YAML structure.
  const render = (fileName: string, values: Record<string, unknown>): string =>
    renderJsonTemplate(readManagedWorkflowYaml(__dirname, fileName), values);

  const slackChannel = slack?.channel ?? '';
  return [
    render('scorecard_report.yaml', {
      __NAME__: name,
      __DESCRIPTION__: `Sends the Digital Experience scorecard of ${describeScope(
        serviceName,
        environment
      )}${channels.length > 0 ? ` by ${joinWithAnd(channels)}` : ''}`,
      __SERVICE_NAME__: serviceName,
      __ENVIRONMENT__: environment || ENVIRONMENT_ALL_VALUE,
      __FILTERS__: filters ?? '',
      __KUERY__: kuery ?? '',
      __EMAIL_SUBJECT__: name,
      __RRULE__: rrule,
      __LOOKBACK_DAYS__: lookbackDays,
      __ONLY_ON_REGRESSION__: onlyOnRegression,
      __TIME_ZONE__: timeZone,
    }),
    ...(readsPdf(sendsEmail, slack)
      ? [render('scorecard_pdf.yaml', { __TIME_ZONE__: timeZone })]
      : []),
    // A channel's steps run in the order of this list: email, Slack, then Teams.
    ...(sendsEmail
      ? [
          render('delivery_email.yaml', {
            __EMAIL_CONNECTOR_ID__: connectorId,
            __EMAIL_RECIPIENTS__: recipients,
          }),
        ]
      : []),
    ...(slack
      ? getSlackDeliveryFiles(slack).map((fileName) =>
          render(fileName, {
            __SLACK_CONNECTOR_ID__: slack.connectorId,
            __SLACK_CHANNEL__: slackChannel,
            // The Slack API connector takes a channel name or an ID, each in its own field.
            __SLACK_CHANNEL_FIELD__: slackChannel.startsWith('#') ? 'channelNames' : 'channelIds',
            __SLACK_CHANNEL_LIST__: [slackChannel],
          })
        )
      : []),
    ...(teams
      ? [render('delivery_teams.yaml', { __TEAMS_CONNECTOR_ID__: teams.connectorId })]
      : []),
  ].join('');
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
