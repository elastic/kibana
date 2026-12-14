/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const REPORT_DELIVERY_CONNECTORS_ENDPOINT =
  'GET /internal/digital_experience/report/delivery_connectors' as const;
export const SCHEDULED_REPORTS_LIST_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/report/schedules' as const;
export const SCHEDULED_REPORTS_CREATE_ENDPOINT =
  'POST /internal/digital_experience/applications/{serviceName}/report/schedules' as const;
export const SCHEDULED_REPORT_UPDATE_ENDPOINT =
  'PUT /internal/digital_experience/applications/{serviceName}/report/schedules/{scheduleId}' as const;
export const SCHEDULED_REPORT_SET_ENABLED_ENDPOINT =
  'PATCH /internal/digital_experience/applications/{serviceName}/report/schedules/{scheduleId}' as const;
export const SCHEDULED_REPORT_RUN_ENDPOINT =
  'POST /internal/digital_experience/applications/{serviceName}/report/schedules/{scheduleId}/run' as const;
export const SCHEDULED_REPORT_DELETE_ENDPOINT =
  'DELETE /internal/digital_experience/applications/{serviceName}/report/schedules/{scheduleId}' as const;

export const REPORT_TYPES = ['scorecard'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type ReportFrequency = (typeof REPORT_FREQUENCIES)[number];

export const REPORT_WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
export type ReportWeekday = (typeof REPORT_WEEKDAYS)[number];

export const REPORT_DELIVERY_CHANNELS = ['email', 'slack', 'teams'] as const;
export type ReportDeliveryChannel = (typeof REPORT_DELIVERY_CHANNELS)[number];

export const EMAIL_CONNECTOR_TYPE_ID = '.email' as const;
export const SLACK_V2_CONNECTOR_TYPE_ID = '.slack2' as const;
export const SLACK_API_CONNECTOR_TYPE_ID = '.slack_api' as const;
export const SLACK_WEBHOOK_CONNECTOR_TYPE_ID = '.slack' as const;
/**
 * The Slack connector types a report can post to. Slack (v2) attaches the PDF; the legacy Slack API
 * and webhook connectors post the summary with a link to the live scorecard.
 */
export const SLACK_CONNECTOR_TYPE_IDS = [
  SLACK_V2_CONNECTOR_TYPE_ID,
  SLACK_API_CONNECTOR_TYPE_ID,
  SLACK_WEBHOOK_CONNECTOR_TYPE_ID,
] as const;
export type SlackConnectorTypeId = (typeof SLACK_CONNECTOR_TYPE_IDS)[number];
export const TEAMS_CONNECTOR_TYPE_ID = '.teams' as const;

export const DEFAULT_REPORT_LOOKBACK_DAYS = 7;
export const MIN_REPORT_LOOKBACK_DAYS = 1;
export const MAX_REPORT_LOOKBACK_DAYS = 30;
export const MAX_REPORT_RECIPIENTS = 50;
export const MAX_SCHEDULED_REPORTS_PER_APPLICATION = 20;
export const MAX_SCHEDULED_REPORT_NAME_LENGTH = 200;
export const MAX_TIME_ZONE_LENGTH = 64;
export const MAX_RECIPIENT_LENGTH = 320;
export const MAX_SLACK_CHANNEL_LENGTH = 200;

/** A Slack conversation ID, like `C0123456789`. */
const SLACK_CHANNEL_ID_PATTERN = /^[A-Z][A-Z0-9]{8,}$/;
/** A Slack channel name, like `#web-performance`. */
const SLACK_CHANNEL_NAME_PATTERN = /^#\S+$/;
export const isSlackChannelId = (channel: string): boolean =>
  SLACK_CHANNEL_ID_PATTERN.test(channel);
export const isSlackChannelName = (channel: string): boolean =>
  SLACK_CHANNEL_NAME_PATTERN.test(channel);

/** A channel in the `allowedChannels` of a Slack API connector, by ID, name or both. */
export interface SlackAllowedChannel {
  id?: string;
  name: string;
}

const withoutHash = (name: string): string => name.replace(/^#/, '');

/** An allowed channel as the user knows it, by its name starting with `#`. */
export const getAllowedSlackChannelLabel = ({ name }: SlackAllowedChannel): string =>
  `#${withoutHash(name)}`;

/** The channel to send for an allowed one: its ID when it has one, else its name as `#name`. */
export const getAllowedSlackChannelValue = (channel: SlackAllowedChannel): string =>
  channel.id ?? getAllowedSlackChannelLabel(channel);

/** The allowed channel a channel value refers to: by name when it starts with `#`, else by ID. */
export const findAllowedSlackChannel = (
  channel: string,
  allowedChannels: readonly SlackAllowedChannel[]
): SlackAllowedChannel | undefined =>
  allowedChannels.find(({ id, name }) =>
    channel.startsWith('#') ? withoutHash(name) === withoutHash(channel) : id === channel
  );

/**
 * Whether a Slack API connector posts to a channel. It posts anywhere without an allowed list, and
 * otherwise checks a channel the way it does when it posts: a name against the names of the list,
 * and an ID against its IDs, when it has any.
 */
export const isSlackChannelAllowed = (
  channel: string,
  allowedChannels?: readonly SlackAllowedChannel[]
): boolean => {
  if (!allowedChannels?.length) {
    return true;
  }
  if (!channel.startsWith('#') && allowedChannels.every(({ id }) => id === undefined)) {
    return true;
  }
  return findAllowedSlackChannel(channel, allowedChannels) !== undefined;
};

/** Whether a Slack connector posts to a channel the report names, rather than the one of its webhook. */
export const slackConnectorTakesChannel = (connectorTypeId: string | undefined): boolean =>
  connectorTypeId !== undefined && connectorTypeId !== SLACK_WEBHOOK_CONNECTOR_TYPE_ID;

/** Whether a Slack connector uploads the PDF: the legacy connectors and the Elastic Slack app do not. */
export const slackConnectorAttachesPdf = (
  connector?: Pick<DeliveryConnectorOption, 'connectorTypeId' | 'canAttachFiles'>
): boolean =>
  connector?.connectorTypeId === SLACK_V2_CONNECTOR_TYPE_ID && connector.canAttachFiles !== false;

/** What is wrong with the Slack channel of a report, which the API and the flyout each put in words. */
export type SlackChannelIssue = 'required' | 'idOnly' | 'idOrName' | 'notAllowed';

/**
 * Checks the channel a report posts to (trimmed) against what its Slack connector takes: nothing for
 * a webhook, which posts where it belongs; the ID of the channel for a connector that uploads the PDF,
 * which cannot resolve a name; an ID or a `#name` for the Slack API connector; and only the channels
 * of its allowed list for a connector that has one. The Elastic Slack app takes a name or an ID.
 */
export const getSlackChannelIssue = (
  connector: Pick<
    DeliveryConnectorOption,
    'connectorTypeId' | 'canAttachFiles' | 'allowedChannels'
  >,
  channel: string
): SlackChannelIssue | undefined => {
  if (!slackConnectorTakesChannel(connector.connectorTypeId)) {
    return undefined;
  }
  if (!channel) {
    return 'required';
  }
  if (slackConnectorAttachesPdf(connector) && !isSlackChannelId(channel)) {
    return 'idOnly';
  }
  if (
    connector.connectorTypeId === SLACK_API_CONNECTOR_TYPE_ID &&
    !isSlackChannelId(channel) &&
    !isSlackChannelName(channel)
  ) {
    return 'idOrName';
  }
  return isSlackChannelAllowed(channel, connector.allowedChannels) ? undefined : 'notAllowed';
};

export const MAX_SCHEDULE_ID_LENGTH = 200;

export interface ScheduledReportSchedule {
  frequency: ReportFrequency;
  /** Used when `frequency === 'WEEKLY'`. */
  weekday?: ReportWeekday;
  /** Day of month (1..28) used when `frequency === 'MONTHLY'`. */
  monthday?: number;
  /** Hour (0..23) in `timeZone`. */
  hour: number;
  /** Minute (0..59). */
  minute: number;
  /** IANA time zone name (e.g. `'UTC'`). */
  timeZone: string;
}

export interface ScheduledReportInput {
  reportType: ReportType;
  name: string;
  environment?: string;
  /** Encoded Overview filters (rison `Filter[]`, see `overview_filters_param.ts`). */
  filters?: string;
  /** KQL query narrowing the report's OTel documents. */
  kuery?: string;
  lookbackDays: number;
  schedule: ScheduledReportSchedule;
  /** The email connector. A report is emailed when this is set along with `recipients`. */
  connectorId?: string;
  /** Email addresses to send the report to; none when it is not emailed. */
  recipients?: string[];
  /** Posts the summary, and the PDF where the connector can attach one, to Slack. */
  slack?: ScheduledReportSlackInput;
  /** Posts the summary and a link to the live scorecard to Microsoft Teams. */
  teams?: ScheduledReportTeamsInput;
  /**
   * Delivers a scheduled run only when something got worse than in the previous period; a run
   * started by hand always delivers. Unset delivers every run.
   */
  onlyOnRegression?: boolean;
  enabled: boolean;
}

export interface ScheduledReportSlackInput {
  connectorId: string;
  /**
   * The conversation to post to: its ID (`C0123456789`), or `#name` for the Slack API connector.
   * Not used by the webhook connector, which posts to the channel its webhook belongs to.
   */
  channel?: string;
}

export interface ScheduledReportTeamsInput {
  connectorId: string;
}

export interface ScheduledReportUpdateInput extends ScheduledReportInput {
  /** Document version loaded by the caller, rejected with 409 if modified concurrently. */
  expectedVersion?: number;
}

export interface ScheduledReportLastRun {
  status: string;
  startedAt: string;
}

export interface ScheduledReportSlack extends ScheduledReportSlackInput {
  connectorTypeId: SlackConnectorTypeId;
  /** Display name of the connector when it exists in the current space. */
  connectorName?: string;
}

export interface ScheduledReportTeams extends ScheduledReportTeamsInput {
  /** Display name of the connector when it exists in the current space. */
  connectorName?: string;
}

export interface ScheduledReport extends ScheduledReportInput {
  id: string;
  serviceName: string;
  /** Email addresses the report is sent to; empty when it is not emailed. */
  recipients: string[];
  /** Workflow document version for optimistic concurrency on edit. */
  version?: number;
  /** Display name of the email connector when it exists in the current space. */
  connectorName?: string;
  slack?: ScheduledReportSlack;
  teams?: ScheduledReportTeams;
  lastRun?: ScheduledReportLastRun;
}

export interface DeliveryConnectorOption {
  id: string;
  name: string;
  /** The connector type, like `.email` or `.slack2`. */
  connectorTypeId: string;
  /**
   * False for a connector that cannot upload a file: a Slack (v2) connector that uses the Elastic
   * Slack app, which only posts messages. Unset for the others.
   */
  canAttachFiles?: false;
  /**
   * The channels a Slack API connector is restricted to, which it rejects any other channel of at
   * run time. Unset when the connector has no such list.
   */
  allowedChannels?: SlackAllowedChannel[];
  isPreconfigured?: boolean;
  isDeprecated?: boolean;
}

export interface DeliveryChannelConnectors {
  /** False when no connector type of the channel is enabled by Kibana configuration or license. */
  enabled: boolean;
  /** The connector types of the channel that are enabled, which a new connector can be created as. */
  connectorTypeIds: string[];
  connectors: DeliveryConnectorOption[];
}

export interface ScheduledReportsListResponse {
  /** False when Workflows is not installed or licensed on this cluster. */
  available: boolean;
  reports: ScheduledReport[];
}

export interface DeliveryConnectorsResponse {
  /** False when Workflows is not installed or licensed on this cluster. */
  available: boolean;
  email: DeliveryChannelConnectors;
  slack: DeliveryChannelConnectors;
  teams: DeliveryChannelConnectors;
}

export interface SetScheduledReportEnabledResponse {
  id: string;
  enabled: boolean;
  /** Document version observed immediately before applying the toggle. */
  previousVersion?: number;
  /** Document version after applying the toggle. */
  version?: number;
}

export interface RunScheduledReportResponse {
  executionId: string;
}

export interface DeleteScheduledReportResponse {
  deleted: true;
}
