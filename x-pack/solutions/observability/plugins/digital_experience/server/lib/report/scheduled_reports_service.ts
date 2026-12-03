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
  EmailConnectorOption,
  EmailConnectorsResponse,
  ReportType,
  RunScheduledReportResponse,
  ScheduledReport,
  ScheduledReportInput,
  ScheduledReportLastRun,
  ScheduledReportSchedule,
  ScheduledReportUpdateInput,
  ScheduledReportsListResponse,
  SetScheduledReportEnabledResponse,
} from '../../../common/types/scheduled_reports';
import {
  DEFAULT_REPORT_LOOKBACK_DAYS,
  MAX_SCHEDULED_REPORTS_PER_APPLICATION,
} from '../../../common/types/scheduled_reports';
import { encodeOverviewFilters, readOverviewFilters } from '../../../common/overview_filters_param';
import { describeError } from '../helpers/errors';

export const MANAGED_WORKFLOW_OWNER = 'digitalExperience';

const EMAIL_CONNECTOR_TYPE_ID = '.email';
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
      connectorId: z.string(),
      recipients: z.array(z.string()),
    } satisfies Record<keyof DigitalExperienceScorecardReportTemplateValues, z.ZodType>;

    return z
      .object(shape)
      .transform(({ environment, filters, kuery, weekday, monthday, ...rest }) => ({
        ...rest,
        ...(environment !== undefined ? { environment } : {}),
        ...(filters !== undefined ? { filters } : {}),
        ...(kuery !== undefined ? { kuery } : {}),
        ...(weekday !== undefined ? { weekday } : {}),
        ...(monthday !== undefined ? { monthday } : {}),
      }));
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
  input: ScheduledReportInput
): DigitalExperienceScorecardReportTemplateValues => {
  const environment = normalizeEnvironment(input.environment);
  const filters = normalizeFilters(input.filters);
  const kuery = normalizeKuery(input.kuery);
  const recipients = Array.from(new Set(input.recipients.map((entry) => entry.trim())));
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
    connectorId: input.connectorId,
    recipients,
  };
};

const toScheduledReport = ({
  id,
  reportType,
  values,
  enabled,
  version,
  connectorName,
  lastRun,
}: {
  id: string;
  reportType: ReportType;
  values: DigitalExperienceScorecardReportTemplateValues;
  enabled: boolean;
  version?: number | null;
  connectorName?: string;
  lastRun?: ScheduledReportLastRun;
}): ScheduledReport => ({
  id,
  reportType,
  serviceName: values.serviceName,
  name: values.name,
  ...(values.environment ? { environment: values.environment } : {}),
  ...(values.filters ? { filters: values.filters } : {}),
  ...(values.kuery ? { kuery: values.kuery } : {}),
  lookbackDays: values.lookbackDays,
  schedule: toSchedule(values),
  connectorId: values.connectorId,
  ...(version != null ? { version } : {}),
  ...(connectorName ? { connectorName } : {}),
  recipients: values.recipients,
  enabled,
  ...(lastRun ? { lastRun } : {}),
});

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

// Fail upfront if the caller lacks email connector execute privileges instead of later in Task Manager.
const assertCanExecuteEmailConnector = async (
  actions: ActionsPluginStart,
  request: KibanaRequest
): Promise<void> => {
  await actions
    .getActionsAuthorizationWithRequest(request)
    .ensureAuthorized({ operation: 'execute', actionTypeId: EMAIL_CONNECTOR_TYPE_ID });
};

const assertAllowedRecipients = (
  validateEmailAddresses: ((addresses: string[]) => string | undefined) | undefined,
  recipients: string[]
): void => {
  const invalidMessage = validateEmailAddresses?.(recipients);
  if (invalidMessage) {
    throw badRequest(invalidMessage);
  }
};

const fetchEmailConnectors = async (
  actions: ActionsPluginStart,
  request: KibanaRequest
): Promise<{ enabled: boolean; connectors: EmailConnectorOption[] }> => {
  const actionsClient = await actions.getActionsClientWithRequest(request);
  const [actionTypes, connectors] = await Promise.all([
    actionsClient.listTypes({
      featureId: WorkflowsConnectorFeatureId,
      includeSystemActionTypes: false,
    }),
    actionsClient.getAll({ includeSystemActions: false }),
  ]);

  const emailType = actionTypes.find((type) => type.id === EMAIL_CONNECTOR_TYPE_ID);
  if (!emailType?.enabled) {
    return { enabled: false, connectors: [] };
  }

  return {
    enabled: true,
    connectors: connectors
      .filter((connector) => connector.actionTypeId === EMAIL_CONNECTOR_TYPE_ID)
      .map(({ id, name, isPreconfigured, isDeprecated }) => ({
        id,
        name,
        ...(isPreconfigured !== undefined ? { isPreconfigured } : {}),
        ...(isDeprecated !== undefined ? { isDeprecated } : {}),
      })),
  };
};

const assertValidEmailConnector = async (
  actions: ActionsPluginStart,
  request: KibanaRequest,
  connectorId: string
): Promise<EmailConnectorOption> => {
  const { enabled, connectors } = await fetchEmailConnectors(actions, request);
  if (!enabled) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportEmailConnectorDisabled', {
        defaultMessage: 'Email connectors are disabled.',
      })
    );
  }
  const matched = connectors.find((connector) => connector.id === connectorId);
  if (!matched) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportConnectorNotFound', {
        defaultMessage: 'The selected email connector was not found in this space.',
      })
    );
  }
  return matched;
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

/** Lists email connectors in the caller's space when Workflows is available. */
export const listEmailConnectors = async ({
  services,
  request,
}: {
  services: ScheduledReportsWorkflowsServices;
  request: KibanaRequest;
}): Promise<EmailConnectorsResponse> => {
  const active = await resolveActiveServices(services, request);
  if (!active) {
    return { available: false, emailEnabled: false, emailConnectors: [] };
  }
  const { enabled, connectors } = await fetchEmailConnectors(active.actions, request);
  return { available: true, emailEnabled: enabled, emailConnectors: connectors };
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
    fetchEmailConnectors(active.actions, request)
      .then(({ connectors }) => new Map(connectors.map(({ id, name }) => [id, name])))
      .catch((error) => {
        logger.debug(`Could not resolve email connector names: ${describeError(error)}`);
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
        connectorName: connectorNames.get(values.connectorId),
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
  await assertCanExecuteEmailConnector(active.actions, request);

  const definitionId = REPORT_TYPE_WORKFLOW_IDS[input.reportType];
  const values = toTemplateValues(serviceName, input);
  assertAllowedRecipients(active.validateEmailAddresses, values.recipients);
  const connector = await assertValidEmailConnector(active.actions, request, input.connectorId);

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
    connectorName: connector.name,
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
  await assertCanExecuteEmailConnector(active.actions, request);

  const values = toTemplateValues(serviceName, input);
  assertAllowedRecipients(active.validateEmailAddresses, values.recipients);
  const connector = await assertValidEmailConnector(active.actions, request, input.connectorId);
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
    connectorName: connector.name,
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
    await assertCanExecuteEmailConnector(active.actions, request);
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
  await assertCanExecuteEmailConnector(active.actions, request);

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
