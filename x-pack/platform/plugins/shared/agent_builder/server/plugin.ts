/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import type { UsageCounter } from '@kbn/usage-collection-plugin/server';
import type { HomeServerPluginSetup } from '@kbn/home-plugin/server';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { ConversationUpdatedOptIn } from '@kbn/agent-builder-server';
import {
  CHAT_ATTACHMENT_IMAGES_FILE_KIND,
  CHAT_ATTACHMENT_BINARIES_FILE_KIND,
  SUPPORTED_BINARY_MIME_TYPES,
  SUPPORTED_IMAGE_MIME_TYPES,
  MAX_BINARY_FILE_KIND_BYTES,
  MAX_IMAGE_BYTES,
} from '@kbn/agent-builder-common/attachments';
import { createConversationPublicClient } from './services/conversation/conversation_public_client';
import { createAttachmentPublicClient } from './services/attachments';
import type { AgentBuilderConfig } from './config';
import { registerTracingExporter } from './tracing/register_tracing';
import { ServiceManager } from './services';
import type {
  AgentBuilderPluginSetup,
  AgentBuilderPluginStart,
  AgentBuilderSetupDependencies,
  AgentBuilderStartDependencies,
} from './types';
import { registerFeatures } from './features';
import {
  AGENT_WORKLOAD_TYPE,
  resolveAgentWorkloads,
} from './services/agents/service_account_binding';
import { createStorage as createAgentStorage } from './services/agents/persisted/client/storage';
import { registerRoutes } from './routes';
import { agentBuilderSpaceSettingsType } from './saved_objects';
import { pinnedBaselinesDataStreamDefinition } from './services/eval_baselines/pinned_baselines_data_stream';
import { registerUISettings } from './ui_settings';
import { getRunAgentStepDefinition, rerankStepDefinition } from './step_types';
import type { AgentBuilderHandlerContext } from './request_handler_context';
import { registerAgentBuilderHandlerContext } from './request_handler_context';
import { createAgentBuilderUsageCounter } from './telemetry/usage_counters';
import { TrackingService } from './telemetry/tracking_service';
import { registerTelemetryCollector } from './telemetry/telemetry_collector';
import { AnalyticsService } from './telemetry';
import { registerSampleData } from './register_sample_data';
import { registerBeforeAgentWorkflowsHook } from './hooks/agent_workflows/register_before_agent_workflows_hook';
import { registerAfterExecutionWorkflowsHook } from './hooks/agent_workflows/register_after_execution_workflows_hook';
import { registerSessionEventsHook } from './hooks/session_events/register_session_events_hook';
import { registerSkillToolsLoaderHook } from './hooks/skills/register_skill_tools_loader_hook';
import { createRelevantSkillsCycleHook } from './services/execution/run_agent/cycle_hooks/relevant_skills_hook';
import { registerTaskDefinitions } from './services/execution';
import {
  createModelProviderFactory,
  createRuntimeModelProviderFactory,
} from './services/execution/runner/model_provider';
import { createSmlTools } from './services/tools/builtin/sml';
import { createConnectorTools } from './services/tools/builtin/connectors';
import { createAdminPrivilegeSwitcher } from './capabilities/admin_privilege_switcher';
import { registerInferenceFeatures } from './inference_features';
import { createConversationEventBus } from './workflows/triggers/conversation_event_bus';
import { registerAttachmentWorkflowSteps, registerConversationWorkflowSteps } from './workflows';
import { registerConversationWorkflowEventBridge } from './workflows/triggers/event_bridge';
import { apiPrivileges } from '../common/features';
import { runToolIdBackfill } from './backfills/tool_id_backfill';
import { RecommendedEndpointsPoller } from './recommended_endpoints_poller';
import { registerDeductiveAgent } from './services/execution/run_agent/deductive/register_deductive_agent';
import { getDeploymentInfo } from './utils/deployment_info';

export class AgentBuilderPlugin implements Plugin<
  AgentBuilderPluginSetup,
  AgentBuilderPluginStart,
  AgentBuilderSetupDependencies,
  AgentBuilderStartDependencies
> {
  private logger: Logger;
  private config: AgentBuilderConfig;
  private readonly env: PluginInitializerContext['env'];
  private serviceManager: ServiceManager;
  private cloudSetup?: CloudSetup;
  private usageCounter?: UsageCounter;
  private trackingService?: TrackingService;
  private analyticsService?: AnalyticsService;
  private home: HomeServerPluginSetup | null = null;
  private teardownTracing?: () => Promise<void>;
  private startDeps?: AgentBuilderStartDependencies;
  private readonly conversationEventBus = createConversationEventBus();
  private readonly conversationUpdatedOptIns: ConversationUpdatedOptIn[] = [];
  private recommendedEndpointsPoller?: RecommendedEndpointsPoller;
  constructor(context: PluginInitializerContext<AgentBuilderConfig>) {
    this.logger = context.logger.get();
    this.config = context.config.get();
    this.env = context.env;
    this.serviceManager = new ServiceManager(this.config);
  }

  setup(
    coreSetup: CoreSetup<AgentBuilderStartDependencies, AgentBuilderPluginStart>,
    setupDeps: AgentBuilderSetupDependencies
  ): AgentBuilderPluginSetup {
    this.home = setupDeps.home;
    this.cloudSetup = setupDeps.cloud;

    setupDeps.files.registerFileKind({
      id: CHAT_ATTACHMENT_IMAGES_FILE_KIND,
      allowedMimeTypes: [...SUPPORTED_IMAGE_MIME_TYPES],
      maxSizeBytes: MAX_IMAGE_BYTES,
      http: {
        create: { requiredPrivileges: [apiPrivileges.readAgentBuilder] },
        download: { requiredPrivileges: [apiPrivileges.readAgentBuilder] },
      },
    });

    setupDeps.files.registerFileKind({
      id: CHAT_ATTACHMENT_BINARIES_FILE_KIND,
      allowedMimeTypes: [...SUPPORTED_BINARY_MIME_TYPES],
      maxSizeBytes: MAX_BINARY_FILE_KIND_BYTES,
      http: {
        create: { requiredPrivileges: [apiPrivileges.readAgentBuilder] },
        download: { requiredPrivileges: [apiPrivileges.readAgentBuilder] },
      },
    });

    // Create usage counter for telemetry (if usageCollection is available)
    if (setupDeps.usageCollection) {
      this.usageCounter = createAgentBuilderUsageCounter(setupDeps.usageCollection);
      if (this.usageCounter) {
        this.trackingService = new TrackingService(this.usageCounter, this.logger.get('telemetry'));
        registerTelemetryCollector(setupDeps.usageCollection, this.logger.get('telemetry'));
      }

      this.logger.info('AgentBuilder telemetry initialized');
    } else {
      this.logger.warn('Usage collection plugin not available, telemetry disabled');
    }

    registerInferenceFeatures({ searchInferenceEndpoints: setupDeps.searchInferenceEndpoints });

    // Register server-side EBT events for Agent Builder
    this.analyticsService = new AnalyticsService(
      coreSetup.analytics,
      this.logger.get('telemetry').get('analytics')
    );
    this.analyticsService.registerAgentBuilderEventTypes();

    const serviceSetups = this.serviceManager.setupServices({
      logger: this.logger.get('services'),
      workflowsManagement: setupDeps.workflowsManagement,
      trackingService: this.trackingService,
      cloud: setupDeps.cloud,
      usageApi: setupDeps.usageApi,
      actions: setupDeps.actions,
    });

    serviceSetups.hooks.registerCycleHook(
      createRelevantSkillsCycleHook({
        getUiSettings: async () => (await coreSetup.getStartServices())[0].uiSettings,
      })
    );

    registerTaskDefinitions({
      taskManager: setupDeps.taskManager,
      getStartServices: coreSetup.getStartServices,
      getTaskHandler: () => {
        const services = this.serviceManager.internalStart;
        if (!services) {
          throw new Error('getTaskHandler called before service init');
        }
        return services.taskHandler;
      },
    });

    registerFeatures({ features: setupDeps.features });

    // Registered even where service accounts are disabled so existing bindings can still be
    // listed and removed.
    coreSetup.security.serviceAccounts.registerWorkloadType({
      type: AGENT_WORKLOAD_TYPE,
      name: 'Agent',
      description: 'Agent Builder agent that runs every conversation as the bound service account',
      resolveWorkloads: async (workloads, { signal }) => {
        const [coreStart] = await coreSetup.getStartServices();
        return resolveAgentWorkloads({
          storage: createAgentStorage({
            logger: this.logger.get('agents'),
            esClient: coreStart.elasticsearch.client.asInternalUser,
          }),
          workloads,
          signal,
        });
      },
    });

    coreSetup.savedObjects.registerType(agentBuilderSpaceSettingsType);

    // Pinned regression baselines for eval suites; served through the internal
    // `/internal/agent_builder/evals/baselines` routes on the evaluations cluster. Only
    // registered where the evals product runs, so ordinary deployments install no
    // template for it (the routes are gated the same way). The evals setup contract
    // reports the configured mode even when the plugin is disabled, so check both.
    if (setupDeps.evals?.enabled && setupDeps.evals.mode === 'full') {
      coreSetup.dataStreams.registerDataStream(pinnedBaselinesDataStreamDefinition);
    }

    // Phantom capability: not a registered feature privilege. Used as an admin check
    // (e.g. superuser / wildcard roles get true). Resolved in the switcher via ES hasPrivileges.
    coreSetup.capabilities.registerProvider(() => ({
      agentBuilder: {
        isAdmin: false,
      },
    }));

    coreSetup.capabilities.registerSwitcher(
      createAdminPrivilegeSwitcher(coreSetup.getStartServices, this.logger.get('capabilities')),
      { capabilityPath: 'agentBuilder.*' }
    );

    registerUISettings({ uiSettings: coreSetup.uiSettings });
    // External Deductive execution path (agent + Advanced Settings). Self-contained in the
    // deductive module so the whole temporary integration can be removed by deleting it.
    registerDeductiveAgent({
      coreSetup,
      uiSettings: coreSetup.uiSettings,
      agents: serviceSetups.agents,
      register: this.config.deductive?.register ?? false,
    });

    setupDeps.workflowsExtensions.registerStepDefinition(
      getRunAgentStepDefinition(this.serviceManager)
    );
    setupDeps.workflowsExtensions.registerStepDefinition(rerankStepDefinition);

    registerConversationWorkflowSteps(setupDeps.workflowsExtensions, {
      getConversationClient: async (request) => {
        const services = this.serviceManager.internalStart;
        if (!services) {
          throw new Error('Conversation service not available — plugin has not started');
        }
        return services.conversations.getScopedClient({ request });
      },
      getAgentRegistry: async (request) => {
        const services = this.serviceManager.internalStart;
        if (!services) {
          throw new Error('Agents service not available — plugin has not started');
        }
        return services.agents.getRegistry({ request });
      },
      getExecutionService: () => {
        const services = this.serviceManager.internalStart;
        if (!services) {
          throw new Error('Execution service not available — plugin has not started');
        }
        return services.execution;
      },
      isThreadsEnabled: async (request) => {
        const [{ uiSettings, savedObjects }] = await coreSetup.getStartServices();
        const uiSettingsClient = uiSettings.asScopedToClient(savedObjects.getScopedClient(request));

        return uiSettingsClient.get<boolean>(AGENT_BUILDER_THREADS_SETTING_ID);
      },
    });

    registerAttachmentWorkflowSteps(setupDeps.workflowsExtensions, {
      getAttachmentClient: async (request) => {
        const services = this.serviceManager.internalStart;
        if (!services) {
          throw new Error('Attachment client not available — plugin has not started');
        }
        const [coreStart, startDeps] = await coreSetup.getStartServices();
        return createAttachmentPublicClient({
          request,
          conversationsService: services.conversations,
          attachmentsService: services.attachments,
          coreStart,
          spaces: startDeps.spaces,
          source: 'workflow',
        });
      },
    });

    registerAgentBuilderHandlerContext({ coreSetup });

    const getInternalServices = () => {
      const services = this.serviceManager.internalStart;
      if (!services) {
        throw new Error('getInternalServices called before service init');
      }
      return services;
    };

    const router = coreSetup.http.createRouter<AgentBuilderHandlerContext>();
    registerRoutes({
      router,
      coreSetup,
      logger: this.logger,
      pluginsSetup: setupDeps,
      getInternalServices,
      trackingService: this.trackingService,
      analyticsService: this.analyticsService,
    });

    registerBeforeAgentWorkflowsHook(serviceSetups, {
      workflowsManagement: setupDeps.workflowsManagement,
      logger: this.logger,
      getInternalServices,
    });

    registerAfterExecutionWorkflowsHook(serviceSetups, {
      workflowsManagement: setupDeps.workflowsManagement,
      logger: this.logger,
      getInternalServices,
    });

    registerSessionEventsHook(serviceSetups, {
      logger: this.logger,
      getInternalServices,
      getStartServices: coreSetup.getStartServices,
    });

    registerSkillToolsLoaderHook(serviceSetups, {
      analyticsService: this.analyticsService,
      trackingService: this.trackingService,
    });

    const smlTools = createSmlTools({
      getAgentBuilderSml: () => {
        if (!this.startDeps) {
          throw new Error('Agent Builder SML not available — plugin has not started');
        }
        return this.startDeps.agentBuilderSml;
      },
    });
    smlTools.forEach((tool) => {
      serviceSetups.tools.register(tool);
    });

    const connectorTools = createConnectorTools({
      getActions: async () => {
        const [, startDeps] = await coreSetup.getStartServices();
        return startDeps.actions;
      },
      getInference: async () => {
        const [, startDeps] = await coreSetup.getStartServices();
        return startDeps.inference;
      },
    });
    connectorTools.forEach((tool) => {
      serviceSetups.tools.register(tool);
    });

    return {
      tools: {
        register: serviceSetups.tools.register.bind(serviceSetups.tools),
      },
      agents: {
        register: serviceSetups.agents.register.bind(serviceSetups.agents),
        registerType: serviceSetups.agents.registerType.bind(serviceSetups.agents),
        registerAiIndexResolver: serviceSetups.agents.registerAiIndexResolver.bind(
          serviceSetups.agents
        ),
      },
      attachments: {
        registerType: serviceSetups.attachments.registerType.bind(serviceSetups.attachments),
      },
      renderers: {
        register: serviceSetups.renderers.register.bind(serviceSetups.renderers),
      },
      conversationEvents: {
        register: serviceSetups.conversationEvents.register.bind(serviceSetups.conversationEvents),
      },
      hooks: {
        register: serviceSetups.hooks.register.bind(serviceSetups.hooks),
        registerCycleHook: serviceSetups.hooks.registerCycleHook.bind(serviceSetups.hooks),
      },
      skills: {
        register: serviceSetups.skills.registerSkill.bind(serviceSetups.skills),
      },
      plugins: {
        register: serviceSetups.plugins.register.bind(serviceSetups.plugins),
      },
      conversationTemplates: {
        register: serviceSetups.conversationTemplates.register.bind(
          serviceSetups.conversationTemplates
        ),
      },
      conversations: {
        enableUpdatedTrigger: (optIn) => {
          this.conversationUpdatedOptIns.push(optIn);
        },
        onConversationDeleted: (listener) => {
          this.conversationEventBus.onConversationDeleted(listener);
        },
      },
      callbacks: {
        registerConversationResolver: serviceSetups.callbacks.registerConversationResolver,
        registerOnBeforeNewConversation: serviceSetups.callbacks.registerOnBeforeNewConversation,
        registerTransport: serviceSetups.callbacks.registerTransport,
      },
      topSnippets: this.config.topSnippets,
    };
  }

  start(coreStart: CoreStart, startDeps: AgentBuilderStartDependencies): AgentBuilderPluginStart {
    this.startDeps = startDeps;
    void registerTracingExporter({
      core: coreStart,
      tracingConfig: this.config.tracing,
    }).then((teardownTracing) => {
      this.teardownTracing = teardownTracing;
    });
    const {
      inference,
      spaces,
      actions,
      taskManager,
      searchInferenceEndpoints,
      licensing,
      security: securityPlugin,
      isomer,
    } = startDeps;
    const {
      elasticsearch,
      http,
      security,
      userProfile,
      uiSettings,
      savedObjects,
      dataStreams,
      featureFlags,
    } = coreStart;

    this.cleanupLegacySmlTasks(taskManager).catch((error) => {
      this.logger.warn(`Failed to clean up legacy SML tasks: ${(error as Error).message}`);
    });

    this.runBackfill(elasticsearch).catch((error) => {
      this.logger.error(`Backfill failed: ${(error as Error).message}`);
    });

    const startServices = this.serviceManager.startServices({
      logger: this.logger.get('services'),
      security,
      userProfile,
      securityPlugin,
      elasticsearch,
      http,
      inference,
      spaces,
      actions,
      uiSettings,
      savedObjects,
      featureFlags,
      dataStreams,
      taskManager,
      trackingService: this.trackingService,
      analyticsService: this.analyticsService,
      searchInferenceEndpoints,
      licensing,
      deploymentInfo: getDeploymentInfo({
        cloud: this.cloudSetup,
        packageInfo: this.env.packageInfo,
        airgapped: this.env.airgapped,
      }),
      deductiveRegister: this.config.deductive?.register ?? false,
      isomer,
      contextEngine: startDeps.contextEngine,
      getSmlTypeDefinition: startDeps.agentBuilderSml.getTypeDefinition,
      cloud: this.cloudSetup,
      conversationEventBus: this.conversationEventBus,
    });

    registerConversationWorkflowEventBridge(
      this.conversationEventBus,
      startDeps.workflowsExtensions,
      this.logger,
      this.conversationUpdatedOptIns
    );

    const {
      tools,
      agents,
      skills,
      runnerFactory,
      execution,
      plugins,
      conversations,
      conversationTemplates,
      attachments,
    } = startServices;
    const runner = runnerFactory.getRunner();

    if (this.home) {
      registerSampleData(this.home, this.logger);
    }

    const modelProviderFactory = createModelProviderFactory({
      inference,
      trackingService: this.trackingService,
      searchInferenceEndpoints,
      logger: this.logger.get('model-provider'),
      spaces,
      security,
      elasticsearch,
    });

    this.recommendedEndpointsPoller = new RecommendedEndpointsPoller({
      logger: this.logger.get('recommended-endpoints-poller'),
      esClient: elasticsearch.client.asInternalUser,
      features: searchInferenceEndpoints.features,
    });
    // Intentionally not started: the EIS-derived list is too broad with the current family
    // heuristic, so the static recommended endpoints are used instead.
    // See https://github.com/elastic/search-team/issues/16741
    // this.recommendedEndpointsPoller.start();

    return {
      agents: {
        getRegistry: ({ request }) => agents.getRegistry({ request }),
        ensure: agents.ensure,
        runAgent: runner.runAgent.bind(runner),
      },
      tools: {
        getRegistry: ({ request }) => tools.getRegistry({ request }),
        execute: runner.runTool.bind(runner),
      },
      skills: {
        getRegistry: skills.getRegistry.bind(skills),
        register: skills.registerSkill.bind(skills),
      },
      plugins: {
        getRegistry: ({ request }) => plugins.getRegistry({ request }),
      },
      execution: {
        executeAgent: execution.executeAgent.bind(execution),
        getExecution: execution.getExecution.bind(execution),
        findExecutions: execution.findExecutions.bind(execution),
      },
      runtime: {
        createModelProvider: createRuntimeModelProviderFactory(modelProviderFactory),
      },
      conversations: {
        getScopedClient: async ({ request }) => {
          const client = await conversations.getScopedClient({ request });
          const agentRegistry = await agents.getRegistry({ request });
          return createConversationPublicClient({ client, agentRegistry, source: 'server_api' });
        },
      },
      attachments: {
        getScopedClient: async ({ request }) =>
          createAttachmentPublicClient({
            request,
            conversationsService: conversations,
            attachmentsService: attachments,
            coreStart,
            spaces,
            source: 'server_api',
          }),
      },
      conversationTemplates,
    };
  }

  async stop() {
    this.recommendedEndpointsPoller?.stop();
    await this.teardownTracing?.();
  }

  /**
   * Applies all registered tool ID backfills.
   */
  private async runBackfill(elasticsearch: CoreStart['elasticsearch']): Promise<void> {
    const logger = this.logger.get('backfill');
    const esClient = elasticsearch.client.asInternalUser;
    await runToolIdBackfill(logger, esClient);
  }

  /**
   * Remove orphaned SML crawler task instances from older scheduled-task id prefixes.
   * Safe on every start — uses a single `bulkRemove` for the known legacy instance ids.
   */
  private async cleanupLegacySmlTasks(taskManager: AgentBuilderStartDependencies['taskManager']) {
    const logger = this.logger.get('sml-migration');
    const legacyTaskIds = [
      'agent_builder:sml_crawler:visualization',
      'agent_builder:sml_crawler:connector',
      'agent_builder:sml_crawler:dashboard',
      'agent_builder:sml_crawler:workflow',
    ];
    try {
      await taskManager.bulkRemove(legacyTaskIds);
    } catch (error) {
      logger.warn(`Failed to remove legacy SML crawler tasks: ${(error as Error).message}`);
    }
  }
}
