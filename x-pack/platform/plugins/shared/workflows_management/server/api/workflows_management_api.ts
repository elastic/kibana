/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
// TODO: remove eslint exceptions once we have a better way to handle this
/* eslint-disable @typescript-eslint/no-explicit-any */

import type { estypes } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';
import pMap from 'p-map';
import { WORKFLOW_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import type {
  AgentBuilderSmlPluginStart,
  SmlIndexAction,
  SmlIndexAttachmentParams,
} from '@kbn/agent-builder-sml-plugin/server';
import type { AlertingApiRequestHandlerContext } from '@kbn/alerting-plugin/server';
import type { CustomRequestHandlerContext, KibanaRequest, Logger } from '@kbn/core/server';
import type { AccessControlInput } from '@kbn/entity-access-control';
import { i18n } from '@kbn/i18n';
import {
  ExecutionStatus,
  getRunAsServiceAccountId,
  getWorkflowJsonSchema,
  isTerminalStatus,
  requiresDelegatedIdentity,
  toWorkflowExecutionEngineModel,
  transformWorkflowYamlJsontoEsWorkflow,
} from '@kbn/workflows';
import type {
  BulkScheduleWorkflowResult,
  CreateWorkflowCommand,
  EsWorkflowStepExecution,
  GetAvailableConnectorsResponse,
  ResumeWorkflowExecutionResponseDto,
  TriggerSchemaOptions,
  UpdatedWorkflowResponseDto,
  UpdateWorkflowCommand,
  ValidateWorkflowResponseDto,
  WorkflowAccessControlRole,
  WorkflowAccessControlUpdateResponseDto,
  WorkflowAccessOperation,
  WorkflowDetailDto,
  WorkflowExecutionDto,
  WorkflowExecutionEngineModel,
  WorkflowExecutionEventDispatchMetadata,
  WorkflowExecutionListDto,
  WorkflowListDto,
  WorkflowYaml,
} from '@kbn/workflows';
import {
  WorkflowExecutionInvalidStatusError,
  WorkflowNotFoundError,
} from '@kbn/workflows/common/errors';
import type { WorkflowFormDefinition } from '@kbn/workflows/common/forms';
import type {
  ChildWorkflowExecutionItem,
  WorkflowPartialDetailDto,
  WorkflowSortField,
} from '@kbn/workflows/types/v1';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import type { LogSearchResult } from '@kbn/workflows-execution-engine/server/repositories/logs_repository';
import type {
  ExecutionLogsParams,
  StepLogsParams,
} from '@kbn/workflows-execution-engine/server/workflow_event_logger/types';
import type { ServerTriggerDefinition } from '@kbn/workflows-extensions/server';
import {
  isRecord,
  parseYamlToJSONWithoutValidation,
  WorkflowValidationError,
} from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import {
  type ExternalResumeFormParams,
  type ExternalResumeFormSubmitParams,
  type ExternalResumeFormSubmitResult,
  type ExternalResumeViaGetParams,
  type ExternalResumeWorkflowExecutionWithInputParams,
  getExternalResumeFormDefinition,
  resumeWorkflowExecutionExternallyViaGet,
  resumeWorkflowExecutionExternallyWithInput,
  submitExternalResumeForm,
} from './external_resume/external_resume_service';
import { withHitlClaim } from './hitl_claim_release';
import type { GetExecutionStepExecutionsResult } from './lib/get_execution_step_executions';
import type { LoadAlertDocumentsRequest, LoadedAlertDocuments } from './lib/load_alert_documents';
import { loadAlertDocuments } from './lib/load_alert_documents';
import type { StepExecutionListResult } from './lib/search_step_executions';
import type { WorkflowDependentsLookup } from './lib/workflow_dependents_impact';
import {
  analyzeWorkflowDependentsImpact,
  analyzeWorkflowRemovalImpact,
  isCallableFromUnmanaged,
  parseDraftDefinition,
} from './lib/workflow_dependents_impact';
import { assertRunAsModeAvailable } from './lib/workflow_prepare';
import { ManagedWorkflowDeleteForbiddenError } from './managed_workflow_delete_error';
import { ManagedWorkflowUpdateForbiddenError } from './managed_workflow_errors';
import { ManagedWorkflowReadForbiddenError } from './managed_workflow_read_error';
import type { TriggerSelectionKind } from './routes/executions/utils/parse_trigger_selections';
import {
  ALL_TRIGGER_SELECTION_KINDS,
  preprocessTriggerInputs,
} from './routes/executions/utils/preprocess_trigger_inputs';
import type { WorkflowManagementAuditLog } from './routes/utils/workflow_audit_logging';
import { WorkflowRequiresDelegatedIdentityError } from './workflow_requires_delegated_identity_error';
import type { WorkflowsManagementClient } from './workflows_management_client';
import { createWorkflowsManagementClient } from './workflows_management_client';
import type {
  SearchExecutionsViewParams,
  SearchWorkflowExecutionsParams,
  WorkflowsService,
} from './workflows_management_service';
import { formatWorkflowDiagnostic } from '../../common/lib/format_workflow_diagnostic';
import type {
  RestoreWorkflowVersionResponseDto,
  WorkflowChangesHistoryResponse,
} from '../../common/lib/workflow_change_history/types';
import type { WorkflowDependentsImpactResponse } from '../../common/lib/workflow_dependents/api';
import type { RemovalImpact } from '../../common/lib/workflow_dependents/types';
import { updateWorkflowYamlFields } from '../../common/lib/yaml/update_workflow_yaml_fields';
import {
  EPHEMERAL_WORKFLOW_ID,
  getWorkflowDeleteOperation,
  INTERNAL_TEST_WORKFLOW_ID,
} from '../services/workflow_access_control';
import type {
  BulkCreateWorkflowsResult,
  CreateWorkflowOptions,
} from '../services/workflow_crud_service';
import type {
  DescendantExecutionStatusCountsParams,
  WorkflowExecutionStatusCounts,
  WorkflowExecutionStatusCountsParams,
  WorkflowExecutionStatusItem,
} from '../services/workflow_execution_query_service';
import { assertDraftRunAsUnchanged, getSavedRunAs } from '../services/workflow_run_as';
import { ensureWorkflowServiceAccountMutationAuthorized } from '../services/workflow_service_account_binding';

export type SmlIndexAttachmentFn = (params: SmlIndexAttachmentParams) => Promise<void>;

const isEnablementOnlyUpdate = (workflow: UpdateWorkflowCommand): boolean => {
  const fields = Object.keys(workflow).filter(
    (key) => key !== 'version' && key !== 'if_last_updated_at'
  );
  return fields.length === 1 && fields[0] === 'enabled';
};

export interface GetWorkflowsParams {
  triggerType?: 'schedule' | 'event' | 'manual';
  size: number;
  page: number;
  createdBy?: string[];
  enabled?: boolean[];
  tags?: string[];
  query?: string;
  managedFilter?: 'all' | 'managed' | 'unmanaged';
  visibilityContext?: string[];
  _full?: boolean;
  sortField?: WorkflowSortField;
  sortOrder?: 'asc' | 'desc';
}

export interface GetWorkflowAggsOptions {
  managedFilter?: GetWorkflowsParams['managedFilter'];
  accessControlFilter?: estypes.QueryDslQueryContainer;
  request?: KibanaRequest;
}

export interface DeleteWorkflowsResponse {
  total: number;
  deleted: number;
  failures: Array<{
    id: string;
    error: string;
  }>;
  /**
   * Workflow ids successfully soft-deleted in Elasticsearch. Used server-side for audit logging;
   * bulk delete route omits this field from the HTTP JSON body so the public API shape is unchanged.
   */
  successfulIds?: string[];
}

export interface GetWorkflowExecutionLogsParams {
  executionId: string;
  stepExecutionId?: string;
  size?: number;
  page?: number;
  sortField?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface WorkflowExecutionLogEntry {
  id: string;
  timestamp: string;
  level?: 'trace' | 'debug' | 'info' | 'warn' | 'error';
  message: string;
  stepId?: string;
  stepName?: string;
  connectorType?: string;
  duration?: number;
  additionalData?: Record<string, any>;
}

export interface WorkflowExecutionLogsDto {
  logs: WorkflowExecutionLogEntry[];
  total: number;
  size: number;
  page: number;
}

export interface GetStepExecutionParams {
  executionId: string;
  id: string;
}

export interface GetExecutionStepExecutionsParams {
  executionId: string;
  page: number;
  size: number;
}

export interface SearchStepExecutionsParams {
  request?: KibanaRequest;
  workflowId: string;
  /** History identity of the current workflow document. When set, step search filters on this instead of `workflowId`. */
  workflowUid?: string;
  stepId?: string | string[];
  /**
   * When set, only step executions of this type, e.g. `ai.agent`. A step id can be shared by more
   * than one document — the engine's step-level timeout wrapper reuses it — so this narrows a
   * search to the one that carries the step's own result.
   */
  stepType?: string;
  /**
   * When set, restricts the search to step executions belonging to these workflow runs. An empty
   * array matches nothing. Keep it to a page of ids — it becomes a single ES `terms` clause.
   */
  workflowExecutionIds?: string[];
  includeInput?: boolean;
  includeOutput?: boolean;
  /**
   * When set, only these `_source` paths are returned, and `includeInput`/`includeOutput` are
   * ignored. `input`, `output`, and paths under them are not read from the step document.
   * `output.structured_output` is read as `value.structured_output`. A bare `input` or `output`
   * loads the whole IO document.
   */
  sourceIncludes?: string[];
  page?: number;
  size?: number;
  /** Datemath lower bound for filtering by startedAt. */
  startedAfter?: string;
  /** Datemath upper bound for filtering by startedAt. */
  startedBefore?: string;
}

export interface GetAvailableConnectorsParams {
  spaceId: string;
  request: KibanaRequest;
}

export interface TestWorkflowParams {
  workflowId?: string;
  workflowYaml?: string;
  inputs: Record<string, any>;
  debug?: {
    enabled: boolean;
    breakpoints?: string[];
  };
  spaceId: string;
  request: KibanaRequest;
}

export interface BulkScheduleWorkflowItem {
  workflow: WorkflowExecutionEngineModel;
  spaceId: string;
  inputs: Record<string, unknown>;
  triggeredBy: string;
  metadata?: WorkflowExecutionEventDispatchMetadata;
}

export type AlertPreprocessingContext = Pick<
  CustomRequestHandlerContext<{ alerting: AlertingApiRequestHandlerContext }>,
  'core' | 'alerting'
>;

export interface RunWorkflowWithAlertPreprocessingParams {
  workflow: WorkflowExecutionEngineModel;
  spaceId: string;
  inputs: Record<string, unknown>;
  request: KibanaRequest;
  preprocessingContext: AlertPreprocessingContext;
  metadata?: Record<string, unknown>;
  /**
   * Fields to merge into `event` *after* trigger preprocessing. Use this to inject
   * server-owned values (e.g. `caseIds`) that preprocessing would otherwise
   * overwrite, because `preprocessTriggerInputs` rewrites the `event` object into
   * its expanded shape.
   */
  eventOverrides?: Record<string, unknown>;
  /**
   * Which compact selections in `event` the server may expand. Defaults to every kind it
   * supports; a caller that validates selections itself should list only the kinds it checked.
   */
  expandSelections?: readonly TriggerSelectionKind[];
}

export interface RunWorkflowWithAlertPreprocessingResult {
  workflowExecutionId: string;
}

const DEFAULT_EXECUTE_WORKFLOW_COMPLETION_TIMEOUT_SEC = 120;
const INITIAL_EXECUTE_WORKFLOW_WAIT_MS = 1_000;
const EXECUTE_WORKFLOW_CHECK_INTERVAL_MS = 2_500;

export interface ExecuteWorkflowBaseParams {
  request: KibanaRequest;
  spaceId: string;
  inputs?: Record<string, unknown>;
  waitForCompletion?: boolean;
  completionTimeoutSec?: number;
  triggeredBy?: string;
  metadata?: Record<string, unknown>;
}

export interface ExecuteSavedWorkflowParams extends ExecuteWorkflowBaseParams {
  /** Saved workflow ID. The workflow is fetched, validated, and checked for enabled state. */
  workflowId: string;
  yaml?: never;
  name?: never;
  isTestRun?: never;
}

export interface ExecuteInlineWorkflowParams extends ExecuteWorkflowBaseParams {
  /**
   * Optional synthetic workflow ID used on the execution document, telemetry, and result
   * correlation. It does not trigger a saved-workflow lookup; inline executions are
   * always marked ephemeral by the management API.
   */
  workflowId?: string;
  /** Workflow YAML to validate, parse, execute, and persist on the execution document. */
  yaml: string;
  name?: string;
  /** Authoring/test-run semantics are independent from whether the workflow is ephemeral. */
  isTestRun?: boolean;
}

export type ExecuteWorkflowParams = ExecuteSavedWorkflowParams | ExecuteInlineWorkflowParams;

export interface ExecuteWorkflowResult {
  workflowExecutionId: string;
  execution?: WorkflowExecutionDto;
  timedOut?: boolean;
}

const isExecuteInlineWorkflowParams = (
  params: ExecuteWorkflowParams
): params is ExecuteInlineWorkflowParams => params.yaml !== undefined;

/** The enabled flag lives on the document; callers fail when it is off, so fold it in. */
const withEnabledState = ({
  definition,
  enabled,
}: Pick<WorkflowPartialDetailDto, 'definition' | 'enabled'>): unknown =>
  definition ? { ...definition, enabled: enabled ?? definition.enabled } : definition;

const hasServiceAccount = (definition: unknown): boolean =>
  isRecord(definition) &&
  isRecord(definition.settings) &&
  typeof definition.settings.run_as === 'string' &&
  Boolean(getRunAsServiceAccountId({ run_as: definition.settings.run_as }));

/**
 * Whether the YAML is a managed workflow's stored YAML. Users can't save other YAML to a
 * managed workflow, so YAML that differs from it isn't managed.
 */
const isStoredManagedYaml = (
  workflow: Pick<WorkflowDetailDto, 'managed' | 'yaml'> | null,
  yaml: string
): boolean => workflow?.managed === true && workflow.yaml === yaml;

export class WorkflowsManagementApi {
  private smlClient: Pick<
    AgentBuilderSmlPluginStart,
    'indexAttachment' | 'deleteAttachment'
  > | null = null;
  private smlLogger: Logger | null = null;
  private readonly pendingSmlOps = new Map<string, Promise<void>>();
  private audit: WorkflowManagementAuditLog | null = null;
  private isIndexingCalledWorkflowIds = false;

  constructor(
    private readonly workflowsService: WorkflowsService,
    public readonly isWorkflowsAvailable: boolean,
    private readonly logger: Logger
  ) {}

  public getClient(request: KibanaRequest): WorkflowsManagementClient {
    return createWorkflowsManagementClient(this, request);
  }

  public setAuditLog(audit: WorkflowManagementAuditLog): void {
    this.audit = audit;
  }

  private async getWorkflowsExecutionEngine(): Promise<WorkflowsExecutionEnginePluginStart> {
    return this.workflowsService.getWorkflowsExecutionEngine();
  }

  public setSmlClient(
    client: Pick<AgentBuilderSmlPluginStart, 'indexAttachment' | 'deleteAttachment'>,
    logger: Logger
  ): void {
    this.smlClient = client;
    this.smlLogger = logger;
    this.workflowsService.setPrivateVisibilityCleanup?.((id, spaceId, request) =>
      this.syncWorkflowVisibility(id, spaceId, request, true)
    );
  }

  private smlKey(spaceId: string, originId: string): string {
    return JSON.stringify([spaceId, originId]);
  }

  private enqueueSmlOp<T>(spaceId: string, originId: string, op: () => Promise<T>): Promise<T> {
    const key = this.smlKey(spaceId, originId);
    const previous = this.pendingSmlOps.get(key);
    const result = previous ? previous.then(op, op) : op();
    const settled = result.then(
      () => undefined,
      () => undefined
    );
    const cleanup = settled.then(() => {
      if (this.pendingSmlOps.get(key) === cleanup) {
        this.pendingSmlOps.delete(key);
      }
    });
    this.pendingSmlOps.set(key, cleanup);
    return result;
  }

  private notifySml(
    originId: string,
    spaceId: string,
    action: SmlIndexAction,
    request: KibanaRequest
  ): void {
    const smlClient = this.smlClient;
    if (!smlClient) {
      return;
    }
    void this.enqueueSmlOp(spaceId, originId, () =>
      smlClient
        .indexAttachment({
          request,
          originId,
          attachmentType: WORKFLOW_KI_TYPE,
          action,
        })
        .catch((error) => {
          this.smlLogger?.warn(
            `Failed to ${action} SML index for workflow '${originId}': ${(error as Error).message}`
          );
        })
    );
  }

  public async assertWorkflowAccess(
    id: string,
    spaceId: string,
    operation: WorkflowAccessOperation,
    request: KibanaRequest,
    options?: { allowAdminOverride?: boolean; auditOverride?: boolean }
  ): Promise<void> {
    const workflow = await this.workflowsService.getWorkflow(id, spaceId);
    if (!workflow) throw new WorkflowNotFoundError(id);
    const access = await this.workflowsService.getAccessControl();
    await access.assertAccess(workflow, operation, request, options);
  }

  public async repairRunAs(id: string, spaceId: string, request: KibanaRequest): Promise<void> {
    return this.workflowsService.repairRunAs(id, spaceId, request);
  }

  public async updateAccessControl(
    id: string,
    spaceId: string,
    input: AccessControlInput<WorkflowAccessControlRole>,
    request: KibanaRequest
  ): Promise<WorkflowAccessControlUpdateResponseDto> {
    const workflow = await this.workflowsService.getWorkflow(id, spaceId);
    if (!workflow) throw new WorkflowNotFoundError(id);
    const access = await this.workflowsService.getAccessControl();
    const result = await access.update(id, spaceId, input, request);
    await this.syncWorkflowVisibility(id, spaceId, request, input.access_mode === 'private');
    return result;
  }

  private async syncWorkflowVisibility(
    id: string,
    spaceId: string,
    request: KibanaRequest,
    isPrivate: boolean,
    action: 'create' | 'update' = 'update',
    options?: { bestEffort?: boolean }
  ): Promise<void> {
    if (isPrivate) {
      const smlClient = this.smlClient;
      if (!smlClient) return;
      const cleanup = this.enqueueSmlOp(spaceId, id, () =>
        smlClient.deleteAttachment({
          request,
          originId: id,
          attachmentType: WORKFLOW_KI_TYPE,
          ingestionMethod: 'all',
          strict: true,
        })
      );
      if (options?.bestEffort) {
        await cleanup.catch((error) => {
          this.smlLogger?.warn(
            `Failed to delete SML index for private workflow '${id}': ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        });
      } else {
        await cleanup;
      }
    } else {
      this.notifySml(id, spaceId, action, request);
    }
  }

  public async getWorkflows(
    params: GetWorkflowsParams,
    spaceId: string,
    options: {
      includeExecutionHistory?: boolean;
      includeManagedExecutionHistory?: boolean;
      request: KibanaRequest;
    }
  ): Promise<WorkflowListDto> {
    const access = await this.workflowsService.getAccessControl();
    const workflows = await this.workflowsService.getWorkflows(params, spaceId, {
      ...options,
      accessControlFilter: await access.readFilter(options?.request),
    });
    return {
      ...workflows,
      results: await Promise.all(
        workflows.results.map((workflow) => access.toDto(workflow, options?.request, spaceId))
      ),
    };
  }

  /**
   * Returns all enabled workflows in the space that are subscribed to the given trigger type.
   * Used by the event-driven handler to resolve which workflows to run when an event is emitted.
   */
  public async getWorkflowsSubscribedToTrigger(
    triggerId: string,
    spaceId: string
  ): Promise<WorkflowDetailDto[]> {
    return this.workflowsService.getWorkflowsSubscribedToTrigger(triggerId, spaceId);
  }

  public async getWorkflow(
    id: string,
    spaceId: string,
    request: KibanaRequest,
    { includeRunAsStatus = false } = {}
  ): Promise<WorkflowDetailDto | null> {
    const workflow = includeRunAsStatus
      ? await this.workflowsService.getWorkflow(id, spaceId, { runAsStatusFor: request })
      : await this.workflowsService.getWorkflow(id, spaceId);
    if (!workflow) return null;
    const access = await this.workflowsService.getAccessControl();
    if (!(await access.checkAccess(workflow, 'read', request))) return null;
    return access.toDto(workflow, request, spaceId);
  }

  public async getHistoryForWorkflow(
    id: string,
    spaceId: string,
    options: {
      page?: number;
      perPage?: number;
      request: KibanaRequest;
      allowManagedWorkflowRead?: boolean;
    }
  ): Promise<WorkflowChangesHistoryResponse> {
    const workflow = await this.workflowsService.getWorkflow(id, spaceId, { includeDeleted: true });
    if (!workflow) throw new WorkflowNotFoundError(id);
    const access = await this.workflowsService.getAccessControl();
    await access.assertAccess(workflow, 'read', options.request);
    if (workflow.managed === true && options.allowManagedWorkflowRead !== true) {
      throw new ManagedWorkflowReadForbiddenError();
    }
    return this.workflowsService.getHistoryForWorkflow(id, spaceId, options);
  }

  public async getWorkflowsByIds(
    ids: string[],
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowDetailDto[]> {
    const workflows = await this.workflowsService.getWorkflowsByIds(ids, spaceId);
    const access = await this.workflowsService.getAccessControl();
    const results = await Promise.all(
      workflows.map((workflow) => access.toDto(workflow, request, spaceId))
    );
    return results.filter((workflow) => workflow.permissions.read);
  }

  public async getWorkflowsByIdsForRequests(
    lookups: Array<{ ids: string[]; spaceId: string; request: KibanaRequest }>
  ): Promise<Array<PromiseSettledResult<WorkflowDetailDto[]>>> {
    const idsBySpace = new Map<string, Set<string>>();
    for (const { ids, spaceId } of lookups) {
      const uniqueIds = idsBySpace.get(spaceId) ?? new Set<string>();
      ids.forEach((id) => uniqueIds.add(id));
      idsBySpace.set(spaceId, uniqueIds);
    }
    const access = await this.workflowsService.getAccessControl();
    const documentsBySpace = new Map(
      [...idsBySpace].map(([spaceId, ids]) => [
        spaceId,
        this.workflowsService.getWorkflowsByIds([...ids], spaceId),
      ])
    );
    return Promise.allSettled(
      lookups.map(async ({ ids, spaceId, request }) => {
        const documents = await documentsBySpace.get(spaceId);
        const requestedIds = new Set(ids);
        const results = await Promise.all(
          (documents ?? [])
            .filter(({ id }) => requestedIds.has(id))
            .map((workflow) => access.toDto(workflow, request, spaceId))
        );
        return results.filter((workflow) => workflow.permissions.read);
      })
    );
  }

  public async findExistingWorkflowIds(ids: string[]): Promise<string[]> {
    return this.workflowsService.findExistingWorkflowIds(ids);
  }

  public async getWorkflowsSourceByIds(
    ids: string[],
    spaceId: string,
    source: string[] | undefined,
    request: KibanaRequest,
    options?: { includeDeleted?: boolean }
  ): Promise<WorkflowPartialDetailDto[]> {
    const access = await this.workflowsService.getAccessControl();
    return this.workflowsService.getWorkflowsSourceByIds(ids, spaceId, source, {
      accessControlFilter: await access.readFilter(request),
      ...(options?.includeDeleted && { includeDeleted: true }),
    });
  }

  public async createWorkflow(
    workflow: CreateWorkflowCommand,
    spaceId: string,
    request: KibanaRequest,
    options?: Pick<CreateWorkflowOptions, 'templateOrigin'>
  ): Promise<WorkflowDetailDto> {
    const result = await this.workflowsService.createWorkflow(workflow, spaceId, request, options);
    await this.syncWorkflowVisibility(
      result.id,
      spaceId,
      request,
      result.access_control?.access_mode === 'private',
      'create',
      { bestEffort: true }
    );
    return result;
  }

  public async bulkCreateWorkflows(
    workflows: CreateWorkflowCommand[],
    spaceId: string,
    request: KibanaRequest,
    options?: { overwrite?: boolean }
  ): Promise<BulkCreateWorkflowsResult> {
    if (options?.overwrite) {
      const existing = await this.workflowsService.getWorkflowsByIds(
        workflows.flatMap(({ id }) => (id ? [id] : [])),
        spaceId
      );
      for (const { id } of existing) {
        try {
          await this.assertWorkflowAccess(id, spaceId, 'edit', request);
        } catch (error) {
          // A hidden workflow is reported per item by the service, like an id taken by anyone else.
          if (!(error instanceof WorkflowNotFoundError)) throw error;
        }
      }
    }
    const result = await this.workflowsService.bulkCreateWorkflows(
      workflows,
      spaceId,
      request,
      options
    );
    const visibilityFailures: Array<{ id: string; error: unknown }> = [];
    const bestEffort = !options?.overwrite;
    await pMap(
      result.created,
      async (created) => {
        const isPrivate = created.access_control?.access_mode === 'private';
        try {
          await this.syncWorkflowVisibility(created.id, spaceId, request, isPrivate, 'create', {
            bestEffort,
          });
        } catch (error) {
          this.smlLogger?.warn(
            `Failed to delete SML index for private workflow '${created.id}': ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          visibilityFailures.push({ id: created.id, error });
        }
      },
      { concurrency: 10 }
    );
    if (visibilityFailures.length > 0) {
      if (visibilityFailures.length === 1) throw visibilityFailures[0].error;
      throw new AggregateError(
        visibilityFailures.map(({ error }) => error),
        `Failed to delete SML index for ${visibilityFailures.length} private workflows: ${visibilityFailures
          .map(({ id }) => id)
          .join(', ')}`
      );
    }
    const access = await this.workflowsService.getAccessControl();
    return {
      ...result,
      created: await Promise.all(
        result.created.map((workflow) => access.toDto(workflow, request, spaceId))
      ),
    };
  }

  public async cloneWorkflow(
    workflow: WorkflowDetailDto,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowDetailDto> {
    await this.assertWorkflowAccess(workflow.id, spaceId, 'read', request);
    // Rewrite only the `name` field directly in the YAML text so that cloning
    // works even when the source workflow's YAML is schema-invalid. Strictly
    // parsing/validating here would reject invalid-but-editable workflows.
    const cloneName = `${workflow.name} ${i18n.translate('workflows.cloneSuffix', {
      defaultMessage: 'Copy',
    })}`;
    const clonedYaml = updateWorkflowYamlFields(workflow.yaml, { name: cloneName });

    // `updateWorkflowYamlFields` cannot inject a `name` key when the YAML root is not a
    // mapping (a scalar or sequence), so it returns the YAML unchanged in that case. Pass
    // `cloneName` as an explicit fallback so the clone is still named "<name> Copy" instead
    // of collapsing to "Untitled workflow".
    const result = await this.workflowsService.createWorkflow(
      { yaml: clonedYaml },
      spaceId,
      request,
      { nameFallback: cloneName }
    );
    await this.syncWorkflowVisibility(
      result.id,
      spaceId,
      request,
      result.access_control?.access_mode === 'private',
      'create',
      { bestEffort: true }
    );
    return result;
  }

  public async updateWorkflow(
    id: string,
    workflow: UpdateWorkflowCommand,
    spaceId: string,
    request: KibanaRequest,
    options?: { allowManagedWorkflowMutation?: boolean }
  ): Promise<UpdatedWorkflowResponseDto> {
    await this.assertWorkflowAccess(id, spaceId, 'edit', request);
    const originalWorkflow = await this.workflowsService.getWorkflow(id, spaceId);
    if (!originalWorkflow) {
      throw new WorkflowNotFoundError(id);
    }

    if (
      originalWorkflow.managed === true &&
      !isEnablementOnlyUpdate(workflow) &&
      options?.allowManagedWorkflowMutation !== true
    ) {
      throw new ManagedWorkflowUpdateForbiddenError();
    }
    const result = await this.workflowsService.updateWorkflow(id, workflow, spaceId, request, {
      isManaged: originalWorkflow.managed === true,
    });
    if (!result.visibilitySynced) {
      await this.syncWorkflowVisibility(id, spaceId, request, Boolean(result.isPrivate), 'update', {
        bestEffort: Boolean(result.visibilityBestEffort),
      });
    }
    delete result.isPrivate;
    delete result.visibilitySynced;
    delete result.visibilityBestEffort;
    return result;
  }

  /** Grades the workflows that run a workflow, and the ones it runs, against draft YAML. */
  public async getWorkflowDependentsImpact(
    id: string,
    spaceId: string,
    request: KibanaRequest,
    yaml: string | undefined,
    { allowManagedWorkflowRead = false }: { allowManagedWorkflowRead?: boolean } = {}
  ): Promise<WorkflowDependentsImpactResponse> {
    const workflow = await this.getWorkflow(id, spaceId, request);
    if (!workflow) throw new WorkflowNotFoundError(id);
    if (workflow.managed === true && !allowManagedWorkflowRead) {
      throw new ManagedWorkflowReadForbiddenError();
    }
    const savedDefinition = withEnabledState(workflow);
    const draft =
      yaml === undefined
        ? undefined
        : await this.getDraftDefinition(yaml, workflow, spaceId, request);
    return analyzeWorkflowDependentsImpact({
      workflowId: id,
      savedDefinition,
      draftDefinition: draft ? draft.definition : savedDefinition,
      isDraftValid: draft?.isValid ?? true,
      managed: workflow.managed === true,
      callableFromUnmanaged: isCallableFromUnmanaged(workflow),
      lookup: await this.getDependentsLookup(spaceId, request, allowManagedWorkflowRead),
    });
  }

  // What saving `yaml` would store. Invalid YAML is stored without a definition, so the parsed
  // YAML stands in to describe the calls; YAML that doesn't parse runs nothing.
  private async getDraftDefinition(
    yaml: string,
    { id, enabled, managed }: { id: string; enabled: boolean; managed?: boolean },
    spaceId: string,
    request: KibanaRequest
  ): Promise<{ definition: unknown; isValid: boolean }> {
    const parsedDraft = parseDraftDefinition(yaml);
    const storedDraft = await this.workflowsService.getDefinitionToStore(
      yaml,
      { id, enabled, managed: managed === true },
      spaceId,
      request
    );
    return { definition: storedDraft ?? parsedDraft, isValid: storedDraft !== null };
  }

  /** Lists the workflows that fail when the given workflows are turned off or deleted. */
  public async getWorkflowRemovalImpact(
    ids: string[],
    spaceId: string,
    request: KibanaRequest,
    { allowManagedWorkflowRead = false }: { allowManagedWorkflowRead?: boolean } = {}
  ): Promise<RemovalImpact> {
    return analyzeWorkflowRemovalImpact(
      ids,
      await this.getDependentsLookup(spaceId, request, allowManagedWorkflowRead)
    );
  }

  // Workflows saved before saving stored the workflows they run are read and walked by every
  // lookup until this stores it.
  private indexCalledWorkflowIdsInBackground(ids: string[]): void {
    if (ids.length === 0 || this.isIndexingCalledWorkflowIds) {
      return;
    }
    this.isIndexingCalledWorkflowIds = true;
    this.workflowsService
      .indexCalledWorkflowIds(ids)
      .catch((error) => {
        this.logger.warn(`Failed to store the workflows that workflows run: ${error}`);
      })
      .finally(() => {
        this.isIndexingCalledWorkflowIds = false;
      });
  }

  // Workflows the user can't read, including managed ones without the managed read privilege,
  // are left out of every lookup.
  private async getDependentsLookup(
    spaceId: string,
    request: KibanaRequest,
    allowManagedWorkflowRead: boolean
  ): Promise<WorkflowDependentsLookup> {
    const access = await this.workflowsService.getAccessControl();
    const accessControlFilter = await access.readFilter(request);
    const managedFilter = allowManagedWorkflowRead ? 'all' : 'unmanaged';
    return {
      findIndexedCallers: (ids) =>
        this.workflowsService.findWorkflowsCalling(ids, spaceId, {
          accessControlFilter,
          managedFilter,
        }),
      findUnindexedWorkflows: async () => {
        const workflows = await this.workflowsService.findWorkflowsCalling([], spaceId, {
          accessControlFilter,
          managedFilter,
          includeUnindexed: true,
        });
        // Writing a workflow bound to a service account needs a user request, so those stay
        // unindexed until they are next saved.
        this.indexCalledWorkflowIdsInBackground(
          workflows.filter(({ definition }) => !hasServiceAccount(definition)).map(({ id }) => id)
        );
        return workflows;
      },
      getWorkflowsByIds: async (ids) => {
        const workflows = await this.workflowsService.getWorkflowsSourceByIds(
          ids,
          spaceId,
          ['name', 'enabled', 'definition', 'managed', 'originManagedWorkflowId'],
          { accessControlFilter, managedFilter, allowPartialResults: false }
        );
        return workflows.map((workflow) => ({
          id: workflow.id,
          name: workflow.name ?? workflow.id,
          enabled: workflow.enabled === true,
          definition: withEnabledState(workflow),
          managed: workflow.managed === true,
          callableFromUnmanaged: isCallableFromUnmanaged(workflow),
        }));
      },
    };
  }

  public async restoreWorkflowVersion(
    id: string,
    eventId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<RestoreWorkflowVersionResponseDto> {
    await this.assertWorkflowAccess(id, spaceId, 'edit', request);
    const originalWorkflow = await this.workflowsService.getWorkflow(id, spaceId);
    if (!originalWorkflow) {
      throw new WorkflowNotFoundError(id);
    }

    if (originalWorkflow.managed === true) {
      throw new ManagedWorkflowUpdateForbiddenError();
    }

    const result = await this.workflowsService.restoreWorkflowVersion(
      id,
      eventId,
      spaceId,
      request
    );
    if (!result.visibilitySynced) {
      await this.syncWorkflowVisibility(id, spaceId, request, Boolean(result.isPrivate), 'update', {
        bestEffort: Boolean(result.visibilityBestEffort),
      });
    }
    delete result.isPrivate;
    delete result.visibilitySynced;
    delete result.visibilityBestEffort;
    return result;
  }

  public async deleteWorkflows(
    workflowIds: string[],
    spaceId: string,
    request: KibanaRequest,
    options?: { force?: boolean; acknowledgeAclLoss?: boolean }
  ): Promise<DeleteWorkflowsResponse> {
    for (const id of workflowIds) {
      const workflow = await this.workflowsService.getWorkflow(id, spaceId, {
        includeDeleted: true,
      });
      if (workflow?.access_control) {
        const access = await this.workflowsService.getAccessControl();
        try {
          await access.assertAccess(
            workflow,
            getWorkflowDeleteOperation(workflow, options?.force),
            request,
            { allowAdminOverride: options?.force === true }
          );
        } catch (error) {
          // The service skips a hidden workflow like an unknown one.
          if (!(error instanceof WorkflowNotFoundError)) throw error;
        }
      }
    }
    const workflows = await this.workflowsService.getWorkflowsByIds(workflowIds, spaceId);
    if (workflows.some(({ managed }) => managed === true)) {
      throw new ManagedWorkflowDeleteForbiddenError();
    }

    const result = await this.workflowsService.deleteWorkflows(
      workflowIds,
      spaceId,
      options,
      request
    );
    if (result.successfulIds) {
      for (const id of result.successfulIds) {
        this.notifySml(id, spaceId, 'delete', request);
      }
    }
    return result;
  }

  public async disableAllWorkflows(
    spaceId?: string,
    request?: KibanaRequest
  ): Promise<{
    total: number;
    disabled: number;
    failures: Array<{ id: string; error: string }>;
  }> {
    return this.workflowsService.disableAllWorkflows(spaceId, request);
  }

  /**
   * Rejects a run of a workflow that can only execute as the delegated identity of a parent.
   * `runWorkflow`, `scheduleWorkflow`, and `testWorkflow` throw; `bulkScheduleWorkflow` records
   * a per-item error so one doomed workflow does not fail the batch. A parent's
   * `workflow.execute` step goes straight to the engine with `inheritParentIdentity` and never
   * passes through here. The engine repeats the check so event-trigger scheduling cannot
   * persist that run or cancel an in-flight one.
   */
  public assertRunnableStandalone(workflow: WorkflowExecutionEngineModel): void {
    if (requiresDelegatedIdentity(workflow)) {
      throw new WorkflowRequiresDelegatedIdentityError(
        this.standaloneDelegatedIdentityMessage(workflow.id)
      );
    }
  }

  private standaloneDelegatedIdentityMessage(workflowId: string): string {
    return i18n.translate('workflows.api.workflowRequiresDelegatedIdentityErrorMessage', {
      defaultMessage:
        "Workflow ''{workflowId}'' delegates its execution identity to a parent workflow and cannot be run standalone.",
      values: { workflowId },
    });
  }

  public async runWorkflow(
    workflow: WorkflowExecutionEngineModel,
    spaceId: string,
    inputs: Record<string, any>,
    request: KibanaRequest,
    triggeredBy?: string,
    metadata?: Record<string, unknown>,
    isUserInteractive?: boolean
  ): Promise<string> {
    if (!workflow.isEphemeral) {
      await this.assertWorkflowAccess(workflow.id, spaceId, 'execute', request);
    }
    // Direct starts land here from the Run route, Cases, executeWorkflow, and its plugin
    // callers. Rule actions schedule instead of calling runWorkflow; scheduleWorkflow applies
    // the same refusal. A parent's `workflow.execute` step goes straight to the engine and
    // never passes through, so gating here cannot block a valid inherited run.
    this.assertRunnableStandalone(workflow);
    const { event, ...manualInputs } = inputs;
    const context: Record<string, unknown> = {
      event,
      spaceId,
      inputs: manualInputs,
      triggeredBy,
    };
    if (metadata) {
      context.metadata = metadata;
    }
    if (isUserInteractive === true) {
      context.isUserInteractive = true;
    }
    const workflowsExecutionEngine = await this.getWorkflowsExecutionEngine();
    const executeResponse = await workflowsExecutionEngine.executeWorkflow(
      workflow,
      context,
      request
    );
    return executeResponse.workflowExecutionId;
  }

  /**
   * Loads alert documents in the same shape alert-triggered workflows receive, so steps that load
   * alerts themselves see identical documents. Reads run as the user behind `request`.
   */
  public async loadAlertDocuments({
    request,
    ...loadRequest
  }: LoadAlertDocumentsRequest & { request: KibanaRequest }): Promise<LoadedAlertDocuments> {
    const [coreStart, { alerting }] = await Promise.all([
      this.workflowsService.getCoreStart(),
      this.workflowsService.getPluginsStart(),
    ]);
    return loadAlertDocuments({
      ...loadRequest,
      esClient: coreStart.elasticsearch.client.asScoped(request).asCurrentUser,
      ruleTypes: alerting?.listTypes() ?? new Map(),
      logger: this.logger,
    });
  }

  /**
   * Expands any compact trigger selection in `inputs` and starts a workflow without waiting for
   * its execution document.
   *
   * When `eventOverrides` is supplied, its keys are merged into `event` *after* preprocessing.
   * This is needed because preprocessing rewrites the `event` object into its expanded shape, so
   * any caller-owned event fields must be re-applied afterwards.
   */
  public async runWorkflowWithAlertPreprocessing({
    workflow,
    spaceId,
    inputs,
    request,
    preprocessingContext,
    metadata,
    eventOverrides,
    expandSelections = ALL_TRIGGER_SELECTION_KINDS,
  }: RunWorkflowWithAlertPreprocessingParams): Promise<RunWorkflowWithAlertPreprocessingResult> {
    // Refuse before trigger preprocessing: the ES lookups it performs would otherwise
    // run (and could surface a 400 for a bad selection) for a run this gate rejects.
    // runWorkflow applies the same check again after preprocessing.
    this.assertRunnableStandalone(workflow);
    const processedInputs = await preprocessTriggerInputs(
      inputs,
      preprocessingContext,
      spaceId,
      this.logger,
      expandSelections
    );

    const finalInputs =
      eventOverrides != null
        ? {
            ...processedInputs,
            event: {
              ...(typeof processedInputs.event === 'object' &&
              processedInputs.event !== null &&
              !Array.isArray(processedInputs.event)
                ? (processedInputs.event as Record<string, unknown>)
                : {}),
              ...eventOverrides,
            },
          }
        : processedInputs;

    const workflowExecutionId = await this.runWorkflow(
      workflow,
      spaceId,
      finalInputs,
      request,
      undefined,
      metadata,
      true
    );

    return { workflowExecutionId };
  }

  public async executeWorkflow(params: ExecuteWorkflowParams): Promise<ExecuteWorkflowResult> {
    const {
      spaceId,
      request,
      inputs = {},
      waitForCompletion = true,
      completionTimeoutSec = DEFAULT_EXECUTE_WORKFLOW_COMPLETION_TIMEOUT_SEC,
      triggeredBy,
      metadata,
    } = params;

    const workflow = isExecuteInlineWorkflowParams(params)
      ? await this.createEphemeralWorkflowExecutionModel(params)
      : await this.getSavedWorkflowExecutionModel(params.workflowId, spaceId, request);

    const workflowExecutionId = await this.runWorkflow(
      workflow,
      spaceId,
      inputs,
      request,
      triggeredBy,
      metadata
    );

    const { execution, timedOut } = await this.waitForWorkflowExecution({
      workflowExecutionId,
      spaceId,
      waitForCompletion,
      completionTimeoutSec,
    });

    return {
      workflowExecutionId,
      ...(execution ? { execution } : {}),
      ...(timedOut ? { timedOut } : {}),
    };
  }

  private async createEphemeralWorkflowExecutionModel(
    params: ExecuteInlineWorkflowParams
  ): Promise<WorkflowExecutionEngineModel> {
    assertRunAsModeAvailable(
      params.yaml,
      this.workflowsService.runAsModesEnabled ? ['owner', 'initiator'] : []
    );

    const validation = await this.workflowsService.validateWorkflow(
      params.yaml,
      params.spaceId,
      params.request,
      // This throws on an invalid result, so it must not apply the variable rules.
      // Inline YAML is never saved, so it isn't a managed workflow.
      { includeVariableRules: false, includeEsqlRules: false, isManaged: false }
    );
    if (!validation.valid || !validation.parsedWorkflow) {
      throw buildWorkflowValidationError(validation, params.yaml);
    }

    const workflowJson = transformWorkflowYamlJsontoEsWorkflow(validation.parsedWorkflow);

    if (params.isTestRun)
      assertDraftRunAsUnchanged(null, workflowJson.definition?.settings?.run_as);
    return {
      id: params.workflowId ?? EPHEMERAL_WORKFLOW_ID,
      name: params.name ?? workflowJson.name,
      enabled: workflowJson.enabled,
      definition: workflowJson.definition,
      yaml: params.yaml,
      isTestRun: params.isTestRun,
      isEphemeral: true,
    };
  }

  private async getSavedWorkflowExecutionModel(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionEngineModel> {
    const workflow = await this.getWorkflow(workflowId, spaceId, request);

    if (!workflow) {
      throw new WorkflowNotFoundError(workflowId);
    }
    if (!workflow.enabled) {
      throw new Error(`Workflow '${workflowId}' is disabled and cannot be executed.`);
    }
    if (!workflow.valid) {
      throw new Error(`Workflow '${workflowId}' has validation errors and cannot be executed.`);
    }
    if (!workflow.definition) {
      throw new Error(`Workflow '${workflowId}' has no definition and cannot be executed.`);
    }

    return toWorkflowExecutionEngineModel(workflow);
  }

  private async waitForWorkflowExecution({
    workflowExecutionId,
    spaceId,
    waitForCompletion,
    completionTimeoutSec,
  }: {
    workflowExecutionId: string;
    spaceId: string;
    waitForCompletion: boolean;
    completionTimeoutSec: number;
  }): Promise<{ execution?: WorkflowExecutionDto; timedOut?: boolean }> {
    const waitLimit = Date.now() + completionTimeoutSec * 1000;
    await waitMs(INITIAL_EXECUTE_WORKFLOW_WAIT_MS);

    let execution: WorkflowExecutionDto | null | undefined;
    do {
      try {
        execution = await this.workflowsService.getWorkflowExecution(workflowExecutionId, spaceId, {
          includeOutput: true,
        });

        if (
          execution &&
          (!waitForCompletion ||
            isTerminalStatus(execution.status) ||
            execution.status === ExecutionStatus.WAITING_FOR_INPUT)
        ) {
          return { execution };
        }
      } catch (e) {
        // Keep polling until timeout; execution documents can lag immediately after scheduling.
      }

      await waitMs(EXECUTE_WORKFLOW_CHECK_INTERVAL_MS);
    } while (Date.now() < waitLimit);

    return {
      ...(execution ? { execution } : {}),
      timedOut: true,
    };
  }

  public async scheduleWorkflow(
    workflow: WorkflowExecutionEngineModel,
    spaceId: string,
    inputs: Record<string, any>,
    request: KibanaRequest,
    triggeredBy: string,
    metadata?: WorkflowExecutionEventDispatchMetadata
  ): Promise<string> {
    // Rule actions and event-trigger callers that go through this API never inherit a
    // parent service account. Refuse before the engine persists the run or drains concurrency.
    this.assertRunnableStandalone(workflow);
    const { event, ...manualInputs } = inputs;
    const context: Record<string, unknown> = {
      event,
      spaceId,
      inputs: manualInputs,
      triggeredBy,
    };
    if (metadata) {
      context.metadata = metadata;
    }
    const workflowsExecutionEngine = await this.getWorkflowsExecutionEngine();
    const scheduleResponse = await workflowsExecutionEngine.scheduleWorkflow(
      workflow,
      context,
      request
    );
    return scheduleResponse.workflowExecutionId;
  }

  public async bulkScheduleWorkflow(
    items: BulkScheduleWorkflowItem[],
    request: KibanaRequest
  ): Promise<BulkScheduleWorkflowResult> {
    const workflowsExecutionEngine = await this.getWorkflowsExecutionEngine();
    const results: BulkScheduleWorkflowResult = new Array(items.length);
    const forwardedIndexes: number[] = [];

    const engineItems = items.flatMap((item, index) => {
      if (requiresDelegatedIdentity(item.workflow)) {
        results[index] = {
          status: 'error',
          error: { message: this.standaloneDelegatedIdentityMessage(item.workflow.id) },
        };
        return [];
      }
      forwardedIndexes.push(index);
      const { event, ...manualInputs } = item.inputs;
      const context: Record<string, unknown> = {
        event,
        spaceId: item.spaceId,
        inputs: manualInputs,
        triggeredBy: item.triggeredBy,
      };
      if (item.metadata) {
        context.metadata = item.metadata;
      }
      return [{ workflow: item.workflow, context }];
    });

    if (engineItems.length === 0) {
      return items.length === 0
        ? workflowsExecutionEngine.bulkScheduleWorkflow([], request)
        : results;
    }

    const engineResults = await workflowsExecutionEngine.bulkScheduleWorkflow(engineItems, request);
    // Keep the engine array identity when every item was forwarded, so callers that
    // compare the result by reference still see the engine payload.
    if (forwardedIndexes.length === items.length) {
      return engineResults;
    }
    forwardedIndexes.forEach((itemIndex, resultIndex) => {
      results[itemIndex] = engineResults[resultIndex];
    });
    return results;
  }

  private async resolveSavedRunAs(
    existingWorkflow: WorkflowDetailDto | null,
    spaceId: string
  ): Promise<string | undefined> {
    if (
      existingWorkflow &&
      !existingWorkflow.definition &&
      this.workflowsService.getSavedWorkflowRunAs
    ) {
      return this.workflowsService.getSavedWorkflowRunAs(existingWorkflow.id, spaceId);
    }
    return getSavedRunAs(existingWorkflow);
  }

  public async testWorkflow({
    workflowId,
    workflowYaml,
    inputs,
    debug,
    spaceId,
    request,
  }: TestWorkflowParams): Promise<string> {
    const isDebugRun = debug?.enabled === true;
    if (workflowId) {
      // Debug runs can rewrite step input at breakpoints, so they need the same access as editing.
      await this.assertWorkflowAccess(
        workflowId,
        spaceId,
        workflowYaml || isDebugRun ? 'edit' : 'execute',
        request,
        { allowAdminOverride: false }
      );
    }
    let resolvedYaml = workflowYaml;
    let resolvedWorkflowId = workflowId;
    let existingWorkflow: WorkflowDetailDto | null = null;

    if (workflowId && !workflowYaml) {
      existingWorkflow = await this.workflowsService.getWorkflow(workflowId, spaceId);
      if (!existingWorkflow) {
        throw new WorkflowNotFoundError(workflowId);
      }
      resolvedYaml = existingWorkflow.yaml;
    } else if (workflowId) {
      existingWorkflow = await this.workflowsService.getWorkflow(workflowId, spaceId);
    }

    if (!resolvedWorkflowId) {
      resolvedWorkflowId = INTERNAL_TEST_WORKFLOW_ID;
    }

    if (!resolvedYaml) {
      throw new Error('Either workflowId or workflowYaml must be provided');
    }

    assertRunAsModeAvailable(
      resolvedYaml,
      this.workflowsService.runAsModesEnabled ? ['owner', 'initiator'] : []
    );

    const validation = await this.workflowsService.validateWorkflow(
      resolvedYaml,
      spaceId,
      request,
      {
        includeVariableRules: false,
        includeEsqlRules: false,
        isManaged: isStoredManagedYaml(existingWorkflow, resolvedYaml),
      }
    );
    if (!validation.valid || !validation.parsedWorkflow) {
      throw buildWorkflowValidationError(validation, resolvedYaml);
    }

    const workflowJson = transformWorkflowYamlJsontoEsWorkflow(validation.parsedWorkflow);
    const savedRunAs = await this.resolveSavedRunAs(existingWorkflow, spaceId);
    if (workflowYaml) {
      assertDraftRunAsUnchanged(existingWorkflow, workflowJson.definition?.settings?.run_as, {
        savedRunAs,
      });
    }
    // The editor can submit the saved YAML verbatim. Run the stored definition in that case,
    // not a client-supplied draft or a fresh parse with different defaults.
    const savedOwner = savedRunAs === 'owner';
    const useStoredDefinition = savedOwner || (savedRunAs === 'initiator' && !workflowYaml);
    if (savedRunAs === 'initiator' && !existingWorkflow?.definition) {
      throw Boom.badRequest('Save a valid Initiator workflow before testing it.');
    }
    if (
      savedOwner &&
      (!existingWorkflow?.definition || resolvedYaml !== existingWorkflow.yaml || isDebugRun)
    ) {
      throw Boom.badRequest('Run as owner requires the latest saved workflow without debugging.');
    }
    if (isDebugRun && getRunAsServiceAccountId(workflowJson.definition?.settings)) {
      await this.assertBoundWorkflowDebugAuthorized(request);
    }
    // A saved workflow's test run belongs to that document, including a test of unsaved
    // YAML for the same id. An unsaved draft has no document, so it stays unlinked.
    const workflowModel = toWorkflowExecutionEngineModel(
      {
        id: resolvedWorkflowId,
        name: workflowJson.name,
        enabled: workflowJson.enabled,
        definition: useStoredDefinition ? existingWorkflow?.definition : workflowJson.definition,
        yaml: resolvedYaml,
        version: existingWorkflow?.version,
        ...(existingWorkflow?.workflowUid ? { workflowUid: existingWorkflow.workflowUid } : {}),
        managed: existingWorkflow?.managed,
        managedBy: existingWorkflow?.managedBy,
        originManagedWorkflowId: existingWorkflow?.originManagedWorkflowId,
        managedVersion: existingWorkflow?.managedVersion,
        templateSlug: existingWorkflow?.templateSlug,
        templateVersion: existingWorkflow?.templateVersion,
        templateOrigin: existingWorkflow?.templateOrigin,
      },
      { isTestRun: true, isEphemeral: Boolean(workflowYaml) && !savedOwner }
    );
    // A test run is still a top-level run: it holds the same concurrency slot and would
    // fail the same way on an inherited step. Unsaved drafts of delegated-identity-only
    // workflows reach the engine through this path, so gate it too.
    this.assertRunnableStandalone(workflowModel);
    const { event, ...manualInputs } = inputs;
    const context = {
      event,
      spaceId,
      inputs: manualInputs,
      isUserInteractive: true,
      ...(isDebugRun ? { debug } : {}),
    };
    const workflowsExecutionEngine = await this.getWorkflowsExecutionEngine();
    const executeResponse = await workflowsExecutionEngine.executeWorkflow(
      workflowModel,
      context,
      request
    );
    return executeResponse.workflowExecutionId;
  }

  public async testStep(
    workflowYaml: string,
    stepId: string,
    workflowId: string | undefined,
    executionContext: Record<string, unknown> | undefined,
    contextOverride: Record<string, any>,
    spaceId: string,
    request: KibanaRequest
  ): Promise<string> {
    let workflowUid: string | undefined;
    let isManaged = false;
    let existingWorkflow: WorkflowDetailDto | null = null;
    if (workflowId) {
      await this.assertWorkflowAccess(workflowId, spaceId, 'edit', request, {
        allowAdminOverride: false,
      });
      existingWorkflow = await this.workflowsService.getWorkflow(workflowId, spaceId);
      workflowUid = existingWorkflow?.workflowUid;
      isManaged = isStoredManagedYaml(existingWorkflow, workflowYaml);
    }
    assertRunAsModeAvailable(
      workflowYaml,
      this.workflowsService.runAsModesEnabled ? ['owner', 'initiator'] : []
    );
    const validation = await this.workflowsService.validateWorkflow(
      workflowYaml,
      spaceId,
      request,
      {
        includeVariableRules: false,
        includeEsqlRules: false,
        isManaged,
      }
    );
    if (!validation.valid || !validation.parsedWorkflow) {
      throw buildWorkflowValidationError(validation, workflowYaml);
    }

    const workflowToCreate = transformWorkflowYamlJsontoEsWorkflow(validation.parsedWorkflow);
    const savedRunAs = await this.resolveSavedRunAs(existingWorkflow, spaceId);
    assertDraftRunAsUnchanged(existingWorkflow, workflowToCreate.definition?.settings?.run_as, {
      savedRunAs,
    });
    if (savedRunAs === 'owner') {
      throw Boom.badRequest(
        'Run as owner requires a full workflow test. Individual steps cannot run as the owner.'
      );
    }
    const workflowsExecutionEngine = await this.getWorkflowsExecutionEngine();
    const executeResponse = await workflowsExecutionEngine.executeWorkflowStep(
      {
        id: workflowId ?? INTERNAL_TEST_WORKFLOW_ID,
        name: workflowToCreate.name,
        enabled: workflowToCreate.enabled,
        definition: workflowToCreate.definition,
        yaml: workflowYaml,
        ...(workflowUid ? { workflowUid } : {}),
        isTestRun: true,
        isEphemeral: true,
        spaceId,
      },
      stepId,
      executionContext,
      contextOverride,
      request
    );
    return executeResponse.workflowExecutionId;
  }

  public async getWorkflowExecutions(
    params: SearchWorkflowExecutionsParams & { request: KibanaRequest },
    spaceId: string
  ): Promise<WorkflowExecutionListDto> {
    const access = await this.workflowsService.getAccessControl();
    let accessControlFilter: estypes.QueryDslQueryContainer | undefined;
    let workflowUid: string | undefined;
    if (params.workflowId) {
      const workflow = await this.workflowsService.getWorkflow(params.workflowId, spaceId, {
        includeDeleted: true,
      });
      workflowUid = workflow?.workflowUid;
      if (workflow && !(await access.checkAccess(workflow, 'read', params.request))) {
        accessControlFilter = { match_none: {} };
      }
    } else {
      accessControlFilter = await access.executionFilter(spaceId, params.request);
    }
    return this.workflowsService.getWorkflowExecutions(
      {
        ...params,
        accessControlFilter,
        ...(workflowUid ? { workflowUid } : {}),
      },
      spaceId
    );
  }

  public async getWorkflowExecutionStatusCounts(
    params: Omit<WorkflowExecutionStatusCountsParams, 'accessControlFilter'> & {
      request: KibanaRequest;
    },
    spaceId: string
  ): Promise<WorkflowExecutionStatusCounts> {
    const access = await this.workflowsService.getAccessControl();
    const accessControlFilter = await access.executionFilter(spaceId, params.request);
    return this.workflowsService.getWorkflowExecutionStatusCounts(
      { ...params, accessControlFilter },
      spaceId
    );
  }

  public async searchExecutionsView(
    params: SearchExecutionsViewParams & { request: KibanaRequest | undefined },
    spaceId: string
  ): Promise<WorkflowExecutionListDto> {
    const access = await this.workflowsService.getAccessControl();
    return this.workflowsService.searchExecutionsView(
      { ...params, accessControlFilter: await access.executionFilter(spaceId, params.request) },
      spaceId
    );
  }

  /** Workflow ids the caller can read, or `undefined` when no workflow is hidden from them. */
  public async getReadableWorkflowIds(
    spaceId: string,
    request: KibanaRequest,
    options: { includeManaged: boolean }
  ): Promise<string[] | undefined> {
    const access = await this.workflowsService.getAccessControl();
    return access.readableWorkflowIds(spaceId, request, options);
  }

  public async getWorkflowExecution(
    workflowExecutionId: string,
    spaceId: string,
    options: {
      includeInput?: boolean;
      includeOutput?: boolean;
      omitStepExecutions?: boolean;
      request: KibanaRequest;
    }
  ): Promise<WorkflowExecutionDto | null> {
    const execution = await this.workflowsService.getWorkflowExecution(
      workflowExecutionId,
      spaceId,
      options
    );
    if (!execution) return null;
    if (!execution.workflowId) return execution;
    const workflow = await this.workflowsService.getWorkflow(execution.workflowId, spaceId, {
      includeDeleted: true,
    });
    if (workflow) {
      const access = await this.workflowsService.getAccessControl();
      if (!(await access.checkAccess(workflow, 'read', options?.request))) return null;
    }
    return execution;
  }

  /**
   * The status of each execution the caller can read, in one read. An id that is missing, in
   * another space, or whose workflow the caller cannot read or that no longer exists is left out
   * of the result.
   */
  public async getWorkflowExecutionStatuses(
    workflowExecutionIds: string[],
    spaceId: string,
    options: { request: KibanaRequest }
  ): Promise<WorkflowExecutionStatusItem[]> {
    const executions = await this.workflowsService.getWorkflowExecutionStatuses(
      workflowExecutionIds,
      spaceId
    );
    if (executions.length === 0) {
      return [];
    }
    const access = await this.workflowsService.getAccessControl();
    const readable = await this.workflowsService.getWorkflowsSourceByIds(
      [...new Set(executions.map(({ workflowId }) => workflowId).filter(Boolean))],
      spaceId,
      ['id'],
      { includeDeleted: true, accessControlFilter: await access.readFilter(options.request) }
    );
    const readableIds = new Set(readable.map(({ id }) => id));
    return executions.filter(({ workflowId }) => readableIds.has(workflowId));
  }

  /**
   * For each given execution, the runs below it in a sub-workflow chain (`workflow.execute` or
   * `workflow.executeAsync`, at any depth), counted by status. Only runs the caller can read are
   * counted. Runs created before `executionChain` was recorded have no chain and are left out.
   */
  public async getDescendantExecutionStatusCounts(
    params: Omit<DescendantExecutionStatusCountsParams, 'accessControlFilter'> & {
      request: KibanaRequest;
    },
    spaceId: string
  ): Promise<WorkflowExecutionStatusCounts> {
    const { request, ...rest } = params;
    const access = await this.workflowsService.getAccessControl();
    const accessControlFilter = await access.executionFilter(spaceId, request);
    return this.workflowsService.getDescendantExecutionStatusCounts(
      { ...rest, accessControlFilter },
      spaceId
    );
  }

  public async getChildWorkflowExecutions(
    parentExecutionId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<ChildWorkflowExecutionItem[]> {
    await this.assertExecutionAccess(parentExecutionId, spaceId, 'read', request);
    const children = await this.workflowsService.getChildWorkflowExecutions(
      parentExecutionId,
      spaceId
    );
    const workflows = await this.workflowsService.getWorkflowsByIds(
      [...new Set(children.map(({ workflowId }) => workflowId))],
      spaceId,
      { includeDeleted: true }
    );
    const access = await this.workflowsService.getAccessControl();
    const permissions = await Promise.all(
      workflows.map((workflow) => access.permissions(workflow, request))
    );
    const hiddenIds = new Set(
      workflows.filter((_, index) => !permissions[index].read).map(({ id }) => id)
    );
    return children.filter(({ workflowId }) => !hiddenIds.has(workflowId));
  }

  public async getExecutionStepExecutions(
    params: GetExecutionStepExecutionsParams,
    spaceId: string,
    request: KibanaRequest
  ): Promise<GetExecutionStepExecutionsResult> {
    await this.assertExecutionAccess(params.executionId, spaceId, 'read', request);
    return this.workflowsService.getExecutionStepExecutions(params, spaceId);
  }

  public async getWorkflowExecutionLogs(params: {
    request: KibanaRequest;
    executionId: string;
    spaceId: string;
    size: number;
    page: number;
    stepExecutionId?: string;
    sortField?: string;
    sortOrder?: 'asc' | 'desc';
  }): Promise<WorkflowExecutionLogsDto> {
    await this.assertExecutionAccess(params.executionId, params.spaceId, 'read', params.request);
    let result: LogSearchResult;

    if (this.isStepExecution(params)) {
      result = await this.workflowsService.getStepLogs(params);
    } else {
      result = await this.workflowsService.getExecutionLogs(params);
    }

    // Transform the logs to match our API format
    return {
      logs: result.logs
        .filter((log) => log) // Filter out undefined/null logs
        .map((log) => ({
          id:
            // TODO: log.id not defined in the doc, do we store it somewhere?
            // @ts-expect-error - log.id is not defined in the type
            log.id ||
            `${log['@timestamp']}-${log.workflow?.execution_id}-${
              log.workflow?.step_id || 'workflow'
            }`,
          timestamp: log['@timestamp'],
          level: log.level,
          message: log.message,
          stepId: log.workflow?.step_id,
          stepName: log.workflow?.step_name,
          connectorType: log.workflow?.step_type,
          duration: log.event?.duration,
          additionalData: {
            workflowId: log.workflow?.id,
            workflowName: log.workflow?.name,
            executionId: log.workflow?.execution_id,
            event: log.event,
            tags: log.tags,
            error: log.error,
          },
        })),
      total: result.total,
      size: params.size,
      page: params.page,
    };
  }

  public async getStepExecution(
    params: GetStepExecutionParams,
    spaceId: string,
    request: KibanaRequest
  ): Promise<EsWorkflowStepExecution | null> {
    await this.assertExecutionAccess(params.executionId, spaceId, 'read', request);
    return this.workflowsService.getStepExecution(params, spaceId);
  }

  public async searchStepExecutions(
    params: SearchStepExecutionsParams & { request: KibanaRequest },
    spaceId: string
  ): Promise<StepExecutionListResult> {
    const workflow = await this.workflowsService.getWorkflow(params.workflowId, spaceId, {
      includeDeleted: true,
    });
    if (workflow) {
      const access = await this.workflowsService.getAccessControl();
      await access.assertAccess(workflow, 'read', params.request);
    }
    return this.workflowsService.searchStepExecutions(
      {
        ...params,
        ...(workflow?.workflowUid ? { workflowUid: workflow.workflowUid } : {}),
      },
      spaceId
    );
  }

  private async assertExecutionAccess(
    executionId: string,
    spaceId: string,
    operation: WorkflowAccessOperation,
    request: KibanaRequest
  ): Promise<{
    execution: WorkflowExecutionDto;
    workflow: WorkflowDetailDto | null;
  }> {
    const execution = await this.workflowsService.getWorkflowExecution(executionId, spaceId, {
      omitStepExecutions: true,
    });
    if (!execution) throw new WorkflowNotFoundError(executionId);
    if (!execution.workflowId) return { execution, workflow: null };
    const workflow = await this.workflowsService.getWorkflow(execution.workflowId, spaceId, {
      includeDeleted: true,
    });
    if (workflow) {
      const access = await this.workflowsService.getAccessControl();
      await access.assertAccess(workflow, operation, request);
    }
    return { execution, workflow };
  }

  /** Breakpoint input overrides on a bound workflow run as its service account. */
  private async assertBoundWorkflowDebugAuthorized(request: KibanaRequest): Promise<void> {
    await ensureWorkflowServiceAccountMutationAuthorized(
      await this.workflowsService.getCoreStart(),
      request
    );
  }

  public async cancelWorkflowExecution(
    workflowExecutionId: string,
    spaceId: string,
    request: KibanaRequest,
    options?: { channel?: string }
  ): Promise<void> {
    await this.assertExecutionAccess(workflowExecutionId, spaceId, 'execute', request);
    const channel = options?.channel;
    try {
      const workflowsExecutionEngine = await this.getWorkflowsExecutionEngine();
      await workflowsExecutionEngine.cancelWorkflowExecution(workflowExecutionId, spaceId, request);
      this.audit?.logExecutionCanceled(request, { executionId: workflowExecutionId, channel });
    } catch (error) {
      this.audit?.logExecutionCanceled(request, {
        executionId: workflowExecutionId,
        channel,
        error,
      });
      throw error;
    }
  }

  public async cancelAllActiveWorkflowExecutions(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest,
    options?: { channel?: string }
  ): Promise<void> {
    await this.assertWorkflowAccess(workflowId, spaceId, 'execute', request);
    const channel = options?.channel;
    const workflow = await this.getWorkflow(workflowId, spaceId, request);
    if (!workflow) {
      throw new WorkflowNotFoundError(workflowId);
    }
    try {
      const workflowsExecutionEngine = await this.getWorkflowsExecutionEngine();
      await workflowsExecutionEngine.cancelAllActiveWorkflowExecutions({
        spaceId,
        workflowId,
        schedulingRequest: request,
        onCancelled: (executionId) => {
          this.audit?.logExecutionCanceled(request, { executionId, channel });
        },
      });
    } catch (error) {
      this.audit?.logExecutionCanceled(request, {
        workflowId,
        channel,
        error,
      });
      throw error;
    }
  }

  /**
   * Claims the waiting HITL step before scheduling the resume so every resume
   * channel shares the same audit stamp and first-writer-wins guard.
   * `fastResume` is for callers whose user waits on the outcome; see the engine's option. It also
   * refreshes the claim immediately instead of waiting for the next scheduled refresh.
   */
  public async resumeWorkflowExecution(
    executionId: string,
    spaceId: string,
    input: Record<string, unknown>,
    request: KibanaRequest,
    options?: { channel?: string; stepExecutionId?: string; fastResume?: boolean }
  ): Promise<ResumeWorkflowExecutionResponseDto> {
    const { execution, workflow } = await this.assertExecutionAccess(
      executionId,
      spaceId,
      'execute',
      request
    );
    const debugContext = execution.context?.debug as { enabled?: boolean } | undefined;
    const isDebugInputOverride =
      execution.isTestRun === true &&
      debugContext?.enabled === true &&
      Object.keys(input).length > 0;
    const channel = options?.channel;
    let claimReleased: boolean | undefined;
    try {
      const stepExecutionId =
        options?.stepExecutionId ??
        (await this.workflowsService.getWaitingStepExecutionId(executionId, spaceId));

      if (!stepExecutionId) {
        throw new WorkflowExecutionInvalidStatusError(
          executionId,
          'waiting step not found',
          'waiting_for_input'
        );
      }
      const pausedStep = isDebugInputOverride
        ? await this.workflowsService.getStepExecution(
            { executionId, id: stepExecutionId },
            spaceId
          )
        : null;
      if (pausedStep?.state?.breakpointPaused === true) {
        if (workflow) {
          const access = await this.workflowsService.getAccessControl();
          await access.assertAccess(workflow, 'edit', request);
        }
        if (getRunAsServiceAccountId(execution.workflowDefinition?.settings)) {
          await this.assertBoundWorkflowDebugAuthorized(request);
        }
      }

      // Resolved before claiming so a lookup failure cannot strand the claim.
      const workflowsExecutionEngine = await this.getWorkflowsExecutionEngine();
      const claim = await this.workflowsService.markStepAsResponded(
        stepExecutionId,
        executionId,
        request,
        channel,
        spaceId,
        options?.fastResume === true ? { refreshImmediately: true } : undefined
      );
      if (!claim) {
        throw new WorkflowExecutionInvalidStatusError(
          executionId,
          'already responded to or no longer waiting for input',
          'waiting_for_input'
        );
      }

      const result = await withHitlClaim(
        {
          workflowsService: this.workflowsService,
          logger: this.logger,
          executionId,
          stepExecutionId,
          claim,
          spaceId,
          onRelease: (released) => {
            claimReleased = released;
          },
        },
        () =>
          workflowsExecutionEngine.resumeWorkflowExecution(executionId, spaceId, input, request, {
            stepExecutionId,
            ...(options?.fastResume === true && { fastResume: true }),
          })
      );
      this.audit?.logExecutionResumed(request, {
        executionId,
        resumedBy: result.resumedBy,
        channel,
      });
      return result;
    } catch (error) {
      this.audit?.logExecutionResumed(request, { executionId, channel, error, claimReleased });
      throw error;
    }
  }

  public async resumeWorkflowExecutionExternallyViaGet(
    params: ExternalResumeViaGetParams & { request: KibanaRequest }
  ): Promise<ResumeWorkflowExecutionResponseDto> {
    const { request, ...resumeParams } = params;
    try {
      const result = await resumeWorkflowExecutionExternallyViaGet(
        this.workflowsService,
        resumeParams
      );
      this.audit?.logExecutionResumed(request, {
        executionId: resumeParams.executionId,
        resumedBy: result.resumedBy,
        channel: 'external',
      });
      return result;
    } catch (error) {
      this.audit?.logExecutionResumed(request, {
        executionId: resumeParams.executionId,
        channel: 'external',
        error,
      });
      throw error;
    }
  }

  public async resumeWorkflowExecutionExternallyWithInput(
    params: ExternalResumeWorkflowExecutionWithInputParams & { request: KibanaRequest }
  ): Promise<ResumeWorkflowExecutionResponseDto> {
    const { request, ...resumeParams } = params;
    try {
      const result = await resumeWorkflowExecutionExternallyWithInput(
        this.workflowsService,
        resumeParams
      );
      this.audit?.logExecutionResumed(request, {
        executionId: resumeParams.executionId,
        resumedBy: result.resumedBy,
        channel: 'external',
      });
      return result;
    } catch (error) {
      this.audit?.logExecutionResumed(request, {
        executionId: resumeParams.executionId,
        channel: 'external',
        error,
      });
      throw error;
    }
  }

  public async getExternalResumeFormDefinition(
    params: ExternalResumeFormParams
  ): Promise<WorkflowFormDefinition> {
    return getExternalResumeFormDefinition(this.workflowsService, params);
  }

  public async submitExternalResumeForm(
    params: ExternalResumeFormSubmitParams & { request: KibanaRequest }
  ): Promise<ExternalResumeFormSubmitResult> {
    const { request, ...submitParams } = params;
    try {
      const result = await submitExternalResumeForm(this.workflowsService, submitParams);
      // An invalid form resumes nothing, so only a resume is audited.
      if (result.status === 'submitted') {
        this.audit?.logExecutionResumed(request, {
          executionId: submitParams.executionId,
          resumedBy: result.resumed.resumedBy,
          channel: 'external',
        });
      }
      return result;
    } catch (error) {
      this.audit?.logExecutionResumed(request, {
        executionId: submitParams.executionId,
        channel: 'external',
        error,
      });
      throw error;
    }
  }

  public async getWorkflowStats(
    spaceId: string,
    options: {
      includeExecutionStats?: boolean;
      includeManagedExecutionStats?: boolean;
      request: KibanaRequest;
    }
  ) {
    const access = await this.workflowsService.getAccessControl();
    return this.workflowsService.getWorkflowStats(spaceId, {
      ...options,
      accessControlFilter: await access.readFilter(options?.request),
      ...(options?.includeExecutionStats
        ? { executionAccessFilter: await access.executionFilter(spaceId, options.request) }
        : {}),
    });
  }

  public async getWorkflowAggs(
    fields: string[] = [],
    spaceId: string,
    options: GetWorkflowAggsOptions & { request: KibanaRequest }
  ) {
    const access = await this.workflowsService.getAccessControl();
    return this.workflowsService.getWorkflowAggs(fields, spaceId, {
      ...options,
      accessControlFilter: await access.readFilter(options?.request),
    });
  }

  public async getAvailableConnectors(
    spaceId: string,
    request: KibanaRequest
  ): Promise<GetAvailableConnectorsResponse> {
    return this.workflowsService.getAvailableConnectors(spaceId, request);
  }

  public async getRegisteredTriggers(): Promise<ServerTriggerDefinition[]> {
    return this.workflowsService.getRegisteredCustomTriggerDefinitions();
  }

  /** Trigger schema options from `workflowsManagement.forms.enabled`. */
  public getTriggerSchemaOptions(): TriggerSchemaOptions {
    return this.workflowsService.getTriggerSchemaOptions();
  }

  public async getWorkflowJsonSchema(
    { loose }: { loose: boolean },
    spaceId: string,
    request: KibanaRequest
  ): Promise<z.core.JSONSchema.JSONSchema | null> {
    const zodSchema = await this.workflowsService.getWorkflowZodSchema(
      { loose: false },
      spaceId,
      request
    );
    return getWorkflowJsonSchema(zodSchema);
  }

  /**
   * Backs `POST /api/workflows/validate`, which reports and does not gate. Set `isManaged` only
   * for the stored YAML of a managed workflow; the route never sets it. Set both include flags to
   * false to apply only the checks that saving enforces.
   */
  public async validateWorkflow(
    yaml: string,
    spaceId: string,
    request: KibanaRequest,
    {
      isManaged = false,
      includeVariableRules = true,
      includeEsqlRules = true,
    }: { isManaged?: boolean; includeVariableRules?: boolean; includeEsqlRules?: boolean } = {}
  ): Promise<ValidateWorkflowResponseDto> {
    return this.workflowsService.validateWorkflow(yaml, spaceId, request, {
      includeVariableRules,
      includeEsqlRules,
      isManaged,
    });
  }

  private isStepExecution(params: StepLogsParams | ExecutionLogsParams): params is StepLogsParams {
    return 'stepExecutionId' in params && params.stepExecutionId != null;
  }
}

const waitMs = (durationMs: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, durationMs));

/**
 * Builds a `WorkflowValidationError` from a failed validation result, formatting
 * each error diagnostic into a location-annotated message.
 *
 * When the workflow fails *schema* validation, `validation.parsedWorkflow` is
 * absent (nothing typed to resolve step names against), so we fall back to an
 * unvalidated raw-YAML parse purely to recover the step/branch `name`s. This is
 * best-effort: if even the raw parse fails, the formatter degrades to numbered
 * labels (`step #1 › step #2`).
 */
function buildWorkflowValidationError(
  validation: ValidateWorkflowResponseDto,
  yaml: string
): WorkflowValidationError {
  let stepsForNaming: Pick<WorkflowYaml, 'steps'> | undefined = validation.parsedWorkflow;
  if (!stepsForNaming) {
    const rawParse = parseYamlToJSONWithoutValidation(yaml);
    if (rawParse.success) {
      stepsForNaming = rawParse.json as Pick<WorkflowYaml, 'steps'>;
    }
  }

  const errorMessages = validation.diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => formatWorkflowDiagnostic(d, stepsForNaming));

  return new WorkflowValidationError('Workflow validation failed', errorMessages);
}
