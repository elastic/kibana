/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  CoreStart,
  ElasticsearchClient,
  KibanaRequest,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/logging';
import { schema } from '@kbn/config-schema';
import { i18n } from '@kbn/i18n';
import {
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_RECALL_RERANKER_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_RECALL_RERANKER_INFERENCE_ID_SETTING_ID,
} from '@kbn/management-settings-ids';
import { WorkflowsManagementOperationPrivileges } from '@kbn/workflows';
import { CONTEXT_ENGINE_FEEDBACK_LOOP_ENABLED_SETTING_ID } from '../common/constants';
import { apiPrivileges } from '../common/features';
import type {
  ContextEnginePluginSetup,
  ContextEnginePluginStart,
  ContextEngineSetupDependencies,
  ContextEngineStartDependencies,
  DeleteWorkflowsApi,
  ReadWorkflowsApi,
  GetAiIndexDataReadServiceParams,
} from './types';
import type { KiVerifierWorkflowRunner } from './ki_verification';
import { registerFeatures } from './features';
import { registerAiIndexRoutes } from './routes/ai_indices';
import { registerAiIndexExportRoute } from './routes/ai_index_export';
import { registerAutomationSuggestionRoutes } from './routes/automation_suggestions';
import { registerSessionEventsRoutes } from './routes/session_events';
import { registerRecallRoutes } from './routes/recall';
import { registerSessionMemoryRoutes } from './routes/session_memory';
import { registerSessionMemoryListRoute } from './routes/session_memory_list';
import { registerSignalRoutes } from './routes/signals';
import { registerSpendRoutes } from './routes/spend';
import { SpendService, createPriceCatalog, createWorkflowExecutionsSpendSource } from './spend';
import type {
  FeedbackAnalysisScheduleService,
  WorkflowEnablementApi,
} from './feedback_analysis/schedule';
import { createFeedbackAnalysisScheduleService } from './feedback_analysis/schedule';
import { createFeedbackAnalysisChangeHandler } from './feedback_analysis/change_handler';
import { createDreamingChangeHandler } from './dreaming/change_handler';
import type { DreamingScheduleService, DreamingWorkflowsApi } from './dreaming/schedule';
import { upgradeManagedWorkflows } from './dreaming/upgrade_managed_workflows';
import { createDreamingScheduleService } from './dreaming/schedule';
import { createPausedAutomationsChangeHandler } from './run_settings/paused_automations_change_handler';
import { createPausedSnapshotRecorder } from './run_settings/paused_snapshot';
import { createRunSettingsService, type RunSettingsService } from './run_settings/service';
import { registerRunSettingsRoutes } from './routes/run_settings';
import {
  createSourceAutomationsChangeHandler,
  type AutomationWorkflowsApi,
} from './automation_templates/source_automations';
import { AiIndexChangeNotifier } from './ai_indices/changes';
import { AiIndexDataReadService } from './ai_indices/data_read_service';
import { AiIndexService } from './ai_indices/service';
import { migrateLegacyAiIndices } from './ai_indices/migrate_legacy_index';
import { AiIndexRegistry } from './ai_indices/registry';
import { ImprovementsService } from './improvements/service';
import { installImprovementsIndexTemplate } from './improvements/storage';
import { createRecallReranker } from './recall/reranker';
import { createRecallService } from './recall/service';
import type { RecallClientDeps } from './recall_client/client';
import { createRecallClient } from './recall_client/client';
import { BackgroundWriteTracker } from './session_memory/background_write_tracker';
import { createSessionMemoryService } from './session_memory/service';
import { createSessionEventsService } from './session_events/service';
import type { SessionMemoryClientDeps } from './session_memory_client/client';
import { createSessionMemoryClient } from './session_memory_client/client';
import { SignalsService } from './signals/service';
import type { SignalsServiceApi } from './signals/service';
import { registerSignalGeneratorTaskDefinition, scheduleSignalGenerator } from './tasks';
import { createVerifyKiStepDefinition } from './step_types/verify_ki_step';
import { createVerifyKi } from './step_types/verify_ki';
import { registerStepDefinitions } from './step_types';
import { ContextEngineAnalyticsService, registerContextEngineUsageCollector } from './telemetry';
import { isContextEngineEnabledInSpace } from './utils/is_context_engine_enabled_in_space';
import { resolveSpaceId } from './utils/resolve_space_id';

/** Must match the `pluginId` on the managed workflow definition. */
const CONTEXT_ENGINE_WORKFLOW_OWNER = 'contextEngine';

const DEFAULT_PRICE_CATALOG_BASE_URL = 'https://cloud.elastic.co';

export class ContextEnginePlugin implements Plugin<
  ContextEnginePluginSetup,
  ContextEnginePluginStart,
  ContextEngineSetupDependencies,
  ContextEngineStartDependencies
> {
  private logger: Logger;
  private aiIndexService?: AiIndexService;
  private signalsService?: SignalsService;
  private createImprovementsService?: (
    esClient: ElasticsearchClient,
    spaceId: string
  ) => ImprovementsService;
  private createAiIndexDataReadService?: (
    params: GetAiIndexDataReadServiceParams
  ) => AiIndexDataReadService;
  private esClient?: ElasticsearchClient;
  private scheduleService?: FeedbackAnalysisScheduleService;
  private dreamingScheduleService?: DreamingScheduleService;
  private runSettingsService?: RunSettingsService;
  /** Captured at setup because the schedule service, built at start, enables workflows with it. */
  private workflowsManagement?: WorkflowEnablementApi;
  private isFeedbackLoopEnabled: () => Promise<boolean> = async () => false;
  private isGlobalMemoryEnabled: () => Promise<boolean> = async () => false;
  private readonly aiIndexRegistry = new AiIndexRegistry();
  private readonly aiIndexChanges: AiIndexChangeNotifier;
  private readonly rememberWriteTracker: BackgroundWriteTracker;
  private spendService?: SpendService;
  private priceCatalogBaseUrl = DEFAULT_PRICE_CATALOG_BASE_URL;
  private analyticsService?: ContextEngineAnalyticsService;
  private workflowsManagementApiPromise: Promise<
    | (DeleteWorkflowsApi &
        ReadWorkflowsApi &
        KiVerifierWorkflowRunner &
        DreamingWorkflowsApi &
        AutomationWorkflowsApi)
    | undefined
  > = Promise.resolve(undefined);

  constructor(context: PluginInitializerContext) {
    this.logger = context.logger.get();
    this.aiIndexChanges = new AiIndexChangeNotifier(this.logger.get('ai_index_changes'));
    this.rememberWriteTracker = new BackgroundWriteTracker({
      logger: this.logger.get('session_memory'),
    });
  }

  setup(
    coreSetup: CoreSetup<ContextEngineStartDependencies, ContextEnginePluginStart>,
    setupDeps: ContextEngineSetupDependencies
  ): ContextEnginePluginSetup {
    registerFeatures({ features: setupDeps.features });
    this.setupWorkflowsManagement(coreSetup);

    this.workflowsManagement = setupDeps.workflowsManagement?.management;

    this.analyticsService = new ContextEngineAnalyticsService(
      coreSetup.analytics,
      this.logger.get('telemetry')
    );
    this.analyticsService.registerContextEngineEventTypes();
    const analyticsService = this.analyticsService;

    registerContextEngineUsageCollector({
      usageCollection: setupDeps.usageCollection,
      getEsClient: async () => {
        const [coreStart] = await coreSetup.getStartServices();
        return coreStart.elasticsearch.client.asInternalUser;
      },
      getManagedDest: (id) => this.aiIndexRegistry.get(id)?.dest,
      logger: this.logger.get('telemetry'),
    });

    const checkApiPrivileges = async (
      request: KibanaRequest,
      spaceId: string,
      actions: readonly string[]
    ): Promise<boolean> => {
      const [, startDeps] = await coreSetup.getStartServices();
      const { security } = startDeps;
      if (!security) {
        return true;
      }
      const { hasAllRequested } = await security.authz
        .checkPrivilegesWithRequest(request)
        .atSpace(spaceId, {
          kibana: actions.map((action) => security.authz.actions.api.get(action)),
        });
      return hasAllRequested;
    };

    const verifyKi = createVerifyKi({
      getAuditLogger: async (request) => {
        const [coreStart] = await coreSetup.getStartServices();
        return coreStart.security.audit.asScoped(request);
      },
      workflowVerifierDeps: {
        getWorkflowsManagement: () => this.workflowsManagementApiPromise,
        checkExecutePrivilege: (request, spaceId) =>
          checkApiPrivileges(request, spaceId, WorkflowsManagementOperationPrivileges.execute),
      },
      analyticsService,
      logger: this.logger.get('context_steps'),
    });
    setupDeps.workflowsExtensions.registerStepDefinition(
      createVerifyKiStepDefinition(coreSetup, verifyKi)
    );

    coreSetup.uiSettings.register({
      [CONTEXT_ENGINE_RECALL_RERANKER_ENABLED_SETTING_ID]: {
        name: i18n.translate('xpack.contextEngine.uiSettings.recallRerankerEnabled.name', {
          defaultMessage: 'Context Engine recall reranker',
        }),
        description: i18n.translate(
          'xpack.contextEngine.uiSettings.recallRerankerEnabled.description',
          {
            defaultMessage: 'Reranks recalled context with a rerank inference endpoint.',
          }
        ),
        schema: schema.boolean(),
        value: true,
        experimental: true,
        requiresPageReload: false,
        readonly: false,
      },
      [CONTEXT_ENGINE_RECALL_RERANKER_INFERENCE_ID_SETTING_ID]: {
        name: i18n.translate('xpack.contextEngine.uiSettings.recallRerankerInferenceId.name', {
          defaultMessage: 'Context Engine recall reranker inference ID',
        }),
        description: i18n.translate(
          'xpack.contextEngine.uiSettings.recallRerankerInferenceId.description',
          {
            defaultMessage:
              'The rerank inference endpoint that recall uses. Leave blank to use the default Elastic Inference Service reranker.',
          }
        ),
        schema: schema.string({ maxLength: 256 }),
        value: '',
        experimental: true,
        requiresPageReload: false,
        readonly: false,
      },
    });

    coreSetup.uiSettings.registerGlobal({
      [CONTEXT_ENGINE_FEEDBACK_LOOP_ENABLED_SETTING_ID]: {
        name: i18n.translate('xpack.contextEngine.uiSettings.feedbackLoop.name', {
          defaultMessage: 'Context Engine feedback loop',
        }),
        description: i18n.translate('xpack.contextEngine.uiSettings.feedbackLoop.description', {
          defaultMessage:
            'Generates classified signals from Agent Builder traces to power the Context Engine feedback loop.',
        }),
        schema: schema.boolean(),
        value: false,
        experimental: true,
        requiresPageReload: false,
        readonly: false,
      },
      [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: {
        name: i18n.translate('xpack.contextEngine.uiSettings.memory.name', {
          defaultMessage: 'Context Engine memory',
        }),
        description: i18n.translate('xpack.contextEngine.uiSettings.memory.description', {
          defaultMessage: 'Enables memory capabilities for Context Engine AI indices.',
        }),
        schema: schema.boolean(),
        value: false,
        experimental: true,
        requiresPageReload: false,
        readonly: false,
      },
    });

    registerSignalGeneratorTaskDefinition({
      taskManager: setupDeps.taskManager,
      getEsClient: () => {
        if (!this.esClient) {
          throw new Error('Elasticsearch client not available — plugin has not started');
        }
        return this.esClient;
      },
      getSignalsService: (): SignalsServiceApi => {
        if (!this.signalsService) {
          throw new Error('Signals service not available — plugin has not started');
        }
        return this.signalsService;
      },
      getFeedbackLoopEnabled: () => this.isFeedbackLoopEnabled(),
      logger: this.logger.get('signal_generator'),
    });

    setupDeps.workflowsExtensions.registerManagedWorkflowOwner(CONTEXT_ENGINE_WORKFLOW_OWNER);

    const getAiIndexService = () => {
      if (!this.aiIndexService) {
        throw new Error('AI index service not available — plugin has not started');
      }
      return this.aiIndexService;
    };

    const getImprovementsService = (esClient: ElasticsearchClient, spaceId: string) => {
      if (!this.createImprovementsService) {
        throw new Error('Improvements service not available — plugin has not started');
      }
      return this.createImprovementsService(esClient, spaceId);
    };

    const getSpendService = () => {
      if (!this.spendService) {
        throw new Error('Spend service not available — plugin has not started');
      }
      return this.spendService;
    };

    const getScheduleService = () => {
      if (!this.scheduleService) {
        throw new Error('Schedule service not available — plugin has not started');
      }
      return this.scheduleService;
    };
    const getDreamingScheduleService = () => {
      if (!this.dreamingScheduleService) {
        throw new Error('Dreaming schedule service not available; plugin has not started');
      }
      return this.dreamingScheduleService;
    };
    const isContextEngineEnabled = async (spaceId: string) => {
      const [coreStart] = await coreSetup.getStartServices();
      return isContextEngineEnabledInSpace({
        savedObjects: coreStart.savedObjects,
        uiSettings: coreStart.uiSettings,
        spaceId,
      });
    };
    const isDreamingAvailable = async (spaceId: string) =>
      (await isContextEngineEnabled(spaceId)) && (await this.isGlobalMemoryEnabled());

    const recordCreatedWhilePaused = createPausedSnapshotRecorder(getAiIndexService);
    this.aiIndexChanges.register(
      createFeedbackAnalysisChangeHandler(getScheduleService, recordCreatedWhilePaused)
    );
    this.aiIndexChanges.register(
      createDreamingChangeHandler(
        () => {
          if (!this.dreamingScheduleService) {
            throw new Error('Dreaming schedule service not available — plugin has not started');
          }
          return this.dreamingScheduleService;
        },
        isDreamingAvailable,
        recordCreatedWhilePaused
      )
    );
    const canManageWorkflows = async (
      request: KibanaRequest,
      spaceId: string,
      operation: 'create' | 'update' | 'delete'
    ) => {
      const [, { security }] = await coreSetup.getStartServices();
      if (!security) {
        return true;
      }
      const { hasAllRequested } = await security.authz
        .checkPrivilegesWithRequest(request)
        .atSpace(spaceId, {
          kibana: WorkflowsManagementOperationPrivileges[operation].map((privilege) =>
            security.authz.actions.api.get(privilege)
          ),
        });
      return hasAllRequested;
    };
    this.aiIndexChanges.register(
      createPausedAutomationsChangeHandler({
        getAiIndexService,
        getWorkflowsManagement: () => this.workflowsManagementApiPromise,
        canUpdateWorkflows: (request, spaceId) => canManageWorkflows(request, spaceId, 'update'),
      })
    );
    this.aiIndexChanges.register(
      createSourceAutomationsChangeHandler({
        logger: this.logger.get('source_automations'),
        getAiIndexService,
        getWorkflowsManagement: () => this.workflowsManagementApiPromise,
        canManageWorkflows,
        getScopedEsClient: async (request) => {
          const [coreStart] = await coreSetup.getStartServices();
          return coreStart.elasticsearch.client.asScoped(request).asCurrentUser;
        },
      })
    );

    const isGlobalSettingEnabled = async (request: KibanaRequest, settingId: string) => {
      const [coreStart] = await coreSetup.getStartServices();
      const savedObjectsClient = coreStart.savedObjects.getScopedClient(request);
      const globalUiSettings = coreStart.uiSettings.globalAsScopedToClient(savedObjectsClient);
      return (await globalUiSettings.get<boolean>(settingId)) ?? false;
    };
    const isMemoryEnabled = (request: KibanaRequest) =>
      isGlobalSettingEnabled(request, CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID);

    const router = coreSetup.http.createRouter();
    registerAiIndexRoutes({
      router,
      logger: this.logger.get('routes'),
      getAiIndexService,
      getImprovementsService,
      aiIndexChanges: this.aiIndexChanges,
      isMemoryEnabled,
      getAiIndexDataReadService: (params) => {
        if (!this.createAiIndexDataReadService) {
          throw new Error('AI index read service not available — plugin has not started');
        }
        return this.createAiIndexDataReadService(params);
      },
      getActions: async () => {
        const [, startDeps] = await coreSetup.getStartServices();
        return startDeps.actions;
      },
      // Resolved at runtime because a static dependency on agentBuilder would be a cycle:
      // agentBuilder -> agentBuilderSml -> contextEngine.
      getAgentBuilder: async () => {
        const { agentBuilder } = await coreSetup.plugins.onStart<{
          agentBuilder: AgentBuilderPluginStart;
        }>('agentBuilder');
        return agentBuilder.found ? agentBuilder.contract : undefined;
      },
      getWorkflowsManagementApi: () => this.workflowsManagementApiPromise,
      getDreamingScheduleService,
      analyticsService,
    });

    registerRunSettingsRoutes({
      router,
      logger: this.logger.get('run_settings_routes'),
      getRunSettingsService: () => {
        if (!this.runSettingsService) {
          throw new Error('Run settings service not available; plugin has not started');
        }
        return this.runSettingsService;
      },
      isMemoryEnabled,
    });

    const checkContextEnginePrivilege =
      (privilege: string) => async (request: KibanaRequest, spaceId: string) => {
        const [, startDeps] = await coreSetup.getStartServices();
        const { security } = startDeps;
        if (!security) {
          return true;
        }
        const { hasAllRequested } = await security.authz
          .checkPrivilegesWithRequest(request)
          .atSpace(spaceId, {
            kibana: [security.authz.actions.api.get(privilege)],
          });
        return hasAllRequested;
      };
    const checkWritePrivilege = checkContextEnginePrivilege(apiPrivileges.writeContextEngine);

    registerStepDefinitions({
      workflowsExtensions: setupDeps.workflowsExtensions,
      analyticsService,
      logger: this.logger.get('context_steps'),
      getAiIndexService,
      isContextEngineEnabled,
      isDreamingAvailable,
      checkWritePrivilege,
      verifyKi,
      feedbackAnalysis: {
        getAiIndexService,
        getImprovementsService,
        getAuditLogger: async (request) => {
          const [coreStart] = await coreSetup.getStartServices();
          return coreStart.security.audit.asScoped(request);
        },
        isContextEngineEnabled,
        isFeedbackLoopEnabled: () => this.isFeedbackLoopEnabled(),
        checkWritePrivilege,
        logger: this.logger.get('feedback_analysis'),
      },
      dreaming: {
        getAiIndexService,
        isContextEngineEnabled,
        isMemoryEnabled: () => this.isGlobalMemoryEnabled(),
        checkReadPrivilege: checkContextEnginePrivilege(apiPrivileges.readContextEngine),
        getSessionMemoryService: async () => {
          const [coreStart] = await coreSetup.getStartServices();
          return createSessionMemoryService(coreStart.elasticsearch.client.asInternalUser);
        },
        getSessionEventsService: async () => {
          const [coreStart] = await coreSetup.getStartServices();
          return createSessionEventsService(coreStart.elasticsearch.client.asInternalUser);
        },
      },
    });

    // Read-only Signals routes (reads run as the current user, scoped to the active space).
    registerSignalRoutes({
      router,
      // Reads the current value at request time (assigned in start(), after this setup() runs).
      getFeedbackLoopEnabled: () => this.isFeedbackLoopEnabled(),
    });

    this.priceCatalogBaseUrl = setupDeps.cloud?.baseUrl ?? DEFAULT_PRICE_CATALOG_BASE_URL;
    registerSpendRoutes({
      router,
      logger: this.logger.get('spend'),
      getSpendService,
      getWorkflowsManagement: () => this.workflowsManagementApiPromise,
    });

    registerAutomationSuggestionRoutes({
      router,
      getAiIndexService,
      getSecurity: async () => {
        const [, startDeps] = await coreSetup.getStartServices();
        return startDeps.security;
      },
      getWorkflows: () => this.workflowsManagementApiPromise,
    });

    const getSessionMemoryClient = async (request: KibanaRequest) => {
      const [, , contextEngineStart] = await coreSetup.getStartServices();
      return contextEngineStart.getSessionMemoryClient(request);
    };
    registerSessionEventsRoutes({ router, getSessionMemoryClient });
    registerSessionMemoryRoutes({ router, getSessionMemoryClient });
    registerSessionMemoryListRoute({ router, getSessionMemoryClient });
    registerAiIndexExportRoute({
      router,
      logger: this.logger.get('routes'),
      analyticsService,
      getAiIndexDataReadService: (params) => {
        if (!this.createAiIndexDataReadService) {
          throw new Error('AI index read service not available — plugin has not started');
        }
        return this.createAiIndexDataReadService(params);
      },
    });

    const getRecallClient = async (request: KibanaRequest) => {
      const [, , contextEngineStart] = await coreSetup.getStartServices();
      return contextEngineStart.getRecallClient(request);
    };
    registerRecallRoutes({ router, logger: this.logger.get('recall'), getRecallClient });

    return {
      registerAiIndex: (id, properties) => this.aiIndexRegistry.register(id, properties),
    };
  }

  private setupWorkflowsManagement(
    coreSetup: CoreSetup<ContextEngineStartDependencies, ContextEnginePluginStart>
  ): void {
    try {
      this.workflowsManagementApiPromise = coreSetup.plugins
        .onSetup<{
          workflowsManagement: {
            management: DeleteWorkflowsApi &
              ReadWorkflowsApi &
              KiVerifierWorkflowRunner &
              DreamingWorkflowsApi &
              AutomationWorkflowsApi;
          };
        }>('workflowsManagement')
        .then(({ workflowsManagement }) =>
          workflowsManagement.found ? workflowsManagement.contract.management : undefined
        )
        .catch(() => undefined);
    } catch {
      this.workflowsManagementApiPromise = Promise.resolve(undefined);
    }
  }

  start(coreStart: CoreStart, startDeps: ContextEngineStartDependencies): ContextEnginePluginStart {
    this.aiIndexRegistry.freeze();
    this.aiIndexChanges.freeze();
    const aiIndexLogger = this.logger.get('ai_indices');

    this.esClient = coreStart.elasticsearch.client.asInternalUser;

    const ensureAiIndex = async (id: string, spaceId: string): Promise<boolean> => {
      const enabled = await isContextEngineEnabledInSpace({
        savedObjects: coreStart.savedObjects,
        uiSettings: coreStart.uiSettings,
        spaceId,
      });
      if (!enabled) {
        return false;
      }
      if (!this.aiIndexService) {
        throw new Error('AI index service not available — plugin has not started');
      }
      await this.aiIndexRegistry.ensure({
        id,
        spaceId,
        aiIndexService: this.aiIndexService,
        logger: aiIndexLogger,
      });
      return true;
    };

    const internalEsClient = this.esClient;
    this.aiIndexService = new AiIndexService({
      esClient: internalEsClient,
      logger: aiIndexLogger,
      migrateLegacy: () =>
        migrateLegacyAiIndices({ esClient: internalEsClient, logger: aiIndexLogger }),
      managedBootstrap: {
        isManaged: (id) => this.aiIndexRegistry.has(id),
        getManagedIds: () => this.aiIndexRegistry.getManagedIds(),
        getRegistration: (id) => this.aiIndexRegistry.get(id),
        ensure: ensureAiIndex,
      },
    });
    const aiIndexService = this.aiIndexService;

    this.signalsService = new SignalsService({
      esClient: this.esClient,
      logger: this.logger.get('signals'),
    });
    const signalsService = this.signalsService;

    this.spendService = new SpendService({
      aiIndexService,
      priceCatalog: createPriceCatalog({
        fetchFn: (url, init) => fetch(url, init),
        baseUrl: this.priceCatalogBaseUrl,
        logger: this.logger.get('spend', 'pricing'),
      }),
      sources: [
        createWorkflowExecutionsSpendSource({
          getEsClient: () => internalEsClient,
          logger: this.logger.get('spend', 'workflow_executions'),
        }),
      ],
    });

    const sessionEvents = createSessionEventsService(this.esClient);
    const sessionMemory = createSessionMemoryService(this.esClient);
    if (!this.analyticsService) {
      throw new Error('Analytics service not available — plugin has not been set up');
    }
    const sessionMemoryClientDeps: SessionMemoryClientDeps = {
      core: coreStart,
      authz: startDeps.security.authz,
      aiIndexService,
      sessionEvents,
      sessionMemory,
      backgroundWrites: this.rememberWriteTracker,
      analyticsService: this.analyticsService,
      logger: this.logger.get('session_memory'),
    };

    const improvementsLogger = this.logger.get('improvements');
    this.createImprovementsService = (esClient: ElasticsearchClient, spaceId: string) =>
      new ImprovementsService({ esClient, logger: improvementsLogger, space: spaceId });
    const createImprovementsService = this.createImprovementsService;

    const globalSettingsFor = (request: KibanaRequest) =>
      coreStart.uiSettings.globalAsScopedToClient(coreStart.savedObjects.getScopedClient(request));
    this.createAiIndexDataReadService = ({ esClient, request }) =>
      new AiIndexDataReadService({
        esClient,
        spaceId: resolveSpaceId(request),
        auditLogger: coreStart.security.audit.asScoped(request),
        aiIndexService,
        logger: this.logger,
        isMemoryEnabled: async () =>
          (await globalSettingsFor(request).get<boolean>(
            CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID
          )) ?? false,
      });
    const createAiIndexDataReadService = this.createAiIndexDataReadService;

    const recallClientDeps: RecallClientDeps = {
      core: coreStart,
      authz: startDeps.security.authz,
      recallService: createRecallService({
        sessionMemoryService: sessionMemory,
        sessionEventsService: sessionEvents,
        reranker: createRecallReranker(this.esClient),
      }),
      getAiIndexDataReadService: createAiIndexDataReadService,
      analyticsService: this.analyticsService,
    };

    // Installed as Kibana, with the cluster privilege it already holds. The index is left for the
    // first user write to create from it, so the store needs no grant on the internal user.
    installImprovementsIndexTemplate({
      esClient: this.esClient,
      logger: improvementsLogger,
    }).catch((err) => {
      improvementsLogger.warn(
        `Failed to install the improvements index template: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    });

    this.scheduleService = createFeedbackAnalysisScheduleService({
      logger: this.logger,
      getManagedWorkflowsClient: () =>
        startDeps.workflowsExtensions.initManagedWorkflowsClient(CONTEXT_ENGINE_WORKFLOW_OWNER),
      ...(this.workflowsManagement ? { workflowsManagement: this.workflowsManagement } : {}),
    });

    const dreamingScheduleService = createDreamingScheduleService({
      logger: this.logger,
      getManagedWorkflowsClient: () =>
        startDeps.workflowsExtensions.initManagedWorkflowsClient(CONTEXT_ENGINE_WORKFLOW_OWNER),
      getWorkflowsManagement: () => this.workflowsManagementApiPromise,
      getAiIndexService: () => aiIndexService,
    });
    this.dreamingScheduleService = dreamingScheduleService;
    this.runSettingsService = createRunSettingsService({
      logger: this.logger,
      getAiIndexService: () => aiIndexService,
      getDreamingScheduleService: () => dreamingScheduleService,
      getFeedbackAnalysisScheduleService: () => {
        if (!this.scheduleService) {
          throw new Error('Schedule service not available — plugin has not started');
        }
        return this.scheduleService;
      },
      getManagedWorkflowsClient: () =>
        startDeps.workflowsExtensions.initManagedWorkflowsClient(CONTEXT_ENGINE_WORKFLOW_OWNER),
      getWorkflowsManagement: () => this.workflowsManagementApiPromise,
      recordCreatedWhilePaused: createPausedSnapshotRecorder(() => aiIndexService),
    });

    // Not awaited: it backfills the batch workflows, then upgrades the stored workflows, and logs
    // its own failures.
    void upgradeManagedWorkflows({
      logger: this.logger,
      installMissingBatchWorkflows: () => dreamingScheduleService.installMissingBatchWorkflows(),
      getManagedWorkflowsClient: () =>
        startDeps.workflowsExtensions.initManagedWorkflowsClient(CONTEXT_ENGINE_WORKFLOW_OWNER),
    });

    const soClient = coreStart.savedObjects.createInternalRepository();
    const globalUiSettings = coreStart.uiSettings.globalAsScopedToClient(soClient);

    this.isFeedbackLoopEnabled = async () =>
      (await globalUiSettings.get<boolean>(CONTEXT_ENGINE_FEEDBACK_LOOP_ENABLED_SETTING_ID)) ??
      false;
    this.isGlobalMemoryEnabled = async () =>
      (await globalUiSettings.get<boolean>(CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID)) ?? false;
    scheduleSignalGenerator({ taskManager: startDeps.taskManager }).catch((err) => {
      this.logger.warn(
        `Failed to schedule signal generator: ${err instanceof Error ? err.message : String(err)}`
      );
    });

    return {
      getAiIndexService: () => {
        if (!this.aiIndexService) {
          throw new Error('AI index service not available — plugin has not started');
        }
        return this.aiIndexService;
      },
      getAiIndexDataReadService: (params) => createAiIndexDataReadService(params),
      getSignalsService: () => signalsService,
      getImprovementsService: (esClient, spaceId) => createImprovementsService(esClient, spaceId),
      getSessionMemoryClient: (request) =>
        createSessionMemoryClient(sessionMemoryClientDeps, request),
      getRecallClient: (request) => createRecallClient(recallClientDeps, request),
    };
  }

  async stop(): Promise<void> {
    await this.rememberWriteTracker.drain();
  }
}
