/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { badRequest, conflict, forbidden, notFound, serverUnavailable } from '@hapi/boom';
import { WorkflowsConnectorFeatureId } from '@kbn/actions-plugin/common';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { AuthorizationServiceSetup } from '@kbn/security-plugin-types-server';
import {
  WorkflowDisabledError,
  WorkflowInvalidError,
  WorkflowNotFoundError,
} from '@kbn/workflows/common/errors';
import {
  DIGITAL_EXPERIENCE_REPORT_FREQUENCIES,
  DIGITAL_EXPERIENCE_REPORT_WEEKDAYS,
  DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
  type DigitalExperienceReportFrequency,
  type DigitalExperienceReportWeekday,
  type DigitalExperienceScorecardReportTemplateValues,
} from '@kbn/workflows/managed';
import type {
  ManagedWorkflowInstanceState,
  PluginScopedManagedWorkflowsApi,
} from '@kbn/workflows/server/types';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsManagementApi } from '@kbn/workflows-management-plugin/server';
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
  ScheduledReportsListResponse,
  SetScheduledReportEnabledResponse,
} from '../../../common/types/scheduled_reports';
import { DEFAULT_REPORT_LOOKBACK_DAYS } from '../../../common/types/scheduled_reports';
import { describeError } from '../helpers/errors';

const EMAIL_CONNECTOR_TYPE_ID = '.email';
const ACTION_SAVED_OBJECT_TYPE = 'action';
const ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE = 'action_task_params';
const EXECUTION_FETCH_CONCURRENCY = 5;
const VALID_FREQUENCIES = new Set<string>(DIGITAL_EXPERIENCE_REPORT_FREQUENCIES);
const VALID_WEEKDAYS = new Set<string>(DIGITAL_EXPERIENCE_REPORT_WEEKDAYS);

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
  authz: AuthorizationServiceSetup | undefined;
  getManagedWorkflowsClient: () => Promise<PluginScopedManagedWorkflowsApi | undefined>;
}

interface ActiveWorkflowsServices {
  workflowsExtensions: WorkflowsExtensionsServerPluginStart;
  workflowsManagement: WorkflowsManagementApi;
  actions: ActionsPluginStart;
  authz: AuthorizationServiceSetup | undefined;
  managedWorkflows: PluginScopedManagedWorkflowsApi;
}

const getSpaceId = (request: KibanaRequest): string => request.spaceId ?? 'default';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const normalizeEnvironment = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== ENVIRONMENT_ALL_VALUE ? trimmed : undefined;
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
  return error;
};

const parseTemplateValues = (
  raw: ManagedWorkflowInstanceState['templateValues']
): DigitalExperienceScorecardReportTemplateValues | undefined => {
  if (!isRecord(raw)) {
    return undefined;
  }
  const {
    name,
    serviceName,
    environment,
    lookbackDays,
    frequency,
    weekday,
    monthday,
    hour,
    minute,
    timeZone,
    connectorId,
    recipients,
  } = raw;

  if (
    typeof name !== 'string' ||
    typeof serviceName !== 'string' ||
    typeof frequency !== 'string' ||
    !VALID_FREQUENCIES.has(frequency) ||
    typeof hour !== 'number' ||
    typeof minute !== 'number' ||
    typeof timeZone !== 'string' ||
    typeof connectorId !== 'string' ||
    !Array.isArray(recipients)
  ) {
    return undefined;
  }

  const normalizedEnvironment = normalizeEnvironment(environment);
  return {
    name,
    serviceName,
    ...(normalizedEnvironment ? { environment: normalizedEnvironment } : {}),
    lookbackDays: typeof lookbackDays === 'number' ? lookbackDays : DEFAULT_REPORT_LOOKBACK_DAYS,
    frequency: frequency as DigitalExperienceReportFrequency,
    ...(typeof weekday === 'string' && VALID_WEEKDAYS.has(weekday)
      ? { weekday: weekday as DigitalExperienceReportWeekday }
      : {}),
    ...(typeof monthday === 'number' ? { monthday } : {}),
    hour,
    minute,
    timeZone,
    connectorId,
    recipients: recipients.filter((entry): entry is string => typeof entry === 'string'),
  };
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
  const recipients = Array.from(new Set(input.recipients.map((entry) => entry.trim())));
  const { schedule } = input;
  return {
    name: input.name.trim(),
    serviceName,
    ...(environment ? { environment } : {}),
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
  connectorName,
  lastRun,
}: {
  id: string;
  reportType: ReportType;
  values: DigitalExperienceScorecardReportTemplateValues;
  enabled: boolean;
  connectorName?: string;
  lastRun?: ScheduledReportLastRun;
}): ScheduledReport => ({
  id,
  reportType,
  serviceName: values.serviceName,
  name: values.name,
  ...(values.environment ? { environment: values.environment } : {}),
  lookbackDays: values.lookbackDays,
  schedule: toSchedule(values),
  connectorId: values.connectorId,
  ...(connectorName ? { connectorName } : {}),
  recipients: values.recipients,
  enabled,
  ...(lastRun ? { lastRun } : {}),
});

const areTemplateValuesEqual = (
  a: DigitalExperienceScorecardReportTemplateValues,
  b: DigitalExperienceScorecardReportTemplateValues
): boolean =>
  a.name === b.name &&
  a.serviceName === b.serviceName &&
  a.environment === b.environment &&
  a.lookbackDays === b.lookbackDays &&
  a.frequency === b.frequency &&
  a.weekday === b.weekday &&
  a.monthday === b.monthday &&
  a.hour === b.hour &&
  a.minute === b.minute &&
  a.timeZone === b.timeZone &&
  a.connectorId === b.connectorId &&
  a.recipients.length === b.recipients.length &&
  a.recipients.every((recipient, index) => recipient === b.recipients[index]);

const resolveActiveServices = async (
  services: ScheduledReportsWorkflowsServices,
  request: KibanaRequest
): Promise<ActiveWorkflowsServices | undefined> => {
  const {
    workflowsExtensions,
    workflowsManagement,
    actions,
    licensing,
    authz,
    getManagedWorkflowsClient,
  } = services;
  if (!workflowsExtensions || !workflowsManagement || !actions || !licensing) {
    return undefined;
  }
  const license = await licensing.getLicense();
  if (!license.isActive) {
    return undefined;
  }
  const client = await workflowsExtensions.getClient(request);
  if (!client.isWorkflowsAvailable) {
    return undefined;
  }
  const managedWorkflows = await getManagedWorkflowsClient();
  if (!managedWorkflows) {
    return undefined;
  }
  return { workflowsExtensions, workflowsManagement, actions, authz, managedWorkflows };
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

// Matches `ActionsAuthorization` execute check so missing Actions privileges fail upfront instead
// of later inside a scheduled Task Manager run.
const assertCanExecuteAction = async (
  authz: AuthorizationServiceSetup | undefined,
  spaceId: string,
  request: KibanaRequest
): Promise<void> => {
  if (!authz || !authz.mode.useRbacForRequest(request)) {
    return;
  }
  const { hasAllRequested } = await authz.checkPrivilegesWithRequest(request).atSpace(spaceId, {
    kibana: [
      authz.actions.savedObject.get(ACTION_SAVED_OBJECT_TYPE, 'get'),
      authz.actions.savedObject.get(ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE, 'create'),
    ],
  });
  if (!hasAllRequested) {
    throw forbidden(
      i18n.translate('xpack.digitalExperience.api.scheduledReportConnectorForbidden', {
        defaultMessage: 'You do not have permission to execute email connectors in this space.',
      })
    );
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
    return { available: false, emailConnectors: [] };
  }
  const { connectors } = await fetchEmailConnectors(active.actions, request);
  return { available: true, emailConnectors: connectors };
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
  const installedStates = await active.managedWorkflows.listInstalledWorkflowStates();

  const matchingStates: Array<{
    workflowId: string;
    reportType: ReportType;
    values: DigitalExperienceScorecardReportTemplateValues;
  }> = [];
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
      matchingStates.push({ workflowId: state.workflowId, reportType, values });
    }
  }

  if (matchingStates.length === 0) {
    return { available: true, reports: [] };
  }

  const workflowIds = matchingStates.map(({ workflowId }) => workflowId);
  const [workflows, connectorNames] = await Promise.all([
    active.workflowsManagement.getWorkflowsByIds(workflowIds, spaceId, request),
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
    .map(({ workflowId, reportType, values, workflow }) => ({
      lastUpdatedAt: workflow.lastUpdatedAt ?? '',
      report: toScheduledReport({
        id: workflowId,
        reportType,
        values,
        enabled: workflow.enabled,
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
  await assertCanExecuteAction(active.authz, spaceId, request);
  const connector = await assertValidEmailConnector(active.actions, request, input.connectorId);

  const definitionId = REPORT_TYPE_WORKFLOW_IDS[input.reportType];
  const values = toTemplateValues(serviceName, input);
  const workflowId = `${definitionId}-${randomUUID()}`;

  await active.managedWorkflows.install(definitionId, {
    spaceId,
    workflowId,
    values,
  });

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
    await active.managedWorkflows
      .uninstall(definitionId, { spaceId, workflowId })
      .catch((cleanupError) => {
        logger.debug(
          `Could not clean up scheduled report ${workflowId} after failed create: ${describeError(cleanupError)}`
        );
      });
    throw mapWorkflowError(error);
  }

  return toScheduledReport({
    id: workflowId,
    reportType: input.reportType,
    values,
    enabled: input.enabled,
    connectorName: connector.name,
  });
};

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
  input: ScheduledReportInput;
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
  if (input.reportType !== owned.reportType) {
    throw badRequest(
      i18n.translate('xpack.digitalExperience.api.scheduledReportTypeImmutable', {
        defaultMessage: 'Cannot change the report type of an existing scheduled report.',
      })
    );
  }
  await assertCanExecuteAction(active.authz, spaceId, request);
  const connector = await assertValidEmailConnector(active.actions, request, input.connectorId);

  const values = toTemplateValues(serviceName, input);
  await active.managedWorkflows.install(owned.definitionId, {
    spaceId,
    workflowId: scheduleId,
    values,
    expectedDocumentVersion: owned.documentVersion,
  });

  // `install` silently skips on version mismatch, deletion, or ES readiness gating; verify the stored state.
  const installed = await active.managedWorkflows.getInstalledWorkflowState(scheduleId, spaceId);
  if (!installed) {
    throw notFound();
  }
  const persistedValues = parseTemplateValues(installed.templateValues);
  if (!persistedValues || !areTemplateValuesEqual(persistedValues, values)) {
    if (installed.documentVersion !== owned.documentVersion) {
      throw conflict(
        i18n.translate('xpack.digitalExperience.api.scheduledReportConflict', {
          defaultMessage: 'The scheduled report was modified concurrently. Refresh and try again.',
        })
      );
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
    if (!areTemplateValuesEqual(owned.values, values)) {
      await active.managedWorkflows
        .install(owned.definitionId, {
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

  return toScheduledReport({
    id: scheduleId,
    reportType: owned.reportType,
    values,
    enabled: input.enabled,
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
  await assertOwnedSchedule(active.managedWorkflows, scheduleId, spaceId, serviceName);
  if (enabled) {
    await assertCanExecuteAction(active.authz, spaceId, request);
  }
  try {
    await active.workflowsManagement.updateWorkflow(scheduleId, { enabled }, spaceId, request);
  } catch (error) {
    throw mapWorkflowError(error);
  }
  return { id: scheduleId, enabled };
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
  await assertCanExecuteAction(active.authz, spaceId, request);

  const workflow = await active.workflowsManagement.getWorkflow(scheduleId, spaceId, request);
  if (!workflow) {
    throw notFound();
  }
  if (!workflow.enabled) {
    throw disabledRunError();
  }

  try {
    const executionId = await active.managedWorkflows.execute(request, owned.definitionId, {
      spaceId,
      workflowId: scheduleId,
      triggeredBy: 'manual',
    });
    return { executionId };
  } catch (error) {
    throw mapWorkflowError(error);
  }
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

  try {
    await active.managedWorkflows.uninstall(owned.definitionId, {
      spaceId,
      workflowId: scheduleId,
    });
  } catch (error) {
    throw mapWorkflowError(error);
  }
  return { deleted: true };
};
