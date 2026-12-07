/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { badRequest, conflict, forbidden, notFound, serverUnavailable } from '@hapi/boom';
import { isEqual } from 'lodash';
import { WorkflowsConnectorFeatureId } from '@kbn/actions-plugin/common';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { RELAY_AUTH_ID } from '@kbn/connector-specs';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import {
  WorkflowDisabledError,
  WorkflowInvalidError,
  WorkflowNotFoundError,
} from '@kbn/workflows/common/errors';
import {
  DIGITAL_EXPERIENCE_REPORT_FREQUENCIES,
  DIGITAL_EXPERIENCE_REPORT_SLACK_CONNECTOR_TYPES,
  DIGITAL_EXPERIENCE_REPORT_WEEKDAYS,
  DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
  type DigitalExperienceScorecardReportTemplateValues,
} from '@kbn/workflows/managed';
import type {
  ManagedWorkflowInstanceState,
  PluginScopedManagedWorkflowsApi,
  WorkflowsClient,
} from '@kbn/workflows/server/types';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsManagementApi } from '@kbn/workflows-management-plugin/server';
import { z, lazySchema } from '@kbn/zod/v4';
import type {
  DeleteScheduledReportResponse,
  DeliveryChannelConnectors,
  DeliveryConnectorOption,
  DeliveryConnectorsResponse,
  ReportDeliveryChannel,
  ReportType,
  RunScheduledReportResponse,
  ScheduledReport,
  ScheduledReportInput,
  ScheduledReportLastRun,
  ScheduledReportSchedule,
  ScheduledReportUpdateInput,
  ScheduledReportsListResponse,
  SetScheduledReportEnabledResponse,
  SlackAllowedChannel,
  SlackConnectorTypeId,
} from '../../../common/types/scheduled_reports';
import {
  DEFAULT_REPORT_LOOKBACK_DAYS,
  EMAIL_CONNECTOR_TYPE_ID,
  MAX_SCHEDULED_REPORTS_PER_APPLICATION,
  SLACK_API_CONNECTOR_TYPE_ID,
  SLACK_CONNECTOR_TYPE_IDS,
  SLACK_V2_CONNECTOR_TYPE_ID,
  SLACK_WEBHOOK_CONNECTOR_TYPE_ID,
  TEAMS_CONNECTOR_TYPE_ID,
  isSlackChannelAllowed,
  isSlackChannelId,
  isSlackChannelName,
} from '../../../common/types/scheduled_reports';
import { encodeOverviewFilters, readOverviewFilters } from '../../../common/overview_filters_param';
import { describeError } from '../helpers/errors';

export const MANAGED_WORKFLOW_OWNER = 'digitalExperience';

const EXECUTION_FETCH_CONCURRENCY = 5;

const REPORT_TYPE_WORKFLOW_IDS = {
  scorecard: DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
} as const satisfies Record<ReportType, string>;

type ReportWorkflowDefinitionId = (typeof REPORT_TYPE_WORKFLOW_IDS)[ReportType];

const WORKFLOW_ID_TO_REPORT_TYPE: ReadonlyMap<string, ReportType> = new Map(
  (Object.entries(REPORT_TYPE_WORKFLOW_IDS) as Array<[ReportType, ReportWorkflowDefinitionId]>).map(
    ([reportType, definitionId]) => [definitionId, reportType]
  )
);

export interface ScheduledReportsWorkflowsServices {
  workflowsExtensions: WorkflowsExtensionsServerPluginStart | undefined;
  workflowsManagement: WorkflowsManagementApi | undefined;
  actions: ActionsPluginStart | undefined;
  licensing: LicensingPluginStart | undefined;
  validateEmailAddresses: ((addresses: string[]) => string | undefined) | undefined;
  getManagedWorkflowsClient: () => Promise<PluginScopedManagedWorkflowsApi | undefined>;
}

interface ActiveWorkflowsServices {
  workflowsClient: WorkflowsClient;
  workflowsManagement: WorkflowsManagementApi;
  actions: ActionsPluginStart;
  validateEmailAddresses: ((addresses: string[]) => string | undefined) | undefined;
  managedWorkflows: PluginScopedManagedWorkflowsApi;
}

const getSpaceId = (request: KibanaRequest): string => request.spaceId ?? 'default';

const normalizeEnvironment = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== ENVIRONMENT_ALL_VALUE ? trimmed : undefined;
};

const normalizeFilters = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? encodeOverviewFilters(readOverviewFilters(trimmed)) : undefined;
};

const normalizeKuery = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const normalizeRecipients = (recipients: string[] = []): string[] =>
  Array.from(new Set(recipients.map((entry) => entry.trim())));

const disabledRunError = () =>
  badRequest(
    i18n.translate('xpack.digitalExperience.api.scheduledReportDisabledRun', {
      defaultMessage: 'Enable the scheduled report before running it.',
    })
  );

const invalidWorkflowError = () =>
  badRequest(
    i18n.translate('xpack.digitalExperience.api.scheduledReportInvalidWorkflow', {
      defaultMessage: 'The scheduled report configuration is invalid.',
    })
  );

// `WorkflowForbiddenError` isn't re-exported by `@kbn/workflows-management-plugin/server`, but
// explicitly sets `statusCode = 403` for cross-plugin HTTP wrappers.
const isForbiddenWorkflowError = (error: unknown): boolean =>
  error instanceof Error && 'statusCode' in error && error.statusCode === 403;

const mapWorkflowError = (error: unknown): unknown => {
  if (error instanceof WorkflowNotFoundError) {
    return notFound();
  }
  if (error instanceof WorkflowDisabledError) {
    return disabledRunError();
  }
  if (error instanceof WorkflowInvalidError) {
    return invalidWorkflowError();
  }
  if (isForbiddenWorkflowError(error)) {
    return forbidden(
      i18n.translate('xpack.digitalExperience.api.scheduledReportForbidden', {
        defaultMessage: 'You do not have permission to access this scheduled report.',
      })
    );
  }
  return error;
};

const withMappedWorkflowError = async <T>(operation: () => Promise<T>): Promise<T> => {
  try {
    return await operation();
  } catch (error) {
    throw mapWorkflowError(error);
  }
};

// Keyed against `DigitalExperienceScorecardReportTemplateValues` so adding a template field fails
// type-checking here instead of being silently dropped by `parseTemplateValues`.
const templateValuesSchema = lazySchema(
  (): z.ZodType<DigitalExperienceScorecardReportTemplateValues> => {
    const shape = {
      name: z.string(),
      serviceName: z.string(),
      environment: z.unknown().transform(normalizeEnvironment).optional(),
      filters: z.unknown().transform(normalizeFilters).optional(),
      kuery: z.unknown().transform(normalizeKuery).optional(),
      lookbackDays: z
        .number()
        .optional()
        .transform((value) => value ?? DEFAULT_REPORT_LOOKBACK_DAYS),
      frequency: z.enum(DIGITAL_EXPERIENCE_REPORT_FREQUENCIES),
      weekday: z.enum(DIGITAL_EXPERIENCE_REPORT_WEEKDAYS).optional(),
      monthday: z.number().optional(),
      hour: z.number(),
      minute: z.number(),
      timeZone: z.string(),
      connectorId: z.string().optional(),
      recipients: z.array(z.string()).optional(),
      slack: z
        .object({
          connectorId: z.string(),
          connectorTypeId: z.enum(DIGITAL_EXPERIENCE_REPORT_SLACK_CONNECTOR_TYPES),
          channel: z.string().optional(),
          attachesPdf: z.literal(false).optional(),
        })
        .optional(),
      teams: z.object({ connectorId: z.string() }).optional(),
      onlyOnRegression: z.boolean().optional(),
    } satisfies Record<keyof DigitalExperienceScorecardReportTemplateValues, z.ZodType>;

    return z
      .object(shape)
      .transform(
        ({
          environment,
          filters,
          kuery,
          weekday,
          monthday,
          connectorId,
          recipients,
          slack,
          teams,
          onlyOnRegression,
          ...rest
        }) => ({
          ...rest,
          ...(environment !== undefined ? { environment } : {}),
          ...(filters !== undefined ? { filters } : {}),
          ...(kuery !== undefined ? { kuery } : {}),
          ...(weekday !== undefined ? { weekday } : {}),
          ...(monthday !== undefined ? { monthday } : {}),
          ...(connectorId !== undefined ? { connectorId } : {}),
          ...(recipients !== undefined ? { recipients } : {}),
          ...(slack !== undefined
            ? {
                slack: {
                  connectorId: slack.connectorId,
                  connectorTypeId: slack.connectorTypeId,
                  ...(slack.channel !== undefined ? { channel: slack.channel } : {}),
                  ...(slack.attachesPdf === false ? { attachesPdf: false as const } : {}),
                },
              }
            : {}),
          ...(teams !== undefined ? { teams: { connectorId: teams.connectorId } } : {}),
          ...(onlyOnRegression ? { onlyOnRegression: true } : {}),
        })
      );
  }
);

const parseTemplateValues = (
  raw: ManagedWorkflowInstanceState['templateValues']
): DigitalExperienceScorecardReportTemplateValues | undefined => {
  const parsed = templateValuesSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
};

const toSchedule = (
  values: DigitalExperienceScorecardReportTemplateValues
): ScheduledReportSchedule => ({
  frequency: values.frequency,
  ...(values.frequency === 'WEEKLY' ? { weekday: values.weekday ?? 'MO' } : {}),
  ...(values.frequency === 'MONTHLY' ? { monthday: values.monthday ?? 1 } : {}),
  hour: values.hour,
  minute: values.minute,
  timeZone: values.timeZone,
});

const toTemplateValues = (
  serviceName: string,
  input: ScheduledReportInput,
  delivery: ResolvedDelivery
): DigitalExperienceScorecardReportTemplateValues => {
  const environment = normalizeEnvironment(input.environment);
  const filters = normalizeFilters(input.filters);
  const kuery = normalizeKuery(input.kuery);
  const recipients = normalizeRecipients(input.recipients);
  const slackChannel = input.slack?.channel?.trim();
  const { schedule } = input;
  return {
    name: input.name.trim(),
    serviceName,
    ...(environment ? { environment } : {}),
    ...(filters ? { filters } : {}),
    ...(kuery ? { kuery } : {}),
    lookbackDays: input.lookbackDays,
    frequency: schedule.frequency,
    ...(schedule.frequency === 'WEEKLY' ? { weekday: schedule.weekday ?? 'MO' } : {}),
    ...(schedule.frequency === 'MONTHLY' ? { monthday: schedule.monthday ?? 1 } : {}),
    hour: schedule.hour,
    minute: schedule.minute,
    timeZone: schedule.timeZone,
    ...(delivery.email ? { connectorId: delivery.email.id, recipients } : {}),
    ...(delivery.slack
      ? {
          slack: {
            connectorId: delivery.slack.id,
            connectorTypeId: delivery.slack.connectorTypeId,
            ...(delivery.slack.canAttachFiles === false ? { attachesPdf: false as const } : {}),
            // The webhook connector posts to the channel of its webhook.
            ...(slackChannel && delivery.slack.connectorTypeId !== SLACK_WEBHOOK_CONNECTOR_TYPE_ID
              ? { channel: slackChannel }
              : {}),
          },
        }
      : {}),
    ...(delivery.teams ? { teams: { connectorId: delivery.teams.id } } : {}),
    ...(input.onlyOnRegression ? { onlyOnRegression: true } : {}),
  };
};

const toScheduledReport = ({
  id,
  reportType,
  values,
  enabled,
  version,
  connectorNames,
  lastRun,
}: {
  id: string;
  reportType: ReportType;
  values: DigitalExperienceScorecardReportTemplateValues;
  enabled: boolean;
  version?: number | null;
  /** The display names of the connectors, by connector ID, that exist in the current space. */
  connectorNames: ReadonlyMap<string, string>;
  lastRun?: ScheduledReportLastRun;
}): ScheduledReport => {
  const emailConnectorName = values.connectorId
    ? connectorNames.get(values.connectorId)
    : undefined;
  const slackConnectorName = values.slack
    ? connectorNames.get(values.slack.connectorId)
    : undefined;
  const teamsConnectorName = values.teams
    ? connectorNames.get(values.teams.connectorId)
    : undefined;
  return {
    id,
    reportType,
    serviceName: values.serviceName,
    name: values.name,
    ...(values.environment ? { environment: values.environment } : {}),
    ...(values.filters ? { filters: values.filters } : {}),
    ...(values.kuery ? { kuery: values.kuery } : {}),
    lookbackDays: values.lookbackDays,
    schedule: toSchedule(values),
    ...(values.connectorId ? { connectorId: values.connectorId } : {}),
    ...(version != null ? { version } : {}),
    ...(emailConnectorName ? { connectorName: emailConnectorName } : {}),
    recipients: values.recipients ?? [],
    ...(values.slack
      ? {
          slack: {
            connectorId: values.slack.connectorId,
            connectorTypeId: values.slack.connectorTypeId,
            ...(values.slack.channel ? { channel: values.slack.channel } : {}),
            ...(slackConnectorName ? { connectorName: slackConnectorName } : {}),
          },
        }
      : {}),
    ...(values.teams
      ? {
          teams: {
            connectorId: values.teams.connectorId,
            ...(teamsConnectorName ? { connectorName: teamsConnectorName } : {}),
          },
        }
      : {}),
    ...(values.onlyOnRegression ? { onlyOnRegression: true } : {}),
    enabled,
    ...(lastRun ? { lastRun } : {}),
  };
};

const resolveActiveServices = async (
  services: ScheduledReportsWorkflowsServices,
  request: KibanaRequest
): Promise<ActiveWorkflowsServices | undefined> => {
  const {
    workflowsExtensions,
    workflowsManagement,
    actions,
    licensing,
    validateEmailAddresses,
    getManagedWorkflowsClient,
  } = services;
  if (!workflowsExtensions || !workflowsManagement || !actions || !licensing) {
    return undefined;
  }
  const license = await licensing.getLicense();
  if (!license.isActive) {
    return undefined;
  }
  const workflowsClient = await workflowsExtensions.getClient(request);
  if (!workflowsClient.isWorkflowsAvailable) {
    return undefined;
  }
  const managedWorkflows = await getManagedWorkflowsClient();
  if (!managedWorkflows) {
    return undefined;
  }
  return {
    workflowsClient,
    workflowsManagement,
    actions,
    validateEmailAddresses,
    managedWorkflows,
  };
};

const requireActiveServices = async (
  services: ScheduledReportsWorkflowsServices,
  request: KibanaRequest
): Promise<ActiveWorkflowsServices> => {
  const active = await resolveActiveServices(services, request);
  if (!active) {
    throw serverUnavailable(
      i18n.translate('xpack.digitalExperience.api.scheduledReportsUnavailable', {
        defaultMessage: 'Scheduled reports require Workflows to be enabled and licensed.',
      })
    );
  }
  return active;
};

const persistFailedError = () =>
  serverUnavailable(
    i18n.translate('xpack.digitalExperience.api.scheduledReportPersistFailed', {
      defaultMessage: 'Workflows is temporarily unavailable. Try again shortly.',
    })
  );

// Fail upfront if the caller lacks execute privileges on a connector type instead of later in Task Manager.
const assertCanExecuteConnectorTypes = async (
  actions: ActionsPluginStart,
  request: KibanaRequest,
  connectorTypeIds: readonly string[]
): Promise<void> => {
  const authorization = actions.getActionsAuthorizationWithRequest(request);
  for (const actionTypeId of new Set(connectorTypeIds)) {
    await authorization.ensureAuthorized({ operation: 'execute', actionTypeId });
  }
};

/** The connector types a report delivers through, which the user running it must be able to execute. */
const getDeliveryConnectorTypeIds = (
  values: DigitalExperienceScorecardReportTemplateValues
): string[] => [
  ...(values.connectorId ? [EMAIL_CONNECTOR_TYPE_ID] : []),
  ...(values.slack ? [values.slack.connectorTypeId] : []),
  ...(values.teams ? [TEAMS_CONNECTOR_TYPE_ID] : []),
];

const assertAllowedRecipients = (
  validateEmailAddresses: ((addresses: string[]) => string | undefined) | undefined,
  recipients: string[]
): void => {
  const invalidMessage = validateEmailAddresses?.(recipients);
  if (invalidMessage) {
    throw badRequest(invalidMessage);
  }
};

const CHANNEL_CONNECTOR_TYPE_IDS = {
  email: [EMAIL_CONNECTOR_TYPE_ID],
  slack: SLACK_CONNECTOR_TYPE_IDS,
  teams: [TEAMS_CONNECTOR_TYPE_ID],
} as const;

// A Slack (v2) connector connected through the Elastic Slack app holds no token of its own, and the
// app only posts messages: it rejects the upload of a file. The auth type is kept in the plain
// config, so it is known without reading the secrets.
const usesElasticSlackApp = (
  actionTypeId: string,
  config: Record<string, unknown> | undefined
): boolean => actionTypeId === SLACK_V2_CONNECTOR_TYPE_ID && config?.authType === RELAY_AUTH_ID;

// The Slack API connector can restrict the channels it posts to, in its plain config, and rejects any
// other at run time. It is read here so a schedule to a channel outside the list is refused when it
// is saved instead of failing on every run. A missing or empty list means no restriction.
const getSlackAllowedChannels = (
  actionTypeId: string,
  config: Record<string, unknown> | undefined
): SlackAllowedChannel[] | undefined => {
  const allowed = config?.allowedChannels;
  if (actionTypeId !== SLACK_API_CONNECTOR_TYPE_ID || !Array.isArray(allowed)) {
    return undefined;
  }
  const channels = allowed.flatMap((entry: unknown): SlackAllowedChannel[] => {
    if (typeof entry !== 'object' || entry === null || !('name' in entry)) {
      return [];
    }
    const { name } = entry;
    const id = 'id' in entry ? entry.id : undefined;
    return typeof name === 'string' && name.length > 0
      ? [{ name, ...(typeof id === 'string' && id.length > 0 ? { id } : {}) }]
      : [];
  });
  return channels.length > 0 ? channels : undefined;
};

const fetchDeliveryConnectors = async (
  actions: ActionsPluginStart,
  request: KibanaRequest
): Promise<Omit<DeliveryConnectorsResponse, 'available'>> => {
  const actionsClient = await actions.getActionsClientWithRequest(request);
  const [actionTypes, connectors] = await Promise.all([
    actionsClient.listTypes({
      featureId: WorkflowsConnectorFeatureId,
      includeSystemActionTypes: false,
    }),
    actionsClient.getAll({ includeSystemActions: false }),
  ]);

  const enabledTypeIds = new Set(actionTypes.filter(({ enabled }) => enabled).map(({ id }) => id));

  // `getAll` leaves the config off an in-memory connector unless it exposes it, and the Elastic Slack
  // app's own connector does not, so its auth type is read from the in-memory list as well.
  const inMemoryConfigs = new Map(
    actions.inMemoryConnectors.map(({ id, config }) => [id, config] as const)
  );

  const forChannel = (channelTypeIds: readonly string[]): DeliveryChannelConnectors => ({
    enabled: channelTypeIds.some((typeId) => enabledTypeIds.has(typeId)),
    connectorTypeIds: channelTypeIds.filter((typeId) => enabledTypeIds.has(typeId)),
    connectors: connectors
      .filter(
        ({ actionTypeId }) =>
          channelTypeIds.includes(actionTypeId) && enabledTypeIds.has(actionTypeId)
      )
      .map(({ id, name, actionTypeId, isPreconfigured, isDeprecated, config }) => {
        const connectorConfig = config ?? inMemoryConfigs.get(id);
        const allowedChannels = getSlackAllowedChannels(actionTypeId, connectorConfig);
        return {
          id,
          name,
          connectorTypeId: actionTypeId,
          ...(usesElasticSlackApp(actionTypeId, connectorConfig)
            ? { canAttachFiles: false as const }
            : {}),
          ...(allowedChannels ? { allowedChannels } : {}),
          ...(isPreconfigured !== undefined ? { isPreconfigured } : {}),
          ...(isDeprecated !== undefined ? { isDeprecated } : {}),
        };
      }),
  });

  return {
    email: forChannel(CHANNEL_CONNECTOR_TYPE_IDS.email),
    slack: forChannel(CHANNEL_CONNECTOR_TYPE_IDS.slack),
    teams: forChannel(CHANNEL_CONNECTOR_TYPE_IDS.teams),
  };
};

const toConnectorNames = (
  channels: Omit<DeliveryConnectorsResponse, 'available'>
): Map<string, string> =>
  new Map(
    [channels.email, channels.slack, channels.teams].flatMap(({ connectors }) =>
      connectors.map(({ id, name }) => [id, name] as const)
    )
  );

/** The connectors a report delivers through, as they exist in the caller's space. */
interface ResolvedDelivery {
  email?: DeliveryConnectorOption;
  slack?: DeliveryConnectorOption & { connectorTypeId: SlackConnectorTypeId };
  teams?: DeliveryConnectorOption;
}

const toDeliveryConnectorNames = ({ email, slack, teams }: ResolvedDelivery): Map<string, string> =>
  new Map(
    [email, slack, teams].flatMap((connector) =>
      connector ? [[connector.id, connector.name] as const] : []
    )
  );

const isSlackConnectorTypeId = (typeId: string): typeId is SlackConnectorTypeId =>
  SLACK_CONNECTOR_TYPE_IDS.some((slackTypeId) => slackTypeId === typeId);

const getChannelName = (channel: ReportDeliveryChannel): string => {
  switch (channel) {
    case 'email':
      return i18n.translate('xpack.digitalExperience.api.emailChannelName', {
        defaultMessage: 'Email',
      });
    case 'slack':
      return i18n.translate('xpack.digitalExperience.api.slackChannelName', {
        defaultMessage: 'Slack',
      });
    case 'teams':
      return i18n.translate('xpack.digitalExperience.api.teamsChannelName', {
        defaultMessage: 'Microsoft Teams',
      });
  }
};

const deliveryChannelDisabledError = (channelName: string) =>
  badRequest(
    i18n.translate('xpack.digitalExperience.api.scheduledReportChannelDisabled', {
      defaultMessage: '{channelName} connectors are disabled.',
      values: { channelName },
    })
  );

const deliveryConnectorNotFoundError = (channelName: string) =>
  badRequest(
    i18n.translate('xpack.digitalExperience.api.scheduledReportConnectorNotFound', {
      defaultMessage: 'The selected {channelName} connector was not found in this space.',
      values: { channelName },
    })
  );

const findDeliveryConnector = (
  { enabled, connectors }: DeliveryChannelConnectors,
  connectorId: string,
  channelName: string
): DeliveryConnectorOption => {
  if (!enabled) {
    throw deliveryChannelDisabledError(channelName);
  }
  const matched = connectors.find((connector) => connector.id === connectorId);
  if (!matched) {
    throw deliveryConnectorNotFoundError(channelName);
  }
  return matched;
};

// A Slack (v2) channel is named by its ID: uploading the PDF cannot resolve a name. The Slack API
// connector takes an ID or a `#name`, which it sends in different fields, and only posts to the
// channels of its allowed list when it has one. The Elastic Slack app does not upload the PDF and
// posts to a channel connected to it, by its name or its ID.
const assertValidSlackChannel = (
  { connectorTypeId, canAttachFiles, allowedChannels }: DeliveryConnectorOption,
  channel?: string
): void => {
  if (connectorTypeId === SLACK_WEBHOOK_CONNECTOR_TYPE_ID) {
    return;
  }
  const trimmed = channel?.trim();
  if (!trimmed) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportSlackChannelRequired', {
        defaultMessage: 'Enter the Slack channel to post to.',
      })
    );
  }
  if (
    connectorTypeId === SLACK_V2_CONNECTOR_TYPE_ID &&
    canAttachFiles !== false &&
    !isSlackChannelId(trimmed)
  ) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportSlackChannelId', {
        defaultMessage: 'Use the ID of the Slack channel, like C0123456789, instead of its name.',
      })
    );
  }
  if (
    connectorTypeId === SLACK_API_CONNECTOR_TYPE_ID &&
    !isSlackChannelId(trimmed) &&
    !isSlackChannelName(trimmed)
  ) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportSlackChannelIdOrName', {
        defaultMessage:
          'Use the ID of the Slack channel, like C0123456789, or its name starting with #, like #web-performance.',
      })
    );
  }
  if (
    connectorTypeId === SLACK_API_CONNECTOR_TYPE_ID &&
    !isSlackChannelAllowed(trimmed, allowedChannels)
  ) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportSlackChannelNotAllowed', {
        defaultMessage:
          'The Slack connector only posts to the channels in its allowed list. Choose one of them.',
      })
    );
  }
};

/**
 * Checks the delivery of a report: a channel at least, and for each channel one of the connectors
 * of this space and what the channel needs besides, like the recipients of an email.
 */
const resolveDelivery = async ({
  active,
  request,
  input,
}: {
  active: ActiveWorkflowsServices;
  request: KibanaRequest;
  input: ScheduledReportInput;
}): Promise<ResolvedDelivery> => {
  const recipients = normalizeRecipients(input.recipients);
  if (Boolean(input.connectorId) !== recipients.length > 0) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportEmailIncomplete', {
        defaultMessage: 'Choose an email connector and add at least one recipient.',
      })
    );
  }
  if (!input.connectorId && !input.slack && !input.teams) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportNoChannel', {
        defaultMessage: 'Choose at least one way to deliver the report.',
      })
    );
  }

  const channels = await fetchDeliveryConnectors(active.actions, request);
  const delivery: ResolvedDelivery = {};

  if (input.connectorId) {
    assertAllowedRecipients(active.validateEmailAddresses, recipients);
    delivery.email = findDeliveryConnector(
      channels.email,
      input.connectorId,
      getChannelName('email')
    );
  }
  if (input.slack) {
    const connector = findDeliveryConnector(
      channels.slack,
      input.slack.connectorId,
      getChannelName('slack')
    );
    if (!isSlackConnectorTypeId(connector.connectorTypeId)) {
      throw deliveryConnectorNotFoundError(getChannelName('slack'));
    }
    assertValidSlackChannel(connector, input.slack.channel);
    delivery.slack = { ...connector, connectorTypeId: connector.connectorTypeId };
  }
  if (input.teams) {
    delivery.teams = findDeliveryConnector(
      channels.teams,
      input.teams.connectorId,
      getChannelName('teams')
    );
  }

  await assertCanExecuteConnectorTypes(active.actions, request, [
    ...(delivery.email ? [delivery.email.connectorTypeId] : []),
    ...(delivery.slack ? [delivery.slack.connectorTypeId] : []),
    ...(delivery.teams ? [delivery.teams.connectorTypeId] : []),
  ]);
  return delivery;
};

interface OwnedSchedule {
  definitionId: ReportWorkflowDefinitionId;
  reportType: ReportType;
  values: DigitalExperienceScorecardReportTemplateValues;
  documentVersion: ManagedWorkflowInstanceState['documentVersion'];
}

interface MatchingScheduleState {
  workflowId: string;
  reportType: ReportType;
  values: DigitalExperienceScorecardReportTemplateValues;
  documentVersion: ManagedWorkflowInstanceState['documentVersion'];
}

const listMatchingStates = async (
  managedWorkflows: PluginScopedManagedWorkflowsApi,
  spaceId: string,
  serviceName: string
): Promise<MatchingScheduleState[]> => {
  const installedStates = await managedWorkflows.listInstalledWorkflowStates();
  const matchingStates: MatchingScheduleState[] = [];
  for (const state of installedStates) {
    if (state.spaceId !== spaceId || !state.definitionId) {
      continue;
    }
    const reportType = WORKFLOW_ID_TO_REPORT_TYPE.get(state.definitionId);
    if (!reportType) {
      continue;
    }
    const values = parseTemplateValues(state.templateValues);
    if (values?.serviceName === serviceName) {
      matchingStates.push({
        workflowId: state.workflowId,
        reportType,
        values,
        documentVersion: state.documentVersion,
      });
    }
  }
  return matchingStates;
};

const assertOwnedSchedule = async (
  managedWorkflows: PluginScopedManagedWorkflowsApi,
  scheduleId: string,
  spaceId: string,
  serviceName: string
): Promise<OwnedSchedule> => {
  const state = await managedWorkflows.getInstalledWorkflowState(scheduleId, spaceId);
  if (!state || state.spaceId !== spaceId || !state.definitionId) {
    throw notFound();
  }
  const reportType = WORKFLOW_ID_TO_REPORT_TYPE.get(state.definitionId);
  if (!reportType) {
    throw notFound();
  }
  const values = parseTemplateValues(state.templateValues);
  if (!values || values.serviceName !== serviceName) {
    throw notFound();
  }
  return {
    definitionId: REPORT_TYPE_WORKFLOW_IDS[reportType],
    reportType,
    values,
    documentVersion: state.documentVersion,
  };
};

const fetchLatestExecution = async (
  workflowsManagement: WorkflowsManagementApi,
  workflowId: string,
  spaceId: string,
  request: KibanaRequest,
  logger: Logger
): Promise<ScheduledReportLastRun | undefined> => {
  try {
    const executions = await workflowsManagement.getWorkflowExecutions(
      {
        workflowId,
        page: 1,
        size: 1,
        sortField: 'createdAt',
        sortOrder: 'desc',
        request,
      },
      spaceId
    );
    const latest = executions.results[0];
    if (!latest) {
      return undefined;
    }
    return {
      status: latest.status,
      startedAt: latest.startedAt,
    };
  } catch (error) {
    logger.debug(
      `Could not load executions for scheduled report ${workflowId}: ${describeError(error)}`
    );
    return undefined;
  }
};

const fetchLatestExecutions = async (
  workflowsManagement: WorkflowsManagementApi,
  workflowIds: readonly string[],
  spaceId: string,
  request: KibanaRequest,
  logger: Logger
): Promise<Map<string, ScheduledReportLastRun | undefined>> => {
  const results = new Map<string, ScheduledReportLastRun | undefined>();
  for (let i = 0; i < workflowIds.length; i += EXECUTION_FETCH_CONCURRENCY) {
    const batch = workflowIds.slice(i, i + EXECUTION_FETCH_CONCURRENCY);
    const entries = await Promise.all(
      batch.map(
        async (workflowId) =>
          [
            workflowId,
            await fetchLatestExecution(workflowsManagement, workflowId, spaceId, request, logger),
          ] as const
      )
    );
    for (const [workflowId, lastRun] of entries) {
      results.set(workflowId, lastRun);
    }
  }
  return results;
};

const NO_CONNECTORS: DeliveryChannelConnectors = {
  enabled: false,
  connectorTypeIds: [],
  connectors: [],
};

/** Lists the connectors a report can be delivered through in the caller's space when Workflows is available. */
export const listDeliveryConnectors = async ({
  services,
  request,
}: {
  services: ScheduledReportsWorkflowsServices;
  request: KibanaRequest;
}): Promise<DeliveryConnectorsResponse> => {
  const active = await resolveActiveServices(services, request);
  if (!active) {
    return { available: false, email: NO_CONNECTORS, slack: NO_CONNECTORS, teams: NO_CONNECTORS };
  }
  return { available: true, ...(await fetchDeliveryConnectors(active.actions, request)) };
};

/** Lists the scheduled scorecard reports of one application in the caller's space. */
export const listScheduledReports = async ({
  services,
  request,
  serviceName,
  logger,
}: {
  services: ScheduledReportsWorkflowsServices;
  request: KibanaRequest;
  serviceName: string;
  logger: Logger;
}): Promise<ScheduledReportsListResponse> => {
  const active = await resolveActiveServices(services, request);
  if (!active) {
    return { available: false, reports: [] };
  }
  const spaceId = getSpaceId(request);
  const matchingStates = await listMatchingStates(active.managedWorkflows, spaceId, serviceName);

  if (matchingStates.length === 0) {
    return { available: true, reports: [] };
  }

  const workflowIds = matchingStates.map(({ workflowId }) => workflowId);
  const [workflows, connectorNames] = await Promise.all([
    withMappedWorkflowError(() =>
      active.workflowsManagement.getWorkflowsByIds(workflowIds, spaceId, request)
    ),
    fetchDeliveryConnectors(active.actions, request)
      .then(toConnectorNames)
      .catch((error) => {
        logger.debug(`Could not resolve connector names: ${describeError(error)}`);
        return new Map<string, string>();
      }),
  ]);

  const workflowsById = new Map(workflows.map((workflow) => [workflow.id, workflow]));
  const visibleEntries = matchingStates.flatMap((entry) => {
    const workflow = workflowsById.get(entry.workflowId);
    return workflow ? [{ ...entry, workflow }] : [];
  });
  const lastRuns = await fetchLatestExecutions(
    active.workflowsManagement,
    visibleEntries.map(({ workflowId }) => workflowId),
    spaceId,
    request,
    logger
  );

  const reports = visibleEntries
    .map(({ workflowId, reportType, values, documentVersion, workflow }) => ({
      lastUpdatedAt: workflow.lastUpdatedAt ?? '',
      report: toScheduledReport({
        id: workflowId,
        reportType,
        values,
        enabled: workflow.enabled,
        version: documentVersion,
        connectorNames,
        lastRun: lastRuns.get(workflowId),
      }),
    }))
    .sort(
      (a, b) =>
        b.lastUpdatedAt.localeCompare(a.lastUpdatedAt) || a.report.name.localeCompare(b.report.name)
    )
    .map(({ report }) => report);

  return { available: true, reports };
};

/** Creates a managed workflow for a scheduled scorecard report and syncs its schedule. */
export const createScheduledReport = async ({
  services,
  request,
  serviceName,
  input,
  logger,
}: {
  services: ScheduledReportsWorkflowsServices;
  request: KibanaRequest;
  serviceName: string;
  input: ScheduledReportInput;
  logger: Logger;
}): Promise<ScheduledReport> => {
  const active = await requireActiveServices(services, request);
  const spaceId = getSpaceId(request);

  const definitionId = REPORT_TYPE_WORKFLOW_IDS[input.reportType];
  const delivery = await resolveDelivery({ active, request, input });
  const values = toTemplateValues(serviceName, input, delivery);

  const existingStates = await listMatchingStates(active.managedWorkflows, spaceId, serviceName);
  if (existingStates.length >= MAX_SCHEDULED_REPORTS_PER_APPLICATION) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportLimitReached', {
        defaultMessage:
          'An application can have at most {maxReports} scheduled reports in a space.',
        values: { maxReports: MAX_SCHEDULED_REPORTS_PER_APPLICATION },
      })
    );
  }

  const workflowId = `${definitionId}-${randomUUID()}`;

  // Use the request-scoped client for writes so Workflows audit logs attribute the action to the caller.
  await withMappedWorkflowError(() =>
    active.workflowsClient.managedWorkflows.install(MANAGED_WORKFLOW_OWNER, definitionId, {
      spaceId,
      workflowId,
      values,
    })
  );

  // `install` is best-effort during ES readiness gating; confirm the doc exists before scheduling.
  const installed = await active.managedWorkflows.getInstalledWorkflowState(workflowId, spaceId);
  if (!installed) {
    throw persistFailedError();
  }

  // `install` writes the document only; `updateWorkflow` applies enablement and schedules the trigger.
  try {
    const updated = await active.workflowsManagement.updateWorkflow(
      workflowId,
      { enabled: input.enabled },
      spaceId,
      request
    );
    if (updated.valid === false) {
      throw invalidWorkflowError();
    }
  } catch (error) {
    // Clean up the newly installed workflow so a failed create does not leave an orphan behind.
    await active.workflowsClient.managedWorkflows
      .uninstall(MANAGED_WORKFLOW_OWNER, definitionId, { spaceId, workflowId })
      .catch((cleanupError) => {
        logger.debug(
          `Could not clean up scheduled report ${workflowId} after failed create: ${describeError(cleanupError)}`
        );
      });
    throw mapWorkflowError(error);
  }

  // Best-effort version read so a transient read failure never turns a committed create into an error.
  const latest = await active.managedWorkflows
    .getInstalledWorkflowState(workflowId, spaceId)
    .catch((error) => {
      logger.debug(
        `Could not read committed version for scheduled report ${workflowId}: ${describeError(error)}`
      );
      return undefined;
    });

  return toScheduledReport({
    id: workflowId,
    reportType: input.reportType,
    values,
    enabled: input.enabled,
    version: latest?.documentVersion ?? installed.documentVersion,
    connectorNames: toDeliveryConnectorNames(delivery),
  });
};

const conflictError = () =>
  conflict(
    i18n.translate('xpack.digitalExperience.api.scheduledReportConflict', {
      defaultMessage: 'The scheduled report was modified concurrently. Refresh and try again.',
    })
  );

/** Updates an existing scheduled report and resyncs its Task Manager trigger. */
export const updateScheduledReport = async ({
  services,
  request,
  serviceName,
  scheduleId,
  input,
  logger,
}: {
  services: ScheduledReportsWorkflowsServices;
  request: KibanaRequest;
  serviceName: string;
  scheduleId: string;
  input: ScheduledReportUpdateInput;
  logger: Logger;
}): Promise<ScheduledReport> => {
  const active = await requireActiveServices(services, request);
  const spaceId = getSpaceId(request);
  const owned = await assertOwnedSchedule(
    active.managedWorkflows,
    scheduleId,
    spaceId,
    serviceName
  );
  if (input.expectedVersion !== undefined && owned.documentVersion !== input.expectedVersion) {
    throw conflictError();
  }
  if (input.reportType !== owned.reportType) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportTypeImmutable', {
        defaultMessage: 'Cannot change the report type of an existing scheduled report.',
      })
    );
  }

  const delivery = await resolveDelivery({ active, request, input });
  const values = toTemplateValues(serviceName, input, delivery);
  const expectedDocumentVersion = input.expectedVersion ?? owned.documentVersion;

  await withMappedWorkflowError(() =>
    active.workflowsClient.managedWorkflows.install(MANAGED_WORKFLOW_OWNER, owned.definitionId, {
      spaceId,
      workflowId: scheduleId,
      values,
      expectedDocumentVersion,
    })
  );

  // `install` silently skips on version mismatch, deletion, or ES readiness gating; verify the stored state.
  const installed = await active.managedWorkflows.getInstalledWorkflowState(scheduleId, spaceId);
  if (!installed) {
    throw notFound();
  }
  const persistedValues = parseTemplateValues(installed.templateValues);
  if (!persistedValues || !isEqual(persistedValues, values)) {
    if (installed.documentVersion !== expectedDocumentVersion) {
      throw conflictError();
    }
    throw persistFailedError();
  }

  try {
    const updated = await active.workflowsManagement.updateWorkflow(
      scheduleId,
      { enabled: input.enabled },
      spaceId,
      request
    );
    if (updated.valid === false) {
      throw invalidWorkflowError();
    }
  } catch (error) {
    if (!isEqual(owned.values, values)) {
      await active.workflowsClient.managedWorkflows
        .install(MANAGED_WORKFLOW_OWNER, owned.definitionId, {
          spaceId,
          workflowId: scheduleId,
          values: owned.values,
          expectedDocumentVersion: installed.documentVersion,
        })
        .catch((rollbackError) => {
          logger.debug(
            `Could not restore scheduled report ${scheduleId} after failed update: ${describeError(rollbackError)}`
          );
        });
    }
    throw mapWorkflowError(error);
  }

  // Best-effort version read so a transient read failure never fails an already committed update.
  const latest = await active.managedWorkflows
    .getInstalledWorkflowState(scheduleId, spaceId)
    .catch((error) => {
      logger.debug(
        `Could not read committed version for scheduled report ${scheduleId}: ${describeError(error)}`
      );
      return undefined;
    });

  return toScheduledReport({
    id: scheduleId,
    reportType: owned.reportType,
    values,
    enabled: input.enabled,
    version: latest?.documentVersion ?? installed.documentVersion,
    connectorNames: toDeliveryConnectorNames(delivery),
  });
};

/** Enables or disables a scheduled scorecard report. */
export const setScheduledReportEnabled = async ({
  services,
  request,
  serviceName,
  scheduleId,
  enabled,
}: {
  services: ScheduledReportsWorkflowsServices;
  request: KibanaRequest;
  serviceName: string;
  scheduleId: string;
  enabled: boolean;
}): Promise<SetScheduledReportEnabledResponse> => {
  const active = await requireActiveServices(services, request);
  const spaceId = getSpaceId(request);
  const owned = await assertOwnedSchedule(
    active.managedWorkflows,
    scheduleId,
    spaceId,
    serviceName
  );
  if (enabled) {
    await assertCanExecuteConnectorTypes(
      active.actions,
      request,
      getDeliveryConnectorTypeIds(owned.values)
    );
  }
  await withMappedWorkflowError(() =>
    active.workflowsManagement.updateWorkflow(scheduleId, { enabled }, spaceId, request)
  );
  // Best-effort version read so a transient read failure never fails an already committed toggle.
  const latest = await active.managedWorkflows
    .getInstalledWorkflowState(scheduleId, spaceId)
    .catch(() => undefined);
  // Only return the version pair when the toggle is provably the sole write on top of `owned`;
  // otherwise omit both so the client refreshes rather than fast-forwarding past a concurrent edit.
  const previousVersion = owned.documentVersion ?? undefined;
  const nextVersion = latest?.documentVersion ?? undefined;
  return {
    id: scheduleId,
    enabled,
    ...(previousVersion !== undefined && nextVersion === previousVersion + 1
      ? { previousVersion, version: nextVersion }
      : {}),
  };
};

/** Runs a scheduled scorecard report immediately under the caller's request. */
export const runScheduledReport = async ({
  services,
  request,
  serviceName,
  scheduleId,
}: {
  services: ScheduledReportsWorkflowsServices;
  request: KibanaRequest;
  serviceName: string;
  scheduleId: string;
}): Promise<RunScheduledReportResponse> => {
  const active = await requireActiveServices(services, request);
  const spaceId = getSpaceId(request);
  const owned = await assertOwnedSchedule(
    active.managedWorkflows,
    scheduleId,
    spaceId,
    serviceName
  );
  await assertCanExecuteConnectorTypes(
    active.actions,
    request,
    getDeliveryConnectorTypeIds(owned.values)
  );

  const workflow = await withMappedWorkflowError(() =>
    active.workflowsManagement.getWorkflow(scheduleId, spaceId, request)
  );
  if (!workflow) {
    throw notFound();
  }
  if (!workflow.enabled) {
    throw disabledRunError();
  }

  const executionId = await withMappedWorkflowError(() =>
    active.workflowsClient.managedWorkflows.execute(MANAGED_WORKFLOW_OWNER, owned.definitionId, {
      spaceId,
      workflowId: scheduleId,
      triggeredBy: 'manual',
    })
  );
  return { executionId };
};

/** Deletes a scheduled report and unschedules its Task Manager task. */
export const deleteScheduledReport = async ({
  services,
  request,
  serviceName,
  scheduleId,
}: {
  services: ScheduledReportsWorkflowsServices;
  request: KibanaRequest;
  serviceName: string;
  scheduleId: string;
}): Promise<DeleteScheduledReportResponse> => {
  const active = await requireActiveServices(services, request);
  const spaceId = getSpaceId(request);
  const owned = await assertOwnedSchedule(
    active.managedWorkflows,
    scheduleId,
    spaceId,
    serviceName
  );

  await withMappedWorkflowError(() =>
    active.workflowsClient.managedWorkflows.uninstall(MANAGED_WORKFLOW_OWNER, owned.definitionId, {
      spaceId,
      workflowId: scheduleId,
    })
  );
  return { deleted: true };
};
