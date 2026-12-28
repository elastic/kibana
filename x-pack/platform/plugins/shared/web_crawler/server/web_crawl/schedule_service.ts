/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import {
  WorkflowDisabledError,
  WorkflowInvalidError,
  WorkflowNotFoundError,
} from '@kbn/workflows/common/errors';
import {
  WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
  WEB_CRAWLER_SCHEDULE_UNITS,
  type WebCrawlerScheduledCrawlTemplateValues,
} from '@kbn/workflows/managed';
import type {
  ManagedWorkflowInstanceState,
  PluginScopedManagedWorkflowsApi,
  WorkflowsClient,
} from '@kbn/workflows/server/types';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsManagementApi } from '@kbn/workflows-management-plugin/server';
import { lazySchema, z } from '@kbn/zod/v4';
import {
  PLUGIN_ID,
  WEB_CRAWL_DEFAULT_MAX_DEPTH,
  WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
  WEB_CRAWL_FILE_EXTENSIONS,
} from '../../common/constants';
import { getCrawlIndexName, isValidCrawlIndexName } from '../../common/crawl_index_name';
import type {
  WebCrawlSchedule,
  WebCrawlScheduleListResponse,
  WebCrawlScheduleRequest,
  WebCrawlScheduleRunResponse,
  WebCrawlScheduleSetEnabledResponse,
  WebCrawlScheduleUpdateRequest,
} from '../../common/types';
import { WEB_CRAWL_STEP_ID } from '../../common/web_crawl_step';
import { getIndexPrivileges, readCrawlIndexMappings } from './crawl_index';
import { NO_INFERENCE_ENDPOINT_MESSAGE, WebCrawlError } from './crawl_service';
import { listDocumentExtractionEndpoints } from './document_extraction';
import { normalizeFileExtensions, normalizeUrl } from './links';
import { normalizePathPrefixes } from './path_rules';

export const MANAGED_WORKFLOW_OWNER = PLUGIN_ID;

// Workflow YAML validation parses any scalar containing `{{` or `{%`, including `name` and
// `consts`; unbalanced delimiters would install an invalid workflow that never schedules.
const LIQUID_DELIMITER = /\{\{|\{%/;

export interface ScheduleServiceDeps {
  /** User-scoped, so Elasticsearch enforces index and inference privileges */
  esClient: ElasticsearchClient;
  workflowsExtensions?: WorkflowsExtensionsServerPluginStart;
  workflowsManagement?: WorkflowsManagementApi;
  logger: Logger;
}

interface ActiveScheduleServices {
  workflowsClient: WorkflowsClient;
  workflowsManagement: WorkflowsManagementApi;
  managedWorkflows: PluginScopedManagedWorkflowsApi;
}

interface OwnedSchedule {
  values: WebCrawlerScheduledCrawlTemplateValues;
  documentVersion: ManagedWorkflowInstanceState['documentVersion'];
}

interface MatchingScheduleState {
  workflowId: string;
  values: WebCrawlerScheduledCrawlTemplateValues;
  documentVersion: ManagedWorkflowInstanceState['documentVersion'];
}

const getSpaceId = (request: KibanaRequest): string => request.spaceId ?? 'default';

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const notFoundError = (id: string) => new WebCrawlError(`No schedule found with ID ${id}`, 404);
const disabledRunError = () =>
  new WebCrawlError('Enable the scheduled crawl before running it', 400);
const invalidScheduleError = () =>
  new WebCrawlError('The scheduled crawl configuration is invalid', 400);
const persistFailedError = () =>
  new WebCrawlError('Workflows is temporarily unavailable. Try again shortly', 503);
const conflictError = () =>
  new WebCrawlError('The scheduled crawl was modified concurrently. Refresh and try again', 409);

// `WorkflowForbiddenError` isn't re-exported by `@kbn/workflows-management-plugin/server`, but
// explicitly sets `statusCode = 403` for cross-plugin HTTP wrappers.
const isForbiddenWorkflowError = (error: unknown): boolean =>
  error instanceof Error && 'statusCode' in error && error.statusCode === 403;

const mapWorkflowError = (error: unknown): unknown => {
  if (error instanceof WorkflowNotFoundError) {
    return new WebCrawlError('Schedule not found', 404);
  }
  if (error instanceof WorkflowDisabledError) {
    return disabledRunError();
  }
  if (error instanceof WorkflowInvalidError) {
    return invalidScheduleError();
  }
  if (isForbiddenWorkflowError(error)) {
    return new WebCrawlError('You do not have permission to access this scheduled crawl', 403);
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

// Keyed against `WebCrawlerScheduledCrawlTemplateValues` so adding a template field fails
// type-checking here instead of being silently dropped by `parseTemplateValues`.
const templateValuesSchema = lazySchema((): z.ZodType<WebCrawlerScheduledCrawlTemplateValues> => {
  const shape = {
    url: z.string(),
    indexName: z.string(),
    inferenceId: z.string(),
    maxDepth: z.number(),
    maxDocuments: z.number(),
    includePaths: z.array(z.string()).optional(),
    excludePaths: z.array(z.string()).optional(),
    seedUrls: z.array(z.string()).optional(),
    sitemapUrls: z.array(z.string()).optional(),
    fileExtensions: z.array(z.string()).optional(),
    every: z.number(),
    unit: z.enum(WEB_CRAWLER_SCHEDULE_UNITS),
  } satisfies Record<keyof WebCrawlerScheduledCrawlTemplateValues, z.ZodType>;

  return z.object(shape);
});

const parseTemplateValues = (
  raw: ManagedWorkflowInstanceState['templateValues']
): WebCrawlerScheduledCrawlTemplateValues | undefined => {
  const parsed = templateValuesSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
};

const toWebCrawlSchedule = ({
  id,
  values,
  enabled,
  version,
}: {
  id: string;
  values: WebCrawlerScheduledCrawlTemplateValues;
  enabled: boolean;
  version?: number | null;
}): WebCrawlSchedule => ({
  id,
  name: `Web crawl: ${values.url}`,
  url: values.url,
  indexName: values.indexName,
  inferenceId: values.inferenceId,
  maxDepth: values.maxDepth,
  maxDocuments: values.maxDocuments,
  includePaths: values.includePaths ?? [],
  excludePaths: values.excludePaths ?? [],
  seedUrls: values.seedUrls ?? [],
  sitemapUrls: values.sitemapUrls ?? [],
  fileExtensions: values.fileExtensions ?? [],
  every: values.every,
  unit: values.unit,
  enabled,
  ...(version != null ? { version } : {}),
});

const resolveActiveServices = async (
  { workflowsExtensions, workflowsManagement }: ScheduleServiceDeps,
  request: KibanaRequest
): Promise<ActiveScheduleServices | undefined> => {
  if (!workflowsExtensions || !workflowsManagement) {
    return undefined;
  }
  await workflowsExtensions.isReady();
  if (!workflowsExtensions.hasStepDefinition(WEB_CRAWL_STEP_ID)) {
    return undefined;
  }
  const workflowsClient = await workflowsExtensions.getClient(request);
  if (!workflowsClient.isWorkflowsAvailable) {
    return undefined;
  }
  // Init per call because the managed client captures license availability at init time.
  const managedWorkflows =
    await workflowsExtensions.initManagedWorkflowsClient(MANAGED_WORKFLOW_OWNER);
  return {
    workflowsClient,
    workflowsManagement,
    managedWorkflows,
  };
};

const requireActiveServices = async (
  deps: ScheduleServiceDeps,
  request: KibanaRequest
): Promise<ActiveScheduleServices> => {
  const active = await resolveActiveServices(deps, request);
  if (!active) {
    throw new WebCrawlError('Scheduled crawls require Workflows to be enabled and licensed', 503);
  }
  return active;
};

const hasLiquidDelimiter = (values: readonly string[]): boolean =>
  values.some((value) => LIQUID_DELIMITER.test(value));

const normalizeRequestedUrls = (rawUrls: string[] = []): string[] | null => {
  const urls = rawUrls.map((rawUrl) => normalizeUrl(rawUrl, undefined, { isDiscovered: false }));
  return urls.every((url): url is string => url !== null) ? [...new Set(urls)] : null;
};

const assertTargetIndexAuthorized = async (
  esClient: ElasticsearchClient,
  indexName: string
): Promise<void> => {
  const indexMappings = await readCrawlIndexMappings(esClient, indexName);
  if (indexMappings) {
    const { [indexName]: canWrite } = await getIndexPrivileges(esClient, [indexName], 'write');
    if (!canWrite) {
      throw new WebCrawlError(`Missing the write privilege on ${indexName}`, 403);
    }
    return;
  }
  const { index } = await esClient.security.hasPrivileges({
    index: [{ names: [indexName], privileges: ['create_index'] }],
  });
  if (index[indexName]?.create_index !== true) {
    throw new WebCrawlError(`Missing the create_index privilege on ${indexName}`, 403);
  }
};

const buildTemplateValues = async (
  esClient: ElasticsearchClient,
  input: WebCrawlScheduleRequest
): Promise<WebCrawlerScheduledCrawlTemplateValues> => {
  const url = normalizeUrl(input.url, undefined, { isDiscovered: false });
  if (!url) {
    throw new WebCrawlError('Enter a valid http or https URL', 400);
  }
  const seedUrls = normalizeRequestedUrls(input.seedUrls)?.filter((seedUrl) => seedUrl !== url);
  const sitemapUrls = normalizeRequestedUrls(input.sitemapUrls);
  if (!seedUrls || !sitemapUrls) {
    throw new WebCrawlError('Start URLs and sitemap URLs must be valid http or https URLs', 400);
  }
  if (input.indexName !== undefined && !isValidCrawlIndexName(input.indexName)) {
    throw new WebCrawlError(
      'Enter a valid Elasticsearch index name: lowercase, without spaces or special characters, and not starting with a dot, hyphen, underscore or plus',
      400
    );
  }
  const indexName = input.indexName ?? getCrawlIndexName(url);
  if (!isValidCrawlIndexName(indexName)) {
    throw new WebCrawlError(
      `The index name derived from the URL, ${indexName}, cannot be used. Give the crawl an index name`,
      400
    );
  }
  const includePaths = normalizePathPrefixes(input.includePaths);
  const excludePaths = normalizePathPrefixes(input.excludePaths);
  if (!includePaths || !excludePaths) {
    throw new WebCrawlError('Paths to include or exclude must start with a /', 400);
  }
  const fileExtensions = normalizeFileExtensions(input.fileExtensions);
  if (!fileExtensions) {
    throw new WebCrawlError(
      `File extensions must be among ${WEB_CRAWL_FILE_EXTENSIONS.join(', ')}`,
      400
    );
  }
  if (
    hasLiquidDelimiter([
      url,
      indexName,
      input.inferenceId,
      ...includePaths,
      ...excludePaths,
      ...seedUrls,
      ...sitemapUrls,
    ])
  ) {
    throw new WebCrawlError(
      "Schedule fields must not contain template delimiters ('{{' or '{%')",
      400
    );
  }

  const endpoints = await listDocumentExtractionEndpoints(esClient);
  if (endpoints.length === 0) {
    throw new WebCrawlError(NO_INFERENCE_ENDPOINT_MESSAGE, 400);
  }
  if (!endpoints.some((endpoint) => endpoint.inferenceId === input.inferenceId)) {
    throw new WebCrawlError(
      `${input.inferenceId} is not a document_extraction inference endpoint. Choose one of ${endpoints
        .map((endpoint) => endpoint.inferenceId)
        .join(', ')}`,
      400
    );
  }

  await assertTargetIndexAuthorized(esClient, indexName);

  return {
    url,
    indexName,
    inferenceId: input.inferenceId,
    maxDepth: input.maxDepth ?? WEB_CRAWL_DEFAULT_MAX_DEPTH,
    maxDocuments: input.maxDocuments ?? WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
    includePaths,
    excludePaths,
    seedUrls,
    sitemapUrls,
    fileExtensions,
    every: input.every,
    unit: input.unit,
  };
};

const listSpaceStates = async (
  managedWorkflows: PluginScopedManagedWorkflowsApi,
  spaceId: string
): Promise<MatchingScheduleState[]> => {
  const installedStates = await managedWorkflows.listInstalledWorkflowStates();
  const matching: MatchingScheduleState[] = [];
  for (const state of installedStates) {
    if (
      state.spaceId !== spaceId ||
      state.definitionId !== WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID
    ) {
      continue;
    }
    const values = parseTemplateValues(state.templateValues);
    if (values) {
      matching.push({
        workflowId: state.workflowId,
        values,
        documentVersion: state.documentVersion,
      });
    }
  }
  return matching;
};

const assertOwnedSchedule = async (
  esClient: ElasticsearchClient,
  managedWorkflows: PluginScopedManagedWorkflowsApi,
  scheduleId: string,
  spaceId: string
): Promise<OwnedSchedule> => {
  const state = await managedWorkflows.getInstalledWorkflowState(scheduleId, spaceId);
  if (
    !state ||
    state.spaceId !== spaceId ||
    state.definitionId !== WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID
  ) {
    throw notFoundError(scheduleId);
  }
  const values = parseTemplateValues(state.templateValues);
  if (!values) {
    throw notFoundError(scheduleId);
  }
  const { [values.indexName]: canRead } = await getIndexPrivileges(
    esClient,
    [values.indexName],
    'read'
  );
  if (!canRead) {
    throw notFoundError(scheduleId);
  }
  const { [values.indexName]: canWrite } = await getIndexPrivileges(
    esClient,
    [values.indexName],
    'write'
  );
  if (!canWrite) {
    throw new WebCrawlError(`Missing the write privilege on ${values.indexName}`, 403);
  }
  return { values, documentVersion: state.documentVersion };
};

/** Lists the scheduled crawls in the caller's space for indices the caller can read. */
export const listSchedules = async (
  deps: ScheduleServiceDeps,
  request: KibanaRequest
): Promise<WebCrawlScheduleListResponse> => {
  const active = await resolveActiveServices(deps, request);
  if (!active) {
    return { available: false, schedules: [] };
  }
  const spaceId = getSpaceId(request);
  const matchingStates = await listSpaceStates(active.managedWorkflows, spaceId);
  if (matchingStates.length === 0) {
    return { available: true, schedules: [] };
  }

  const indexNames = [...new Set(matchingStates.map(({ values }) => values.indexName))];
  const canRead = await getIndexPrivileges(deps.esClient, indexNames, 'read');
  const readableStates = matchingStates.filter(({ values }) => canRead[values.indexName]);
  if (readableStates.length === 0) {
    return { available: true, schedules: [] };
  }

  const workflows = await withMappedWorkflowError(() =>
    active.workflowsManagement.getWorkflowsByIds(
      readableStates.map(({ workflowId }) => workflowId),
      spaceId,
      request
    )
  );
  const workflowsById = new Map(workflows.map((workflow) => [workflow.id, workflow]));
  const schedules = readableStates
    .flatMap(({ workflowId, values, documentVersion }) => {
      const workflow = workflowsById.get(workflowId);
      if (!workflow) {
        return [];
      }
      return [
        {
          lastUpdatedAt: workflow.lastUpdatedAt ?? '',
          schedule: toWebCrawlSchedule({
            id: workflowId,
            values,
            enabled: workflow.enabled,
            version: documentVersion,
          }),
        },
      ];
    })
    .sort(
      (a, b) =>
        b.lastUpdatedAt.localeCompare(a.lastUpdatedAt) ||
        a.schedule.url.localeCompare(b.schedule.url)
    )
    .map(({ schedule }) => schedule);

  return { available: true, schedules };
};

/** Creates a managed workflow for a scheduled crawl and syncs its Task Manager schedule. */
export const createSchedule = async (
  deps: ScheduleServiceDeps,
  request: KibanaRequest,
  input: WebCrawlScheduleRequest
): Promise<WebCrawlSchedule> => {
  const active = await requireActiveServices(deps, request);
  const spaceId = getSpaceId(request);
  const values = await buildTemplateValues(deps.esClient, input);
  const enabled = input.enabled ?? true;
  const workflowId = `${WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID}-${uuidv4()}`;

  // Use the request-scoped client for writes so Workflows audit logs attribute the action to the caller.
  await withMappedWorkflowError(() =>
    active.workflowsClient.managedWorkflows.install(
      MANAGED_WORKFLOW_OWNER,
      WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
      { spaceId, workflowId, values }
    )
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
      { enabled },
      spaceId,
      request
    );
    if (updated.valid === false) {
      throw invalidScheduleError();
    }
  } catch (error) {
    await active.workflowsClient.managedWorkflows
      .uninstall(MANAGED_WORKFLOW_OWNER, WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID, {
        spaceId,
        workflowId,
      })
      .catch((cleanupError) => {
        deps.logger.debug(
          `Could not clean up scheduled crawl ${workflowId} after failed create: ${describeError(cleanupError)}`
        );
      });
    throw mapWorkflowError(error);
  }

  const latest = await active.managedWorkflows
    .getInstalledWorkflowState(workflowId, spaceId)
    .catch((error) => {
      deps.logger.debug(
        `Could not read committed version for scheduled crawl ${workflowId}: ${describeError(error)}`
      );
      return undefined;
    });

  return toWebCrawlSchedule({
    id: workflowId,
    values,
    enabled,
    version: latest?.documentVersion ?? installed.documentVersion,
  });
};

/** Updates an existing scheduled crawl and resyncs its Task Manager trigger. */
export const updateSchedule = async (
  deps: ScheduleServiceDeps,
  request: KibanaRequest,
  scheduleId: string,
  input: WebCrawlScheduleUpdateRequest
): Promise<WebCrawlSchedule> => {
  const active = await requireActiveServices(deps, request);
  const spaceId = getSpaceId(request);
  const owned = await assertOwnedSchedule(
    deps.esClient,
    active.managedWorkflows,
    scheduleId,
    spaceId
  );
  if (input.expectedVersion !== undefined && owned.documentVersion !== input.expectedVersion) {
    throw conflictError();
  }

  const previous = await withMappedWorkflowError(() =>
    active.workflowsManagement.getWorkflow(scheduleId, spaceId, request)
  );
  if (!previous) {
    throw notFoundError(scheduleId);
  }

  const values = await buildTemplateValues(deps.esClient, input);
  const enabled = input.enabled ?? true;
  const expectedDocumentVersion = input.expectedVersion ?? owned.documentVersion;

  await withMappedWorkflowError(() =>
    active.workflowsClient.managedWorkflows.install(
      MANAGED_WORKFLOW_OWNER,
      WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
      {
        spaceId,
        workflowId: scheduleId,
        values,
        expectedDocumentVersion,
      }
    )
  );

  // `install` silently skips on version mismatch, deletion, or ES readiness gating; verify the stored state.
  const installed = await active.managedWorkflows.getInstalledWorkflowState(scheduleId, spaceId);
  if (!installed) {
    throw notFoundError(scheduleId);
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
      { enabled },
      spaceId,
      request
    );
    if (updated.valid === false) {
      throw invalidScheduleError();
    }
  } catch (error) {
    try {
      if (!isEqual(owned.values, values)) {
        // The failed update may have saved the enablement change, which moves the document version
        const current = await active.managedWorkflows.getInstalledWorkflowState(
          scheduleId,
          spaceId
        );
        if (!current || !isEqual(parseTemplateValues(current.templateValues), values)) {
          throw new Error('the schedule was changed again');
        }
        await active.workflowsClient.managedWorkflows.install(
          MANAGED_WORKFLOW_OWNER,
          WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
          {
            spaceId,
            workflowId: scheduleId,
            values: owned.values,
            expectedDocumentVersion: current.documentVersion,
          }
        );
        const restored = await active.managedWorkflows.getInstalledWorkflowState(
          scheduleId,
          spaceId
        );
        if (!restored || !isEqual(parseTemplateValues(restored.templateValues), owned.values)) {
          throw new Error('the previous configuration was not written');
        }
      }
      // A failed update may have removed the task, and this recreates it for the restored document
      if (!isForbiddenWorkflowError(error)) {
        await active.workflowsManagement.updateWorkflow(
          scheduleId,
          { enabled: previous.enabled },
          spaceId,
          request
        );
      }
    } catch (rollbackError) {
      deps.logger.warn(
        `Could not restore scheduled crawl ${scheduleId} after failed update: ${describeError(rollbackError)}`
      );
    }
    throw mapWorkflowError(error);
  }

  const latest = await active.managedWorkflows
    .getInstalledWorkflowState(scheduleId, spaceId)
    .catch((error) => {
      deps.logger.debug(
        `Could not read committed version for scheduled crawl ${scheduleId}: ${describeError(error)}`
      );
      return undefined;
    });

  return toWebCrawlSchedule({
    id: scheduleId,
    values,
    enabled,
    version: latest?.documentVersion ?? installed.documentVersion,
  });
};

/** Enables or disables a scheduled crawl. */
export const setScheduleEnabled = async (
  deps: ScheduleServiceDeps,
  request: KibanaRequest,
  scheduleId: string,
  enabled: boolean
): Promise<WebCrawlScheduleSetEnabledResponse> => {
  const active = await requireActiveServices(deps, request);
  const spaceId = getSpaceId(request);
  const owned = await assertOwnedSchedule(
    deps.esClient,
    active.managedWorkflows,
    scheduleId,
    spaceId
  );

  await withMappedWorkflowError(() =>
    active.workflowsManagement.updateWorkflow(scheduleId, { enabled }, spaceId, request)
  );

  const latest = await active.managedWorkflows
    .getInstalledWorkflowState(scheduleId, spaceId)
    .catch(() => undefined);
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

/** Runs a scheduled crawl immediately under the caller's request. */
export const runSchedule = async (
  deps: ScheduleServiceDeps,
  request: KibanaRequest,
  scheduleId: string
): Promise<WebCrawlScheduleRunResponse> => {
  const active = await requireActiveServices(deps, request);
  const spaceId = getSpaceId(request);
  await assertOwnedSchedule(deps.esClient, active.managedWorkflows, scheduleId, spaceId);

  const workflow = await withMappedWorkflowError(() =>
    active.workflowsManagement.getWorkflow(scheduleId, spaceId, request)
  );
  if (!workflow) {
    throw notFoundError(scheduleId);
  }
  if (!workflow.enabled) {
    throw disabledRunError();
  }

  const executionId = await withMappedWorkflowError(() =>
    active.workflowsClient.managedWorkflows.execute(
      MANAGED_WORKFLOW_OWNER,
      WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
      {
        spaceId,
        workflowId: scheduleId,
        triggeredBy: 'manual',
      }
    )
  );
  return { executionId };
};

/** Deletes a scheduled crawl and unschedules its Task Manager task. */
export const deleteSchedule = async (
  deps: ScheduleServiceDeps,
  request: KibanaRequest,
  scheduleId: string
): Promise<void> => {
  const active = await requireActiveServices(deps, request);
  const spaceId = getSpaceId(request);
  await assertOwnedSchedule(deps.esClient, active.managedWorkflows, scheduleId, spaceId);

  await withMappedWorkflowError(() =>
    active.workflowsClient.managedWorkflows.uninstall(
      MANAGED_WORKFLOW_OWNER,
      WEB_CRAWLER_SCHEDULED_CRAWL_WORKFLOW_ID,
      { spaceId, workflowId: scheduleId }
    )
  );
};
