/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ActionsClient, IUnsecuredActionsClient } from '@kbn/actions-plugin/server';
import type {
  CoreSetup,
  CoreStart,
  ElasticsearchClient,
  KibanaRequest,
  Logger,
} from '@kbn/core/server';
import type { ExecutionCredentialClientContract } from '@kbn/task-manager-plugin/server';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type {
  CreateWorkflowCommand,
  EsWorkflow,
  EsWorkflowStepExecution,
  ExecutionIdentityFilters,
  ExecutionStatus,
  ExecutionType,
  TriggerSchemaOptions,
  UpdatedWorkflowResponseDto,
  UpdateWorkflowCommand,
  ValidateWorkflowResponseDto,
  WorkflowAggsDto,
  WorkflowDetailDto,
  WorkflowExecutionCollapseField,
  WorkflowExecutionDto,
  WorkflowExecutionListDto,
  WorkflowExecutionSortField,
  WorkflowExecutionSortOrder,
  WorkflowListDto,
  WorkflowStatsDto,
} from '@kbn/workflows';
import { computeRetryDelayMs } from '@kbn/workflows';
import { WORKFLOWS_FORMS_ENABLED_SETTING_ID } from '@kbn/workflows/common/constants';
import { WorkflowNotFoundError } from '@kbn/workflows/common/errors';
import type { ManagedWorkflowId } from '@kbn/workflows/managed';
import type { ManagedFilter } from '@kbn/workflows/server';
import type {
  ExecuteManagedWorkflowOptions,
  GetManagedWorkflowStatusOptions,
  ManagedWorkflowInstallManyResult,
  ManagedWorkflowInstanceState,
  ManagedWorkflowOperationOptions,
  ManagedWorkflowServiceInstallManyItem,
  ManagedWorkflowServiceInstallOptions,
  ManagedWorkflowStatusReport,
} from '@kbn/workflows/server/types';
import type {
  ChildWorkflowExecutionItem,
  GetAvailableConnectorsResponse,
  WorkflowPartialDetailDto,
} from '@kbn/workflows/types/v1';
import type {
  LogSearchResult,
  WorkflowExecutionsDataClient,
  WorkflowsExecutionEnginePluginStart,
} from '@kbn/workflows-execution-engine/server';
import type {
  ExecutionLogsParams,
  StepLogsParams,
} from '@kbn/workflows-execution-engine/server/workflow_event_logger/types';
import type {
  ServerTriggerDefinition,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import type { z } from '@kbn/zod/v4';

import type { GetExecutionStepExecutionsResult } from './lib/get_execution_step_executions';
import type { StepExecutionListResult } from './lib/search_step_executions';

import { WorkflowManagementAuditLog } from './routes/utils/workflow_audit_logging';
import type {
  DeleteWorkflowsResponse,
  GetExecutionStepExecutionsParams,
  GetStepExecutionParams,
  GetWorkflowAggsOptions,
  GetWorkflowsParams,
  SearchStepExecutionsParams,
} from './workflows_management_api';

import type { WorkflowFormStatus, WorkflowFormUsageReason } from '../../common/forms';
import type {
  RestoreWorkflowVersionResponseDto,
  WorkflowChangesHistoryResponse,
} from '../../common/lib/workflow_change_history/types';
import type { WorkflowLookupItem } from '../../common/lib/workflow_dependents/types';
import { isLicenseValid } from '../availability/is_license_valid';
import type { WorkflowFormObjectRef } from '../forms/form_secret';
import type { WorkflowFormDto } from '../forms/types';
import type { WorkflowFormsClient } from '../forms/workflow_forms_client';
import type {
  WorkflowFormsService,
  WorkflowFormsServiceStart,
} from '../forms/workflow_forms_service';
import { getFormUsageReasons } from '../lib/get_form_usage_reasons';
import type { FormUsageAttributes } from '../lib/get_form_usage_reasons';
import { getAuthenticatedUser } from '../lib/get_user';
import { getHistoryForWorkflow } from '../lib/get_workflow_change_history';
import { getWorkflowFormStatus } from '../lib/get_workflow_form_status';
import {
  MANAGED_INSTALL_MAX_RETRIES,
  MANAGED_INSTALL_RETRY_DELAY,
  waitUnlessAborted,
} from '../lib/managed_install_retry';
import { resolveWorkflowForm } from '../lib/resolve_workflow_form';
import type { ResolveWorkflowFormResult } from '../lib/resolve_workflow_form';
import { isTransientEsError } from '../lib/transient_es_errors';
import {
  type ManagedInstallReadinessResult,
  waitForManagedWorkflowInstallReadiness,
} from '../lib/wait_for_managed_workflow_install_readiness';
import { WorkflowsElasticsearchUnavailableError } from '../lib/workflows_elasticsearch_unavailable_error';
import { ManagedWorkflowsService } from '../services/managed_workflows_service';
import type { HitlStepClaim } from '../services/mark_step_as_responded_updater';
import type { WorkflowAccessControlService } from '../services/workflow_access_control';
import { WorkflowChangeHistoryService } from '../services/workflow_change_history_service';
import {
  type BulkCreateWorkflowsResult,
  type CreateWorkflowOptions,
  WorkflowCrudService,
  type WorkflowSaveVisibility,
} from '../services/workflow_crud_service';
import type {
  DescendantExecutionStatusCountsParams,
  WorkflowExecutionStatusCounts,
  WorkflowExecutionStatusCountsParams,
  WorkflowExecutionStatusItem,
} from '../services/workflow_execution_query_service';
import { WorkflowExecutionQueryService } from '../services/workflow_execution_query_service';
import { WorkflowSearchService } from '../services/workflow_search_service';
import { WorkflowValidationService } from '../services/workflow_validation_service';
import {
  createStorage,
  type WorkflowProperties,
  type WorkflowStorage,
} from '../storage/workflow_storage';
import { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';
import type { WorkflowsServerPluginSetupDeps, WorkflowsServerPluginStartDeps } from '../types';

export interface SearchExecutionsViewParams extends ExecutionIdentityFilters {
  request?: KibanaRequest;
  accessControlFilter?: estypes.QueryDslQueryContainer;
  query?: estypes.QueryDslQueryContainer;
  statuses?: ExecutionStatus[];
  executionTypes?: ExecutionType[];
  executedBy?: string[];
  concurrencyGroupKey?: string;
  startedAfter?: string;
  startedBefore?: string;
  finishedAfter?: string;
  finishedBefore?: string;
  /** Use `workflowId` for single-page latest-per-workflow lookups. `total` counts executions before collapse. */
  collapse?: WorkflowExecutionCollapseField | 'workflowId';
  sortField?: string;
  sortOrder?: WorkflowExecutionSortOrder;
  page?: number;
  size?: number;
  trackTotalHits?: boolean;
  includeManagedExecutions?: boolean;
}

export interface SearchWorkflowExecutionsParams extends ExecutionIdentityFilters {
  request?: KibanaRequest;
  accessControlFilter?: estypes.QueryDslQueryContainer;
  workflowId?: string;
  /** History identity of the current workflow document. Operational reads leave this unset and filter on `workflowId`. */
  workflowUid?: string;
  statuses?: ExecutionStatus[];
  executionTypes?: ExecutionType[];
  executedBy?: string[];
  runName?: string;
  concurrencyGroupKey?: string;
  omitStepRuns?: boolean;
  finishedAfter?: string;
  finishedBefore?: string;
  collapse?: WorkflowExecutionCollapseField;
  sortField?: WorkflowExecutionSortField;
  sortOrder?: WorkflowExecutionSortOrder;
  page?: number;
  size?: number;
  /** Datemath lower bound for filtering by startedAt. */
  startedAfter?: string;
  /** Datemath upper bound for filtering by startedAt. */
  startedBefore?: string;
  /** Opaque `search_after` sort values from a prior page. */
  searchAfter?: estypes.FieldValue[];
  /** Leaves out managed executions, for callers without the managed execution read privilege. */
  excludeManagedExecutions?: boolean;
}

export class WorkflowsService {
  // The following attributes require `ensureInitialized` to be called before use
  private coreStart!: CoreStart;
  private pluginsStart!: WorkflowsServerPluginStartDeps;
  private workflowsExecutionEngine!: WorkflowsExecutionEnginePluginStart;
  private workflowsExtensions!: WorkflowsExtensionsServerPluginStart;
  private workflowStorage!: WorkflowStorage;
  private taskScheduler!: WorkflowTaskScheduler;
  private esClient!: ElasticsearchClient;
  private workflowExecutionsDataClient!: WorkflowExecutionsDataClient;
  private validationService!: WorkflowValidationService;
  private executionQueryService!: WorkflowExecutionQueryService;
  private searchService!: WorkflowSearchService;
  private crudService!: WorkflowCrudService;
  private forms?: WorkflowFormsServiceStart;
  private managedWorkflowsService!: ManagedWorkflowsService;
  private readonly changeHistoryService: WorkflowChangeHistoryService;
  private getActionsClient!: () => Promise<IUnsecuredActionsClient>;
  private getActionsClientWithRequest!: (
    request: KibanaRequest
  ) => Promise<PublicMethodsOf<ActionsClient>>;

  private readonly initPromise: Promise<void>;
  /** One-shot stop signal; replaced on start so abort can fire again next lifecycle. */
  private stopController = new AbortController();
  private onPrivateVisibilityCleanup?: (
    id: string,
    spaceId: string,
    request: KibanaRequest
  ) => Promise<void>;

  public setPrivateVisibilityCleanup(
    cleanup?: (id: string, spaceId: string, request: KibanaRequest) => Promise<void>
  ): void {
    this.onPrivateVisibilityCleanup = cleanup;
    this.crudService?.setPrivateVisibilityCleanup(cleanup);
  }

  constructor(
    public readonly core: CoreSetup<WorkflowsServerPluginStartDeps>,
    public readonly plugins: WorkflowsServerPluginSetupDeps,
    private readonly logger: Logger,
    public readonly kibanaVersion: string,
    /** Set up by the plugin. Without it, workflows have no forms. */
    private readonly formsService?: WorkflowFormsService,
    public readonly runAsModesEnabled = false,
    private readonly ownerCredentials?: ExecutionCredentialClientContract
  ) {
    this.changeHistoryService = new WorkflowChangeHistoryService(logger, kibanaVersion);
    this.initPromise = this.initialize(core);
  }

  public setStopping(stopping: boolean): void {
    if (stopping) {
      this.stopController.abort();
      return;
    }
    this.stopController = new AbortController();
  }

  private async ensureInitialized(): Promise<void> {
    await this.initPromise;
  }

  /**
   * Waits until Elasticsearch is available (and pingable) or Kibana is stopping.
   * Never throws for expected teardown / ES unavailability.
   */
  private async ensureManagedInstallReady(
    operation: string
  ): Promise<ManagedInstallReadinessResult> {
    const readiness = await waitForManagedWorkflowInstallReadiness({
      core$: this.core.status.core$,
      esClient: { ping: () => this.esClient.ping() },
      signal: this.stopController.signal,
      operation,
      logger: this.logger,
    });

    if (!readiness.ready) {
      this.logger.warn(`Workflows Management: skipping managed ${operation} (${readiness.reason})`);
    }

    return readiness;
  }

  private async initializeChangeHistoryService(coreStart: CoreStart): Promise<void> {
    if (coreStart.security) {
      await this.changeHistoryService.initialize({
        elasticsearchClient: coreStart.elasticsearch.client.asInternalUser,
        authService: coreStart.security.authc,
        userProfileService: coreStart.userProfile,
      });
      return;
    }

    this.logger.warn('Workflows Management: workflow change history is not initialized');
  }

  private async initialize(core: CoreSetup<WorkflowsServerPluginStartDeps>) {
    const [coreStart, pluginsStart] = await core.getStartServices();
    this.coreStart = coreStart;
    this.pluginsStart = pluginsStart;
    this.esClient = coreStart.elasticsearch.client.asInternalUser;
    this.taskScheduler = new WorkflowTaskScheduler(this.logger, pluginsStart.taskManager);

    this.workflowStorage = createStorage({
      logger: this.logger,
      esClient: this.esClient,
    });

    this.workflowsExecutionEngine = pluginsStart.workflowsExecutionEngine;
    this.workflowsExtensions = pluginsStart.workflowsExtensions;

    this.getActionsClient = async () => pluginsStart.actions.getUnsecuredActionsClient();
    this.getActionsClientWithRequest = (request: KibanaRequest) =>
      pluginsStart.actions.getActionsClientWithRequest(request);

    this.validationService = new WorkflowValidationService({
      workflowsExtensions: this.workflowsExtensions,
      getActionsClient: this.getActionsClient,
      getActionsClientWithRequest: this.getActionsClientWithRequest,
      getCoreStart: () => this.coreStart,
      licensing: pluginsStart.licensing,
      logger: this.logger,
      getWorkflowsForOutputs: async (ids, spaceId, request) => {
        const access = await this.getAccessControl();
        return this.crudService.getWorkflowsSourceByIds(ids, spaceId, ['name', 'definition'], {
          accessControlFilter: await access.readFilter(request),
        });
      },
      formsEnabled: this.formsService !== undefined,
      secretsEnabled: this.plugins.secrets !== undefined,
      runAsModesEnabled: this.runAsModesEnabled,
    });

    const { workflowExecutionsDataClient, stepExecutionsDataClient, executionsIoDataClient } =
      this.workflowsExecutionEngine.__internalStorage;
    this.workflowExecutionsDataClient = workflowExecutionsDataClient;

    this.executionQueryService = new WorkflowExecutionQueryService({
      logger: this.logger,
      esClient: this.esClient,
      workflowExecutionsDataClient: this.workflowExecutionsDataClient,
      stepExecutionsDataClient,
      executionsIoDataClient,
      workflowEventLoggerService: this.workflowsExecutionEngine.workflowEventLoggerService,
    });

    this.searchService = new WorkflowSearchService({
      logger: this.logger,
      workflowStorage: this.workflowStorage,
      esClient: this.esClient,
      workflowExecutionsDataClient: this.workflowExecutionsDataClient,
      userProfile: coreStart.userProfile,
    });

    await this.initializeChangeHistoryService(coreStart);

    this.forms = this.formsService?.start({
      core: coreStart,
      encryptedSavedObjects: pluginsStart.encryptedSavedObjects,
      authz: pluginsStart.security?.authz,
      getSpaceId: (request) => request.spaceId,
      assertWorkflowAccess: async ({ workflowId, spaceId }, operation, request) => {
        const workflow = await this.getWorkflow(workflowId, spaceId);
        if (!workflow) throw new WorkflowNotFoundError(workflowId);
        await (await this.getAccessControl()).assertAccess(workflow, operation, request);
      },
      audit: new WorkflowManagementAuditLog({ service: this }),
      logger: this.logger.get('forms'),
      getFormStatus: (form, spaceId) => this.getWorkflowFormStatus(form, spaceId),
    });

    this.crudService = new WorkflowCrudService({
      runAsModesEnabled: this.runAsModesEnabled,
      ownerCredentials: this.ownerCredentials,
      authz: this.pluginsStart.security?.authz,
      getSpaceId: (request) => request.spaceId,
      getServiceAccountBindings: () => this.workflowsExecutionEngine.serviceAccountBindings,
      logger: this.logger,
      workflowStorage: this.workflowStorage,
      getSecurity: () => this.coreStart.security,
      workflowsExtensions: this.workflowsExtensions,
      getTaskScheduler: () => this.taskScheduler,
      executionQueryService: this.executionQueryService,
      validationService: this.validationService,
      getCoreStart: () => this.coreStart,
      changeHistoryService: this.changeHistoryService,
      workflowExecutionsDataClient: this.workflowExecutionsDataClient,
      stepExecutionsDataClient,
      formsSystemClient: this.forms?.getSystemClient(),
      onPrivateVisibilityCleanup: this.onPrivateVisibilityCleanup,
      secretsEnabled: this.plugins.secrets !== undefined,
    });

    this.managedWorkflowsService = new ManagedWorkflowsService({
      crudService: this.crudService,
      workflowsExecutionEngine: this.workflowsExecutionEngine,
      logger: this.logger,
      isStopping: () => this.stopController.signal.aborted,
      audit: new WorkflowManagementAuditLog({ service: this }),
    });
  }

  public async getWorkflowsExecutionEngine(): Promise<WorkflowsExecutionEnginePluginStart> {
    await this.ensureInitialized();
    return this.workflowsExecutionEngine;
  }

  public async getWorkflowsExtensions(): Promise<WorkflowsExtensionsServerPluginStart> {
    await this.ensureInitialized();
    return this.workflowsExtensions;
  }

  public async getCoreStart(): Promise<CoreStart> {
    await this.ensureInitialized();
    return this.coreStart;
  }

  public async getPluginsStart(): Promise<WorkflowsServerPluginStartDeps> {
    await this.ensureInitialized();
    return this.pluginsStart;
  }

  /** Form operations for one request. Checks the caller's privileges and the workflow ACL. */
  public async getFormsClient(request: KibanaRequest): Promise<WorkflowFormsClient> {
    await this.ensureInitialized();
    if (!this.forms) throw new Error('Workflow forms are not set up');
    return this.forms.getClient({ request });
  }

  /** Returns the workflow behind a form URL, or why the form must not run. */
  public async resolveWorkflowForm(
    form: WorkflowFormObjectRef,
    secret: string
  ): Promise<ResolveWorkflowFormResult> {
    await this.ensureInitialized();
    if (!this.forms) throw new Error('Workflow forms are not set up');
    return resolveWorkflowForm(
      {
        getWorkflowSource: (id, workflowSpaceId) =>
          this.crudService.getWorkflowDocumentSource(id, workflowSpaceId, { includeGlobal: false }),
        formsSystemClient: this.forms.getSystemClient(),
        serviceAccountBindings: this.workflowsExecutionEngine.serviceAccountBindings,
      },
      { form, secret }
    );
  }

  /** Lists every reason a form does not serve. The caller must have read the form already. */
  public async getWorkflowFormStatus(
    form: WorkflowFormDto,
    spaceId: string
  ): Promise<WorkflowFormStatus> {
    await this.ensureInitialized();
    if (!this.forms) throw new Error('Workflow forms are not set up');
    const { canEncrypt } = this.forms;
    const workflow = await this.crudService.getWorkflowDocumentSource(form.workflowId, spaceId, {
      includeGlobal: false,
    });
    if (!workflow) throw new WorkflowNotFoundError(form.workflowId);
    return getWorkflowFormStatus(
      {
        areFormsEnabled: () => this.areFormsEnabled(),
        canEncrypt,
        serviceAccountBindings: this.workflowsExecutionEngine.serviceAccountBindings,
      },
      { form, workflow, spaceId }
    );
  }

  /**
   * Builds the per-form check of the usage task. It needs no request. The forms setting and the
   * license hold for every form, so it reads them once.
   */
  public async createFormUsageCheck({
    isWorkflowsOffered,
  }: {
    isWorkflowsOffered: boolean;
  }): Promise<(form: FormUsageAttributes, spaceId: string) => Promise<WorkflowFormUsageReason[]>> {
    await this.ensureInitialized();
    if (!this.forms) throw new Error('Workflow forms are not set up');
    const [formsEnabled, license] = await Promise.all([
      this.areFormsEnabled(),
      this.pluginsStart.licensing.getLicense(),
    ]);
    const deps = {
      getWorkflowSource: (id: string, workflowSpaceId: string) =>
        this.crudService.getWorkflowDocumentSource(id, workflowSpaceId, { includeGlobal: false }),
      isWorkflowsAvailable: isWorkflowsOffered && license.isAvailable && isLicenseValid(license),
      areFormsEnabled: async () => formsEnabled,
      canEncrypt: this.forms.canEncrypt,
      serviceAccountBindings: this.workflowsExecutionEngine.serviceAccountBindings,
    };
    return (form, spaceId) => getFormUsageReasons(deps, { form, spaceId });
  }

  /** Reads the global form kill switch. Read on every form request, so it needs no restart. */
  public async areFormsEnabled(): Promise<boolean> {
    await this.ensureInitialized();
    const client = this.coreStart.savedObjects.getUnsafeInternalClient();
    return this.coreStart.uiSettings
      .globalAsScopedToClient(client)
      .get<boolean>(WORKFLOWS_FORMS_ENABLED_SETTING_ID);
  }

  public async getAccessControl(): Promise<WorkflowAccessControlService> {
    await this.ensureInitialized();
    return this.crudService.access;
  }

  public async getSavedWorkflowRunAs(id: string, spaceId: string): Promise<string | undefined> {
    await this.ensureInitialized();
    return this.crudService.getSavedWorkflowRunAs(id, spaceId);
  }

  public async repairRunAs(id: string, spaceId: string, request: KibanaRequest): Promise<void> {
    await this.ensureInitialized();
    return this.crudService.repairRunAs(id, spaceId, request);
  }

  public async getWorkflow(
    id: string,
    spaceId: string,
    options?: { includeDeleted?: boolean; runAsStatusFor?: KibanaRequest }
  ): Promise<WorkflowDetailDto | null> {
    await this.ensureInitialized();
    return this.crudService.getWorkflow(id, spaceId, options);
  }

  public async getDefinitionToStore(
    yaml: string,
    workflow: { id: string; enabled: boolean; managed: boolean },
    spaceId: string,
    request: KibanaRequest
  ): Promise<EsWorkflow['definition'] | null> {
    await this.ensureInitialized();
    return this.crudService.getDefinitionToStore(yaml, workflow, spaceId, request);
  }

  public async getHistoryForWorkflow(
    id: string,
    spaceId: string,
    options?: { page?: number; perPage?: number }
  ): Promise<WorkflowChangesHistoryResponse> {
    await this.ensureInitialized();
    return getHistoryForWorkflow(
      {
        changeHistoryService: this.changeHistoryService,
        getWorkflowSource: (workflowId, sid) =>
          this.crudService.getWorkflowDocumentSource(workflowId, sid, {
            includeGlobal: true,
            includeDeleted: true,
          }),
      },
      { workflowId: id, spaceId, ...options }
    );
  }

  public async getWorkflowsByIds(
    ids: string[],
    spaceId: string,
    options?: { includeDeleted?: boolean }
  ): Promise<WorkflowDetailDto[]> {
    await this.ensureInitialized();
    return this.crudService.getWorkflowsByIds(ids, spaceId, options);
  }

  public async findExistingWorkflowIds(ids: string[]): Promise<string[]> {
    await this.ensureInitialized();
    return this.crudService.findExistingWorkflowIds(ids);
  }

  public async getWorkflowsSourceByIds(
    ids: string[],
    spaceId: string,
    source?: string[],
    options?: {
      includeDeleted?: boolean;
      accessControlFilter?: estypes.QueryDslQueryContainer;
      managedFilter?: ManagedFilter;
      allowPartialResults?: boolean;
    }
  ): Promise<WorkflowPartialDetailDto[]> {
    await this.ensureInitialized();
    return this.crudService.getWorkflowsSourceByIds(ids, spaceId, source, options);
  }

  public async getInstalledManagedWorkflowState(
    id: string,
    spaceId: string,
    pluginId: string
  ): Promise<ManagedWorkflowInstanceState | null> {
    await this.ensureInitialized();
    const source = await this.crudService.getWorkflowDocumentSource(id, spaceId);
    if (!source?.managed || source.managedBy !== pluginId) {
      return null;
    }
    return this.toManagedWorkflowInstanceState(id, source);
  }

  public async listInstalledManagedWorkflowStates(
    pluginId: string
  ): Promise<ManagedWorkflowInstanceState[]> {
    await this.ensureInitialized();
    const documents = await this.crudService.getManagedWorkflowDocumentsAllSpaces({ pluginId });
    return documents.map(({ id, source }) => this.toManagedWorkflowInstanceState(id, source));
  }

  private toManagedWorkflowInstanceState(
    id: string,
    source: WorkflowProperties
  ): ManagedWorkflowInstanceState {
    return {
      workflowId: id,
      spaceId: source.spaceId,
      definitionId: source.originManagedWorkflowId ?? null,
      templateValues: source.managedTemplateValues ?? null,
      documentVersion: source.version ?? null,
    };
  }

  public async createWorkflow(
    workflow: CreateWorkflowCommand,
    spaceId: string,
    request: KibanaRequest,
    options?: CreateWorkflowOptions
  ): Promise<WorkflowDetailDto> {
    await this.ensureInitialized();
    const created = await this.crudService.createWorkflow(workflow, spaceId, request, options);
    if (!this.runAsModesEnabled) return created;
    const access = await this.getAccessControl();
    return access.toDto(created, request, spaceId);
  }

  public async bulkCreateWorkflows(
    workflows: CreateWorkflowCommand[],
    spaceId: string,
    request: KibanaRequest,
    options?: { overwrite?: boolean }
  ): Promise<BulkCreateWorkflowsResult> {
    await this.ensureInitialized();
    return this.crudService.bulkCreateWorkflows(workflows, spaceId, request, options);
  }

  public async updateWorkflow(
    id: string,
    workflow: UpdateWorkflowCommand,
    spaceId: string,
    request: KibanaRequest,
    options: { isManaged: boolean }
  ): Promise<UpdatedWorkflowResponseDto & WorkflowSaveVisibility> {
    await this.ensureInitialized();
    return this.crudService.updateWorkflow(id, workflow, spaceId, request, options);
  }

  public async restoreWorkflowVersion(
    workflowId: string,
    eventId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<RestoreWorkflowVersionResponseDto & WorkflowSaveVisibility> {
    await this.ensureInitialized();
    return this.crudService.restoreWorkflowVersion(workflowId, eventId, spaceId, request);
  }

  public async deleteWorkflows(
    ids: string[],
    spaceId: string,
    options?: { force?: boolean; acknowledgeAclLoss?: boolean },
    request?: KibanaRequest
  ): Promise<DeleteWorkflowsResponse> {
    await this.ensureInitialized();
    return this.crudService.deleteWorkflows(ids, spaceId, options, request);
  }

  /**
   * Disables all enabled workflows. When `spaceId` is set, only workflows in that
   * space; otherwise across all spaces. Delegated to {@link WorkflowCrudService},
   * which sets `enabled: false`, patches YAML accordingly, and unschedules any
   * scheduled tasks.
   * Used when a user opts out of workflows by toggling the per-space UI setting
   * off, or when availability (license / config) requires a global bulk disable.
   */
  public async disableAllWorkflows(
    spaceId?: string,
    request?: KibanaRequest
  ): Promise<{
    total: number;
    disabled: number;
    failures: Array<{ id: string; error: string }>;
  }> {
    await this.ensureInitialized();
    return this.crudService.disableAllWorkflows(spaceId, request);
  }

  public async getWorkflowsSubscribedToTrigger(
    triggerId: string,
    spaceId: string
  ): Promise<WorkflowDetailDto[]> {
    await this.ensureInitialized();
    return this.searchService.getWorkflowsSubscribedToTrigger(triggerId, spaceId);
  }

  public async indexCalledWorkflowIds(ids: string[]): Promise<void> {
    await this.ensureInitialized();
    await this.crudService.indexCalledWorkflowIds(ids);
  }

  public async findWorkflowsCalling(
    workflowIds: string[],
    spaceId: string,
    options: {
      accessControlFilter?: estypes.QueryDslQueryContainer;
      includeUnindexed?: boolean;
      managedFilter?: ManagedFilter;
    }
  ): Promise<WorkflowLookupItem[]> {
    await this.ensureInitialized();
    return this.searchService.findWorkflowsCalling(workflowIds, spaceId, options);
  }

  public async getWorkflows(
    params: GetWorkflowsParams,
    spaceId: string,
    options?: {
      includeExecutionHistory?: boolean;
      includeManagedExecutionHistory?: boolean;
      request?: KibanaRequest;
      accessControlFilter?: estypes.QueryDslQueryContainer;
      executionAccessFilter?: estypes.QueryDslQueryContainer;
    }
  ): Promise<WorkflowListDto> {
    await this.ensureInitialized();
    return this.searchService.getWorkflows(params, spaceId, options);
  }

  public async getWorkflowStats(
    spaceId: string,
    options?: {
      includeExecutionStats?: boolean;
      includeManagedExecutionStats?: boolean;
      request?: KibanaRequest;
      accessControlFilter?: estypes.QueryDslQueryContainer;
      executionAccessFilter?: estypes.QueryDslQueryContainer;
    }
  ): Promise<WorkflowStatsDto> {
    await this.ensureInitialized();
    return this.searchService.getWorkflowStats(spaceId, options);
  }

  public async getWorkflowAggs(
    fields: string[],
    spaceId: string,
    options?: GetWorkflowAggsOptions
  ): Promise<WorkflowAggsDto> {
    await this.ensureInitialized();
    return options
      ? this.searchService.getWorkflowAggs(fields, spaceId, options)
      : this.searchService.getWorkflowAggs(fields, spaceId);
  }

  public async getWorkflowExecution(
    executionId: string,
    spaceId: string,
    options?: { includeInput?: boolean; includeOutput?: boolean; omitStepExecutions?: boolean }
  ): Promise<WorkflowExecutionDto | null> {
    await this.ensureInitialized();
    return this.executionQueryService.getWorkflowExecution(executionId, spaceId, options);
  }

  public async getWorkflowExecutionStatuses(
    executionIds: string[],
    spaceId: string
  ): Promise<WorkflowExecutionStatusItem[]> {
    await this.ensureInitialized();
    return this.executionQueryService.getWorkflowExecutionStatuses(executionIds, spaceId);
  }

  public async getDescendantExecutionStatusCounts(
    params: DescendantExecutionStatusCountsParams,
    spaceId: string
  ): Promise<WorkflowExecutionStatusCounts> {
    await this.ensureInitialized();
    return this.executionQueryService.getDescendantExecutionStatusCounts(params, spaceId);
  }

  public async getChildWorkflowExecutions(
    parentExecutionId: string,
    spaceId: string
  ): Promise<ChildWorkflowExecutionItem[]> {
    await this.ensureInitialized();
    return this.executionQueryService.getChildWorkflowExecutions(parentExecutionId, spaceId);
  }

  public async getExecutionStepExecutions(
    params: GetExecutionStepExecutionsParams,
    spaceId: string
  ): Promise<GetExecutionStepExecutionsResult> {
    await this.ensureInitialized();
    return this.executionQueryService.getExecutionStepExecutions(params, spaceId);
  }

  public async getWorkflowExecutions(
    params: SearchWorkflowExecutionsParams,
    spaceId: string
  ): Promise<WorkflowExecutionListDto> {
    await this.ensureInitialized();
    return this.executionQueryService.getWorkflowExecutions(params, spaceId);
  }

  public async getWorkflowExecutionStatusCounts(
    params: WorkflowExecutionStatusCountsParams,
    spaceId: string
  ): Promise<WorkflowExecutionStatusCounts> {
    await this.ensureInitialized();
    return this.executionQueryService.getWorkflowExecutionStatusCounts(params, spaceId);
  }

  public async searchExecutionsView(
    params: SearchExecutionsViewParams,
    spaceId: string
  ): Promise<WorkflowExecutionListDto> {
    await this.ensureInitialized();
    return this.executionQueryService.searchExecutionsView(params, spaceId);
  }

  public async markStepAsResponded(
    stepExecutionId: string,
    executionId: string,
    request: KibanaRequest,
    channel: string | undefined,
    spaceId: string,
    options?: { refreshImmediately?: boolean }
  ): Promise<HitlStepClaim | null> {
    await this.ensureInitialized();
    // Resolve responder identity server-side so callers cannot spoof audit metadata.
    const respondedBy = getAuthenticatedUser(request, this.coreStart?.security);
    return this.executionQueryService.markStepAsResponded(
      stepExecutionId,
      executionId,
      { respondedBy, respondedAt: new Date().toISOString(), channel },
      spaceId,
      options
    );
  }

  public async claimHitlStepForExternalResume(
    stepExecutionId: string,
    executionId: string,
    respondedBy: string,
    spaceId: string
  ): Promise<HitlStepClaim | null> {
    await this.ensureInitialized();
    return this.executionQueryService.markStepAsResponded(
      stepExecutionId,
      executionId,
      { respondedBy, respondedAt: new Date().toISOString(), channel: 'external' },
      spaceId
    );
  }

  /** Releases a step claim whose resume was not applied, and returns whether it was released. */
  public async releaseHitlStepClaim(
    stepExecutionId: string,
    claim: HitlStepClaim,
    spaceId: string
  ): Promise<boolean> {
    await this.ensureInitialized();
    return this.executionQueryService.releaseHitlStepClaim(stepExecutionId, claim, spaceId);
  }

  public async getWaitingStepExecutionId(
    executionId: string,
    spaceId: string
  ): Promise<string | null> {
    await this.ensureInitialized();
    return this.executionQueryService.getWaitingStepExecutionId(executionId, spaceId);
  }

  public async getStepExecutions(params: GetStepExecutionParams, spaceId: string) {
    await this.ensureInitialized();
    return this.executionQueryService.getStepExecutions(params, spaceId);
  }

  public async searchStepExecutions(
    params: SearchStepExecutionsParams,
    spaceId: string
  ): Promise<StepExecutionListResult> {
    await this.ensureInitialized();
    return this.executionQueryService.searchStepExecutions(params, spaceId);
  }

  public async getExecutionLogs(params: ExecutionLogsParams): Promise<LogSearchResult> {
    await this.ensureInitialized();
    return this.executionQueryService.getExecutionLogs(params);
  }

  public async getStepLogs(params: StepLogsParams): Promise<LogSearchResult> {
    await this.ensureInitialized();
    return this.executionQueryService.getStepLogs(params);
  }

  public async getStepExecution(
    params: GetStepExecutionParams,
    spaceId: string
  ): Promise<EsWorkflowStepExecution | null> {
    await this.ensureInitialized();
    return this.executionQueryService.getStepExecution(params, spaceId);
  }

  public async getAvailableConnectors(
    spaceId: string,
    request: KibanaRequest
  ): Promise<GetAvailableConnectorsResponse> {
    await this.ensureInitialized();
    return this.validationService.getAvailableConnectors(spaceId, request);
  }

  public getTriggerSchemaOptions(): TriggerSchemaOptions {
    return { includeFormTrigger: this.formsService !== undefined };
  }

  public async getRegisteredCustomTriggerDefinitions(): Promise<ServerTriggerDefinition[]> {
    await this.ensureInitialized();
    return this.validationService.getRegisteredCustomTriggerDefinitions();
  }

  public async validateWorkflow(
    yaml: string,
    spaceId: string,
    request: KibanaRequest,
    options: { includeVariableRules: boolean; includeEsqlRules: boolean; isManaged: boolean }
  ): Promise<ValidateWorkflowResponseDto> {
    await this.ensureInitialized();
    return this.validationService.validateWorkflow(yaml, spaceId, request, options);
  }

  public async getWorkflowZodSchema(
    options: { loose?: false },
    spaceId: string,
    request: KibanaRequest
  ): Promise<z.ZodType> {
    await this.ensureInitialized();
    return this.validationService.getWorkflowZodSchema(options, spaceId, request);
  }

  /** A plugin's startup pass: no request, before the plugin calls ready(). */
  private isStartupOperation(pluginId: string, request?: KibanaRequest): boolean {
    return !request && !this.managedWorkflowsService.isPluginReady(pluginId);
  }

  /**
   * Runs a managed install, ready() or orphan cleanup once the readiness gate passes. With
   * `retryTransientErrors`, meant for the startup pass, it runs again with backoff while it fails on
   * a transient Elasticsearch error, for about 15 s; otherwise it runs once, so a request does not
   * hang. A transient error that is not retried throws {@link WorkflowsElasticsearchUnavailableError}.
   * Resolves to `onSkipped()` when the gate skips it, such as when Kibana is stopping.
   */
  private async runManagedOperation<T>({
    operation,
    retryTransientErrors,
    run,
    onSkipped,
    getTransientError,
  }: {
    operation: string;
    retryTransientErrors: boolean;
    run: () => Promise<T>;
    onSkipped: () => T;
    /** A transient error inside a result that resolved, such as a workflow of a batch that failed. */
    getTransientError?: (result: T) => Error | undefined;
  }): Promise<T> {
    const maxRetries = retryTransientErrors ? MANAGED_INSTALL_MAX_RETRIES : 0;
    for (let retry = 0; ; retry++) {
      const readiness = await this.ensureManagedInstallReady(operation);
      if (!readiness.ready) {
        return onSkipped();
      }

      let transientError: Error | undefined;
      try {
        const result = await run();
        transientError = getTransientError?.(result);
        if (!transientError || retry >= maxRetries) {
          if (!transientError && retry > 0) {
            this.logger.info(
              `Workflows Management: managed ${operation} completed after ${retry + 1} attempts`
            );
          }
          return result;
        }
      } catch (error) {
        if (!(error instanceof Error) || !isTransientEsError(error)) {
          throw error;
        }
        if (retry >= maxRetries) {
          throw new WorkflowsElasticsearchUnavailableError(error);
        }
        transientError = error;
      }

      const delayMs = computeRetryDelayMs(MANAGED_INSTALL_RETRY_DELAY, retry);
      this.logger.warn(
        `Workflows Management: managed ${operation} failed on a transient Elasticsearch error ` +
          `(attempt ${retry + 1} of ${maxRetries + 1}), retrying in ${delayMs} ms: ${
            transientError.message
          }`
      );
      await waitUnlessAborted(delayMs, this.stopController.signal);
    }
  }

  /**
   * Install or update a managed workflow after ES readiness gating, retrying transient
   * Elasticsearch errors at startup (see {@link runManagedOperation}).
   * Best-effort: may no-op when Kibana is stopping or ES is not ready (resolve ≠ persisted).
   * A gated install marks the plugin install pass incomplete so ready() will not orphan-delete.
   */
  public async installManagedWorkflow(
    id: ManagedWorkflowId,
    options: ManagedWorkflowServiceInstallOptions,
    registeredPluginId: string,
    request?: KibanaRequest
  ): Promise<void> {
    await this.ensureInitialized();
    return this.runManagedOperation({
      operation: `install '${id}'`,
      retryTransientErrors: this.isStartupOperation(registeredPluginId, request),
      run: () =>
        this.managedWorkflowsService.installManagedWorkflow(
          id,
          options,
          registeredPluginId,
          request
        ),
      onSkipped: () => {
        this.managedWorkflowsService.markInstallIncomplete(registeredPluginId);
      },
    });
  }

  /**
   * Install or update static managed workflows with `_bulk`, after an ES readiness check for the
   * whole batch. At startup, when the batch fails or any of its workflows fails on a transient
   * Elasticsearch error, the whole batch runs again (see {@link runManagedOperation}); unchanged
   * workflows cost only its first read. Best-effort like {@link installManagedWorkflow}: a gated
   * batch resolves with no failures.
   */
  public async bulkInstallManagedWorkflows(
    items: readonly ManagedWorkflowServiceInstallManyItem[],
    registeredPluginId: string
  ): Promise<ManagedWorkflowInstallManyResult> {
    await this.ensureInitialized();
    return this.runManagedOperation({
      operation: `install of ${items.length} workflow(s) for plugin '${registeredPluginId}'`,
      retryTransientErrors: this.isStartupOperation(registeredPluginId),
      run: () =>
        this.managedWorkflowsService.bulkInstallManagedWorkflows(items, registeredPluginId),
      onSkipped: () => {
        this.managedWorkflowsService.markInstallIncomplete(registeredPluginId);
        return { failed: [] };
      },
      getTransientError: ({ failed }) =>
        failed.find(({ error }) => isTransientEsError(error))?.error,
    });
  }

  public async uninstallManagedWorkflow(
    id: ManagedWorkflowId,
    options: ManagedWorkflowOperationOptions,
    registeredPluginId: string,
    request?: KibanaRequest
  ): Promise<void> {
    await this.ensureInitialized();
    return this.managedWorkflowsService.uninstallManagedWorkflow(
      id,
      options,
      registeredPluginId,
      request
    );
  }

  public async disableManagedWorkflow(
    id: ManagedWorkflowId,
    options: ManagedWorkflowOperationOptions,
    registeredPluginId: string
  ): Promise<boolean> {
    await this.ensureInitialized();
    return this.managedWorkflowsService.disableManagedWorkflow(id, options, registeredPluginId);
  }

  public async getManagedWorkflowStatus(
    id: ManagedWorkflowId,
    options: GetManagedWorkflowStatusOptions,
    registeredPluginId: string
  ): Promise<ManagedWorkflowStatusReport> {
    await this.ensureInitialized();
    return this.managedWorkflowsService.getManagedWorkflowStatus(id, options, registeredPluginId);
  }

  public async executeManagedWorkflow(
    id: ManagedWorkflowId,
    request: KibanaRequest,
    options: ExecuteManagedWorkflowOptions,
    registeredPluginId: string
  ): Promise<string> {
    await this.ensureInitialized();
    return this.managedWorkflowsService.executeManagedWorkflow(
      id,
      request,
      options,
      registeredPluginId
    );
  }

  /**
   * Owner signal that static managed installs for this plugin are finished.
   * Best-effort: may no-op when Kibana is stopping or ES is not ready. When installs
   * were incomplete this boot, destructive orphan cleanup is skipped; dynamic auto
   * upgrades still run once this call has passed Elasticsearch readiness. Reconciliation runs
   * again on transient Elasticsearch errors like startup installs (see {@link runManagedOperation}).
   */
  public async pluginReady(pluginId: string): Promise<void> {
    await this.ensureInitialized();
    return this.runManagedOperation({
      operation: `ready() for plugin '${pluginId}'`,
      retryTransientErrors: this.isStartupOperation(pluginId),
      run: () => this.managedWorkflowsService.pluginReady(pluginId),
      onSkipped: () => undefined,
    });
  }

  /** Startup-only cleanup of orphans of unregistered owners, retried like startup installs. */
  public async cleanupUnregisteredOrphans(registeredOwnerPluginIds: string[]): Promise<void> {
    await this.ensureInitialized();
    return this.runManagedOperation({
      operation: 'global orphan cleanup',
      retryTransientErrors: true,
      run: () => this.managedWorkflowsService.cleanupUnregisteredOrphans(registeredOwnerPluginIds),
      onSkipped: () => undefined,
    });
  }
}
