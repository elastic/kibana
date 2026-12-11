/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Runner } from '@kbn/agent-builder-server';
import type { AgentExecutionService } from '@kbn/agent-builder-server/execution';
import type { AgentBuilderConfig } from '../config';
import type {
  InternalSetupServices,
  InternalStartServices,
  ServicesStartDeps,
  ServiceSetupDeps,
} from './types';
import type { ConversationEventBus } from '../workflows/triggers/conversation_event_bus';
import { ToolsService } from './tools';
import { createDecisionProviders, DecisionService } from './decisions';
import { createModelProviderFactory } from './execution/runner/model_provider';
import { AgentsService } from './agents';
import { RunnerFactoryImpl } from './execution/runner';
import { ConversationServiceImpl } from './conversation';
import { createWorkspaceService } from './workspaces';
import { type AttachmentService, createAttachmentService } from './attachments';
import { type RendererService, createRendererService } from './renderers';
import {
  type ConversationEventsService,
  createConversationEventsService,
} from './conversation_events';
import { HooksService } from './hooks';
import { type SkillService, createSkillService } from './skills';
import { AuditLogService } from '../audit';
import { createAgentExecutionService, createTaskHandler } from './execution';
import {
  createMeteringService,
  type MeteringService,
  createConsumptionService,
  type ConsumptionService,
} from './metering';
import { type PluginsService, createPluginsService } from './plugins';
import { CallbackDeliveryService } from './execution/callback';
import { createSpaceSettingsService } from './space_settings';
import { PinnedBaselineService } from './eval_baselines/pinned_baseline_service';
import { SurfacesServiceImpl } from './surfaces';
import { ConversationTemplatesService } from './conversation/templates';
import { createPrincipalKeyResolver } from './common/principal_key';

interface ServiceInstances {
  tools: ToolsService;
  agents: AgentsService;
  attachments: AttachmentService;
  renderers: RendererService;
  conversationEvents: ConversationEventsService;
  hooks: HooksService;
  skills: SkillService;
  plugins: PluginsService;
  metering: MeteringService;
  consumption: ConsumptionService;
  callbackDelivery: CallbackDeliveryService;
  conversationTemplates: ConversationTemplatesService;
}

export class ServiceManager {
  private services?: ServiceInstances;
  public internalSetup?: InternalSetupServices;
  public internalStart?: InternalStartServices;
  private readonly config: AgentBuilderConfig;

  constructor(config: AgentBuilderConfig) {
    this.config = config;
  }

  setupServices({
    logger,
    workflowsManagement,
    cloud,
    usageApi,
    actions,
  }: ServiceSetupDeps): InternalSetupServices {
    this.services = {
      tools: new ToolsService(),
      agents: new AgentsService(),
      attachments: createAttachmentService(),
      renderers: createRendererService(),
      conversationEvents: createConversationEventsService(),
      hooks: new HooksService(),
      skills: createSkillService(),
      plugins: createPluginsService(),
      metering: createMeteringService({
        cloud,
        usageApi,
        logger: logger.get('metering'),
      }),
      consumption: createConsumptionService(),
      callbackDelivery: new CallbackDeliveryService({
        actions,
        logger: logger.get('callbacks'),
      }),
      conversationTemplates: new ConversationTemplatesService(),
    };

    const skillsSetup = this.services.skills.setup();

    this.internalSetup = {
      tools: this.services.tools.setup({
        logger: logger.get('tools'),
        workflowsManagement,
        config: this.config,
      }),
      agents: this.services.agents.setup({ logger: logger.get('agents') }),
      attachments: this.services.attachments.setup(),
      renderers: this.services.renderers.setup(),
      conversationEvents: this.services.conversationEvents.setup(),
      hooks: this.services.hooks.setup({ logger: logger.get('hooks') }),
      skills: skillsSetup,
      plugins: this.services.plugins.setup({ skillsSetup }),
      metering: this.services.metering,
      conversationTemplates: this.services.conversationTemplates.setup(),
      callbacks: this.services.callbackDelivery.setup(),
    };

    return this.internalSetup;
  }

  startServices({
    logger,
    security,
    userProfile,
    spaces,
    elasticsearch,
    http,
    inference,
    uiSettings,
    savedObjects,
    featureFlags,
    dataStreams,
    actions,
    taskManager,
    securityPlugin,
    trackingService,
    analyticsService,
    searchInferenceEndpoints,
    licensing,
    deploymentInfo,
    deductiveRegister,
    isomer,
    contextEngine,
    getSmlTypeDefinition,
    cloud,
    conversationEventBus,
  }: ServicesStartDeps & { conversationEventBus?: ConversationEventBus }): InternalStartServices {
    if (!this.services) {
      throw new Error('#startServices called before #setupServices');
    }

    // eslint-disable-next-line prefer-const
    let runner: Runner | undefined;
    const getRunner = () => {
      if (!runner) {
        throw new Error('Trying to access runner before initialization');
      }
      return runner;
    };

    // eslint-disable-next-line prefer-const
    let executionService: AgentExecutionService | undefined;
    const getExecutionService = () => {
      if (!executionService) {
        throw new Error('Execution service not yet initialized');
      }
      return executionService;
    };

    const conversationTemplatesStart = this.services.conversationTemplates.start();

    const attachments = this.services.attachments.start({
      spaces,
      savedObjects,
    });

    const renderers = this.services.renderers.start();

    const conversationEvents = this.services.conversationEvents.start();

    // Shared by the tool, skill and agent availability caches.
    const getPrincipalKey = createPrincipalKeyResolver({ security });

    const tools = this.services.tools.start({
      getRunner,
      spaces,
      elasticsearch,
      uiSettings,
      savedObjects,
      actions,
      security,
      securityPlugin,
      getPrincipalKey,
    });

    const skillsServiceStart = this.services.skills.start({
      elasticsearch,
      spaces,
      logger: logger.get('skills'),
      getToolRegistry: tools.getRegistry,
      uiSettings,
      savedObjects,
      getPrincipalKey,
    });

    const agents = this.services.agents.start({
      spaces,
      security,
      elasticsearch,
      uiSettings,
      savedObjects,
      toolsService: tools,
      getPrincipalKey,
    });

    const hooks = this.services.hooks.start({ security, spaces });

    const plugins = this.services.plugins.start({
      logger: logger.get('plugins'),
      elasticsearch,
      spaces,
      config: this.config,
      getToolRegistry: tools.getRegistry,
      analyticsService,
      trackingService,
    });

    const auditLogService = new AuditLogService({
      security,
      logger: logger.get('audit'),
    });

    const conversations = new ConversationServiceImpl({
      logger: logger.get('conversations'),
      security,
      elasticsearch,
      spaces,
      agents,
      eventBus: conversationEventBus,
      conversationEvents,
      auditLogService,
      analyticsService,
    });

    const runnerFactory = new RunnerFactoryImpl({
      logger: logger.get('runnerFactory'),
      security,
      elasticsearch,
      http,
      uiSettings,
      savedObjects,
      inference,
      spaces,
      actions,
      toolsService: tools,
      agentsService: agents,
      conversationService: conversations,
      attachmentsService: attachments,
      renderersService: renderers,
      conversationEventsService: conversationEvents,
      skillServiceStart: skillsServiceStart,
      pluginsServiceStart: plugins,
      trackingService,
      analyticsService,
      hooks,
      getExecutionService,
      searchInferenceEndpoints,
      conversationTemplates: conversationTemplatesStart,
      licensing,
      deploymentInfo,
      deductiveRegister,
      contextEngine,
    });
    runner = runnerFactory.getRunner();

    const workspaces = createWorkspaceService({
      logger: logger.get('workspaces'),
      elasticsearch,
      spaces,
      conversations,
    });

    const surfaces = new SurfacesServiceImpl({
      attachmentsService: attachments,
      isomer,
      basePath: http.basePath,
      cloud,
      logger: logger.get('surfaces'),
    });

    const taskHandler = createTaskHandler({
      logger: logger.get('task-handler'),
      elasticsearch,
      security,
      userProfile,
      inference,
      conversationService: conversations,
      agentService: agents,
      runAgent: runner.runAgent,
      uiSettings,
      savedObjects,
      spaces,
      trackingService,
      analyticsService,
      meteringService: this.services.metering,
      searchInferenceEndpoints,
      callbackDeliveryService: this.services.callbackDelivery,
      surfacesService: surfaces,
      taskManager,
      getExecutionService,
    });

    const decisions = new DecisionService({
      logger: logger.get('decisions'),
      providers: createDecisionProviders({
        config: this.config.decisionModel,
        inference,
        searchInferenceEndpoints,
        createModelProvider: createModelProviderFactory({
          inference,
          trackingService,
          searchInferenceEndpoints,
          logger: logger.get('decisions.model-provider'),
          spaces,
          security,
          elasticsearch,
        }),
      }),
    });

    executionService = createAgentExecutionService({
      logger: logger.get('execution'),
      elasticsearch,
      security,
      userProfile,
      taskManager,
      spaces,
      inference,
      conversationService: conversations,
      agentService: agents,
      runAgent: runner.runAgent,
      attachmentsService: attachments,
      getSmlTypeDefinition,
      uiSettings,
      savedObjects,
      trackingService,
      analyticsService,
      meteringService: this.services.metering,
      searchInferenceEndpoints,
      callbackDeliveryService: this.services.callbackDelivery,
      securityPlugin,
    });

    const consumption = this.services.consumption.start({ elasticsearch, spaces });

    const spaceSettings = createSpaceSettingsService({ savedObjects });

    const evalBaselines = new PinnedBaselineService(logger.get('evalBaselines'), dataStreams);

    this.internalStart = {
      tools,
      agents,
      attachments,
      renderers,
      conversationEvents,
      skills: skillsServiceStart,
      conversations,
      workspaces,
      runnerFactory,
      auditLogService,
      execution: executionService,
      decisions,
      taskHandler,
      hooks,
      spaces,
      featureFlags,
      uiSettings,
      savedObjects,
      plugins,
      consumption,
      searchInferenceEndpoints,
      inference,
      callbackDeliveryService: this.services.callbackDelivery,
      spaceSettings,
      conversationTemplates: conversationTemplatesStart,
      evalBaselines,
    };

    return this.internalStart;
  }
}
