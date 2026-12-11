/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createOwnershipClient, type OwnershipClient } from './ownership/ownership_client';
import { createOwnershipEsStore } from './ownership/ownership_es_store';
import { createSeenInDataLookup } from './ownership/seen_in_data';
import { getInvestigationRoundJudges } from '@kbn/nightshift-investigation-evaluators';
import type {
  CoreSetup,
  CoreStart,
  ElasticsearchServiceStart,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import type { IsomerPluginStart } from '@kbn/isomer-plugin/server';
import type { ZodObject } from '@kbn/zod/v4';
import { SECURITY_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import { registerRoutes } from '@kbn/server-route-repository';
import type { KibanaRequest } from '@kbn/core/server';
import { asSpaceId, DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { AvailabilityConfig } from '@kbn/agent-builder-server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { InvestigationAttachmentDocService } from '@kbn/agentic-investigations-plugin/server';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import { LockManagerService } from '@kbn/lock-manager';
import { readAlertServices } from './ownership/recorder_ownership';
import { reapplyOwnership } from './ownership/reapply_ownership';
import type { NightshiftInvestigationsConfig } from './config';
import {
  InvestigationLocatorDefinition,
  NightshiftSettingsLocatorDefinition,
} from '../common/locators';
import { NightshiftInvestigationsClient } from './client/investigations_client';
import { createIsNightshiftEnabledSync } from './is_nightshift_enabled';
import { createGatedSandboxStart } from './sandbox_gate';
import { NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER } from './lib/managed_workflows/constants';
import { createEnsureFailureSweep } from './lib/managed_workflows/ensure_failure_sweep';
import { sweepInvestigationFailuresStepDefinition } from './step_definitions/sweep_investigation_failures';
import { installStaticWorkflows } from './lib/managed_workflows/install_static_workflows';
import { installInvestigationAgent } from './lib/install_investigation_agent';
import {
  createInvestigatorServiceAccountService,
  type InvestigatorServiceAccountService,
} from './lib/service_account/investigator_service_account';
import { installAssistantAgent } from './lib/install_assistant_agent';
import { createInvestigationAvailability } from './create_investigation_availability';
import { nightshiftInvestigationsRouteRepository } from './routes';
import type { GetEpisodeLookup } from './routes/types';
import {
  isInvestigationInfrastructureAvailable,
  isInvestigationRunAvailable,
} from './is_investigation_available';
import { ensureInvestigationAgentStepDefinition } from './step_definitions/ensure_investigation_agent';
import { notificationRoutingAttachment } from './lib/notifications/notification_routing';
import type { StoredNotificationRouting } from './lib/notifications/notification_routing';
import { NotificationRoutingClient } from './lib/notifications/notification_routing_client';
import { sendNotificationsStepDefinition } from './step_definitions/send_notifications';
import { handleInvestigationFailureStepDefinition } from './step_definitions/handle_investigation_failure';
import { renderSlackMessageStepDefinition } from './step_definitions/render_slack_message';
import { triggerInvestigationStepDefinition } from './step_definitions/trigger_investigation';
import { followUpRecoveredAlertStepDefinition } from './step_definitions/follow_up_recovered_alert';
import { classifyOnlineEvalsRoundStepDefinition } from './step_definitions/classify_online_evals_round';
import { scoreOnlineEvalsRoundStepDefinition } from './step_definitions/score_online_evals_round';
import { scoreMemoryOnlineEvalsStepDefinition } from './step_definitions/score_memory_online_evals';
import { createIsOnlineEvalsPaused } from './online_evals/is_online_evals_paused';
import { createShouldIncludeExplanations } from './online_evals/should_include_explanations';
import { OUR_AGENT_TEXT } from './online_evals/judges/agent_text';
import { collectKnowledgeReads } from './online_evals/judges/knowledge_reads';
import { isEvidenceToolCall } from './investigation_round';
import { obtainSandboxStepDefinition } from './step_definitions/obtain_sandbox';
import { composeHydrateNotificationsStepDefinition } from './step_definitions/compose_hydrate_notifications';
import { resolveModelStepDefinition } from './step_definitions/resolve_model';
import { wikiHydrateStepDefinition } from './step_definitions/wiki_hydrate';
import { memoryMaterializeToSandboxStepDefinition } from './step_definitions/memory_materialize_to_sandbox';
import { wikiOptimizeStepDefinition } from './step_definitions/wiki_optimize';
import { decisionTreeHydrateStepDefinition } from './step_definitions/decision_tree_hydrate';
import { decisionTreePrepareStepDefinition } from './step_definitions/decision_tree_prepare';
import { decisionTreeReinforceStepDefinition } from './step_definitions/decision_tree_reinforce';
import { memoryOptimizeStepDefinition } from './step_definitions/memory_optimize';
import { createWikiStore, registerWikiAiIndex } from './wiki/register_wiki';
import { registerMemoryAiIndex } from './memory/register_memory';
import { registerDecisionTreeTelemetryEvents, registerWikiTelemetryEvents } from './telemetry';
import { createMemoryPageStore } from './memory/page_store';
import { createDecisionTreeStore } from './decision_trees/store';
import { createKnowledgePurgeClient } from './purge/purge_client';
import { createKnowledgePurgeTasks, registerKnowledgePurgeTask } from './purge/purge_task';
import { registerDecisionTreeAiIndex } from './decision_trees/register_decision_trees';
import {
  createDetectionSnapshotSources,
  DETECTION_SNAPSHOT_SO_TYPES,
  registerDetectionSnapshotTask,
  removeDetectionSnapshotTask,
  reportAlertsEnteredPipeline,
  scheduleDetectionSnapshotTask,
  setupNightshiftTelemetry,
  type DetectionSnapshotContributor,
  type NightshiftTelemetryClient,
} from './telemetry';
import { getBoundInvestigationWorkflowId } from './lib/service_account/constants';
import { createTriggerEmitter, type TriggerEmitter } from './workflows/triggers/emit';
import { registerInvestigationsWorkflowTriggers } from './workflows/triggers/register_triggers';
import type { NightshiftAgentTypeOptions } from './agents/investigation';
import { registerInvestigationAgentType } from './agents/investigation';
import { registerFindingsRecorder } from './findings_recorder';
import { createRecorderProposals } from './findings_recorder/proposals_adapter';
import { createRecorderWorkspace } from './findings_recorder/workspace_tools';
import { registerDecisionTreeReinforcementAgentType } from './agents/decision_tree_reinforcement';
import { registerAssistantAgentType } from './agents/assistant';
import { getInvestigatorConnectorIds } from './agents/assistant/inherited_connectors';
import { createDecisionTreeTools } from './tools/decision_tree';
import { createOwnershipDecideTool } from './tools/ownership_decide/tool';
import { createOwnershipReportTool } from './tools/ownership_report/tool';
import { createOwnershipFindInGithubTool } from './tools/ownership_find_in_github/tool';
import type { GithubOwnerLookup } from './github/find_service_owner';
import { withRateLimitRetry } from './github/rate_limit';
import { createWikiWriteTool } from './tools/wiki_write/tool';
import { createOwnershipLookupTool } from './tools/ownership_lookup/tool';
// DEMO ONLY
import { createAutomationsListTool } from './tools/automations_list/tool';
import { createAutomationsProposeTool } from './tools/automations_propose/tool';
import { createTimeConverterTool } from './tools/time_converter/tool';
import { createSlackReadTool } from './tools/slack_read/tool';
import { registerNightshiftSkills } from './skills/register_skills';
import { createSandboxBashTool } from './tools/sandbox_bash/tool';
import { createSandboxViewFileTool } from './tools/sandbox_bash/view_file_tool';
import { createSandboxStrReplaceTool } from './tools/sandbox_bash/str_replace_tool';
import { createSandboxWriteFileTool } from './tools/sandbox_bash/write_file_tool';
import { createConnectorCredentialResolver } from './tools/sandbox_bash/connector_credentials';
import { createSandboxWorkspaceManager } from './tools/sandbox_bash/sandbox_workspace_manager';
import {
  createSandboxOutputRedactorProvider,
  withSandboxOutputRedaction,
} from './tools/sandbox_bash/sandbox_output_redaction';
import {
  checkSandboxAccess,
  createSandboxToolAvailability,
} from './tools/sandbox_bash/sandbox_tool_availability';
import {
  nightshiftCustomContextSavedObjectType,
  nightshiftOwnershipSavedObjectType,
  nightshiftSandboxAllowlistSavedObjectType,
  nightshiftAutomationSavedObjectType,
  nightshiftAutomationBudgetSavedObjectType,
  nightshiftInvestigationQuotaLedgerSavedObjectType,
  nightshiftInvestigationQuotaSettingsSavedObjectType,
  nightshiftScanStatusSavedObjectType,
  NIGHTSHIFT_AUTOMATION_BUDGET_SO_TYPE,
  NIGHTSHIFT_AUTOMATION_SO_TYPE,
  NIGHTSHIFT_SCAN_STATUS_SO_TYPE,
} from './saved_objects';
import { createScanJobManager } from './source_scan/scan_jobs';
import { createScanStatusStore } from './source_scan/scan_status_store';
import { createOnboardingClient } from './onboarding/onboarding_client';
import { createLocalElasticsearchConnectorLifecycleListener } from './onboarding/local_elasticsearch_connector';
import {
  createListSandboxConnectors,
  createListSandboxConnectorTypes,
} from './lib/list_sandbox_connectors';
import { createCustomContextClient } from './custom_context';
import { createSandboxAllowlistClient } from './sandbox_allowlist';
import { createInvestigationQuotaClient } from './lib/investigation_quotas';
import { createSlackTurnAdmissionCheck } from './lib/slack_turn_admission';
import { getNightshiftSettingsUrl } from './lib/notifications/notify_investigation_not_started';
import type {
  InvestigationQuotaCallback,
  NightshiftInvestigationsServerSetup,
  NightshiftInvestigationsServerStart,
  NightshiftInvestigationsSetupDeps,
  NightshiftInvestigationsStartDeps,
  SlackChannelBindingChecker,
} from './types';

type ManagedWorkflowsClient = Awaited<
  ReturnType<WorkflowsExtensionsServerPluginStart['initManagedWorkflowsClient']>
>;

export class NightshiftInvestigationsPlugin implements Plugin<
  NightshiftInvestigationsServerSetup,
  NightshiftInvestigationsServerStart,
  NightshiftInvestigationsSetupDeps,
  NightshiftInvestigationsStartDeps
> {
  private readonly logger: Logger;
  private workflowsManagement?: NightshiftInvestigationsSetupDeps['workflowsManagement'];
  private workflowsExtensionsStart?: NightshiftInvestigationsStartDeps['workflowsExtensions'];
  private spaces?: NightshiftInvestigationsStartDeps['spaces'];
  private ownershipClient?: OwnershipClient;
  private agentBuilder?: NightshiftInvestigationsStartDeps['agentBuilder'];
  private agenticInvestigations?: NightshiftInvestigationsStartDeps['agenticInvestigations'];
  private proposals?: NightshiftInvestigationsStartDeps['proposals'];
  private evals?: NightshiftInvestigationsStartDeps['evals'];
  private inference?: NightshiftInvestigationsStartDeps['inference'];
  private sandboxStart?: NightshiftInvestigationsStartDeps['sandbox'];
  private ruleRegistry?: NightshiftInvestigationsStartDeps['ruleRegistry'];
  private alertingVTwo?: NightshiftInvestigationsStartDeps['alertingVTwo'];
  private elasticsearch?: ElasticsearchServiceStart;
  private savedObjects?: CoreStart['savedObjects'];
  private uiSettings?: CoreStart['uiSettings'];
  private featureFlags?: CoreStart['featureFlags'];
  private actionsStart?: ActionsPluginStart;
  private nightshiftSources?: NightshiftInvestigationsStartDeps['nightshiftSources'];
  private isomerStart?: IsomerPluginStart;
  private cloudSetup?: NightshiftInvestigationsSetupDeps['cloud'];
  private esHosts: string[] = [];
  private securityStart?: NightshiftInvestigationsStartDeps['security'];
  private security?: CoreStart['security'];
  private coreStart?: CoreStart;
  private investigatorServiceAccountService?: InvestigatorServiceAccountService;
  private lockManager?: LockManagerService;
  /** The managed workflows client of this plugin, shared by startup installs and setup. */
  private managedWorkflowsClient?: Promise<ManagedWorkflowsClient>;
  private notificationRoutingService?: InvestigationAttachmentDocService<StoredNotificationRouting>;
  private investigationAvailability?: AvailabilityConfig;
  private wikiEnabled = false;
  private memoryEnabled = false;
  private investigationQuotaCallback?: InvestigationQuotaCallback;
  private telemetry?: NightshiftTelemetryClient;
  private taskManager?: NightshiftInvestigationsStartDeps['taskManager'];
  private detectionSnapshotContributor?: DetectionSnapshotContributor;
  private slackChannelBindingChecker?: SlackChannelBindingChecker;
  private decisionTreesEnabled = false;
  private assistantEnabled = false;

  constructor(private readonly ctx: PluginInitializerContext<NightshiftInvestigationsConfig>) {
    this.logger = ctx.logger.get();
  }

  setup(
    core: CoreSetup<NightshiftInvestigationsStartDeps, NightshiftInvestigationsServerStart>,
    plugins: NightshiftInvestigationsSetupDeps
  ): NightshiftInvestigationsServerSetup {
    this.workflowsManagement = plugins.workflowsManagement;
    this.lockManager = new LockManagerService(core, this.logger);
    const investigationLocator = plugins.share.url.locators.create(
      new InvestigationLocatorDefinition()
    );
    const settingsLocator = plugins.share.url.locators.create(
      new NightshiftSettingsLocatorDefinition()
    );
    registerInvestigationsWorkflowTriggers(plugins.workflowsExtensions);
    plugins.actions?.registerConnectorLifecycleListener(
      createLocalElasticsearchConnectorLifecycleListener({
        getInternalEsClient: async () => {
          const [coreStart] = await core.getStartServices();
          return coreStart.elasticsearch.client.asInternalUser;
        },
        logger: this.logger.get('local-elasticsearch-connector'),
      })
    );
    const isNightshiftEnabledSync = createIsNightshiftEnabledSync(core.getStartServices);
    const telemetry = setupNightshiftTelemetry({
      analytics: core.analytics,
      logger: this.logger.get('telemetry'),
    });
    this.telemetry = telemetry;
    plugins.alerting?.enableAlertStatusChanged({
      isEnabled: async () => isNightshiftEnabledSync(),
    });
    plugins.alertingVTwo?.enableAlertStatusChanged({
      isEnabled: async () => isNightshiftEnabledSync(),
      onStatusChanges: async (payloads) => reportAlertsEnteredPipeline(payloads, telemetry),
    });
    // Single choke point for sandbox access: tools and workflow steps resolve the sandbox through
    // this, so nothing can reach the sandbox service while `nightshift.enabled` is off.
    const getGatedSandboxStart = createGatedSandboxStart({
      getSandboxStart: () => this.sandboxStart,
      getAudit: () => this.security?.audit,
      isNightshiftEnabled: isNightshiftEnabledSync,
      logger: this.logger.get('sandbox'),
    });
    registerKnowledgePurgeTask({
      taskManager: plugins.taskManager,
      createClient: async ({ request, spaceId, signal }) =>
        this.createPurgeClient({ request, spaceId, signal }),
      logger: this.logger.get('purge'),
    });
    registerDetectionSnapshotTask({
      taskManager: plugins.taskManager,
      getDeps: async (request) => {
        const [coreStart] = await core.getStartServices();
        return {
          analytics: coreStart.analytics,
          sources: createDetectionSnapshotSources({
            request,
            esClient: coreStart.elasticsearch.client.asInternalUser,
            soRepository: coreStart.savedObjects.createInternalRepository(
              DETECTION_SNAPSHOT_SO_TYPES
            ),
            listSpaceIds: this.listNightshiftSpaceIds,
            alertingVTwo: this.alertingVTwo,
            actions: this.actionsStart,
            isMemoryEnabled: this.memoryEnabled,
            contributor: this.detectionSnapshotContributor,
            logger: this.logger.get('telemetry'),
          }),
          logger: this.logger.get('telemetry'),
        };
      },
    });
    for (const judge of getInvestigationRoundJudges({
      agentText: OUR_AGENT_TEXT,
      collectKnowledgeReads,
      isEvidenceToolCall,
    })) {
      plugins.evals?.registerEvaluator(judge);
    }

    this.wikiEnabled = this.ctx.config.get().wiki.enabled;
    this.memoryEnabled = this.ctx.config.get().memory.enabled;
    if (this.wikiEnabled) {
      registerWikiAiIndex(plugins.contextEngine, this.logger.get('wiki'));
      registerWikiTelemetryEvents(core.analytics);
    }
    if (this.memoryEnabled) {
      registerMemoryAiIndex(plugins.contextEngine, this.logger.get('memory'));
    }

    this.decisionTreesEnabled =
      this.ctx.config.get().decision_trees.enabled && Boolean(plugins.sandbox?.isAvailable);
    if (this.decisionTreesEnabled) {
      registerDecisionTreeAiIndex(plugins.contextEngine, this.logger.get('decision_trees'));
      registerDecisionTreeTelemetryEvents(core.analytics);
    }

    core.savedObjects.registerType(nightshiftAutomationSavedObjectType);
    core.savedObjects.registerType(nightshiftAutomationBudgetSavedObjectType);
    core.savedObjects.registerType(nightshiftCustomContextSavedObjectType);
    // Registered but unused: ownership records live in `.kibana-nightshift-ownership` (path A).
    // Keep the type so older nodes / leftover SOs do not explode on bootstrap until purged.
    core.savedObjects.registerType(nightshiftOwnershipSavedObjectType);
    core.savedObjects.registerType(nightshiftSandboxAllowlistSavedObjectType);
    core.savedObjects.registerType(nightshiftInvestigationQuotaSettingsSavedObjectType);
    core.savedObjects.registerType(nightshiftInvestigationQuotaLedgerSavedObjectType);
    core.savedObjects.registerType(nightshiftScanStatusSavedObjectType);
    // One per process: a scan runs here, and its status is saved per connector as it goes.
    const scanJobs = createScanJobManager({ logger: this.logger.get('source_scan') });

    const sandboxAllowlistClient = createSandboxAllowlistClient({
      getDeps: () => ({ savedObjects: this.savedObjects, spaces: this.spaces }),
    });

    const investigationQuotaClient = createInvestigationQuotaClient({
      getDeps: () => ({ savedObjects: this.savedObjects, security: this.securityStart }),
      logger: this.logger.get('investigation_quotas'),
    });
    this.investigationQuotaCallback = (trigger) => investigationQuotaClient.consume(trigger);

    const lookupSeenServices = createSeenInDataLookup({
      logger: this.logger.get('ownership', 'seen_in_data'),
    });
    const ownershipStore = createOwnershipEsStore({
      getEsClient: () => {
        if (!this.elasticsearch) {
          throw new Error('elasticsearch is not available — plugin start() has not been called');
        }
        return this.elasticsearch.client.asInternalUser;
      },
      logger: this.logger.get('ownership', 'store'),
    });
    const ownershipClient = createOwnershipClient({
      getDeps: () => ({
        savedObjects: this.savedObjects,
        security: this.security,
        spaces: this.spaces,
        uiSettings: this.uiSettings,
      }),
      getStore: () => ownershipStore,
    });
    this.ownershipClient = ownershipClient;

    const customContextClient = createCustomContextClient({
      getDeps: () => ({
        featureFlags: this.featureFlags,
        savedObjects: this.savedObjects,
        security: this.security,
        securityPlugin: this.securityStart,
        spaces: this.spaces,
      }),
    });

    this.cloudSetup = plugins.cloud;
    core.elasticsearch.legacy.config$.subscribe((config) => {
      this.esHosts = config.hosts;
    });
    const onboardingClient = createOnboardingClient({
      getDeps: () => ({
        workflowsManagement: this.workflowsManagement,
        spaces: this.spaces,
        agentBuilder: this.agentBuilder,
        agentAvailability: this.getInvestigationAvailability(),
        assistantEnabled: this.assistantEnabled,
        actions: this.actionsStart,
        elasticsearch: this.elasticsearch,
        cloud: this.cloudSetup,
        esHosts: this.esHosts,
      }),
      logger: this.logger.get('onboarding'),
      ensureFailureSweep: this.ensureFailureSweep,
    });

    const listSandboxConnectors = createListSandboxConnectors({
      getActions: () => this.actionsStart,
    });
    // The person's GitHub connector, to look up who owns a service there. Undefined without one.
    const getGithubOwnerLookup = async (
      request: KibanaRequest
    ): Promise<GithubOwnerLookup | undefined> => {
      const connector = (await listSandboxConnectors(request)).find(
        ({ connector_type_id: type }) => type === '.github'
      );
      const actions = this.actionsStart;
      if (!connector || !actions) return undefined;
      return {
        connectorId: connector.id,
        connectorName: connector.name,
        callTool: withRateLimitRetry(async (name, args) => {
          const client = await actions.getActionsClientWithRequest(request);
          return client.execute({
            actionId: connector.id,
            params: { subAction: 'callTool', subActionParams: { name, arguments: args } },
          });
        }),
      };
    };
    const listSandboxConnectorTypes = createListSandboxConnectorTypes({
      getActions: () => this.actionsStart,
    });

    const getTriggerEmitter = (request: KibanaRequest): TriggerEmitter | undefined =>
      createTriggerEmitter({
        workflowsExtensions: this.workflowsExtensionsStart,
        request,
        logger: this.logger,
      });

    plugins.workflowsExtensions?.registerManagedWorkflowOwner(
      NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER
    );

    if (plugins.agentBuilder) {
      notificationRoutingAttachment.registerAttachmentType(plugins.agentBuilder, {
        getService: () => this.getNotificationRoutingService(),
        assertCanRead: async () => {},
        assertCanReadConversation: async (request, conversationId) => {
          if (!this.agentBuilder) {
            throw new Error('agentBuilder is not available');
          }
          const conversations = await this.agentBuilder.conversations.getScopedClient({ request });
          await conversations.get(conversationId);
        },
        logger: this.logger,
      });
      plugins.agentBuilder.callbacks.registerOnBeforeNewConversation(
        createSlackTurnAdmissionCheck({
          getQuotaCallback: () => this.investigationQuotaCallback,
          getSettingsUrl: (spaceId) =>
            getNightshiftSettingsUrl({
              locator: settingsLocator,
              spaceId,
              kibanaUrl: core.http.basePath.publicBaseUrl,
            }),
          logger: this.logger,
        })
      );
      const config = this.ctx.config.get();
      const nightshiftAgentOptions: NightshiftAgentTypeOptions = {
        sandboxEnabled: plugins.sandbox?.isAvailable ?? false,
        wikiEnabled: this.wikiEnabled,
        memoryEnabled: this.memoryEnabled,
        learningEnabled: config.learning.enabled,
        investigationToolsEnabled: Boolean(plugins.agenticInvestigations),
        proposalsEnabled: Boolean(plugins.proposals),
        getCustomContextInstructions: ({ request, spaceId }) =>
          customContextClient.getInstructions(request, spaceId),
        logger: this.logger.get('agent_types'),
      };
      registerInvestigationAgentType(plugins.agentBuilder, {
        ...nightshiftAgentOptions,
        decisionTreesEnabled: this.decisionTreesEnabled,
      });
      if (plugins.agenticInvestigations && config.findings_recorder.enabled) {
        const getRecorderOutputRedactor = createSandboxOutputRedactorProvider({
          getDeps: () => ({ actions: this.actionsStart }),
          logger: this.logger.get('findings_recorder', 'output_redaction'),
        });
        // Records summary, severity, hypotheses and impact from outside the agent, so the
        // investigator needs no recording tools. Every dependency is read lazily: hooks are
        // registered in setup() but only run once the plugin has started.
        registerFindingsRecorder({
          agentBuilder: plugins.agentBuilder,
          deps: {
            getAgentBuilder: () => this.agentBuilder,
            getInference: () => this.inference,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            getAgenticInvestigations: () => this.agenticInvestigations,
            getOwnership: () => this.ownershipClient,
            getGithubOwnerLookup,
            telemetry,
            // The final pass proposes actions for a person to decide, as the investigator's
            // `proposals.create` tool did, and sees which ones the conversation already has.
            getProposals: () =>
              this.proposals
                ? createRecorderProposals({
                    proposals: this.proposals,
                    getSpaceId: (request) =>
                      this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
                  })
                : undefined,
            // The final pass reads the investigation's own workspace (read-only), through the
            // same gate and output redaction as the investigator's tools.
            // The final pass proposes actions for a person to decide, as the investigator's
            // `proposals.create` tool did, and sees which ones the conversation already has.
            getWorkspace: async ({ request, conversationId, allowedConnectorIds }) => {
              const sandboxStart = getGatedSandboxStart();
              if (!sandboxStart) return undefined;
              // The same per-request check the investigator's sandbox tools pass: a user who may
              // not use the sandbox must not have its files read on their behalf either.
              const spaceId = this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;
              const access = await checkSandboxAccess({
                request,
                spaceId,
                featureFlags: this.featureFlags,
                security: this.securityStart,
              });
              if (access.status !== 'available') return undefined;
              const redactor = await getRecorderOutputRedactor({
                request,
                allowedConnectorIds,
                resolvedCredentials: new Map(),
              });
              return createRecorderWorkspace({
                // The request is the investigation's, so the audit events name its user or
                // service account, and the space comes from it as for the investigator's tools.
                session: sandboxStart.getSession(request, conversationId, {
                  type: 'findings_recorder',
                }),
                redactor,
              });
            },
            logger: this.logger.get('findings_recorder'),
          },
          logger: this.logger.get('findings_recorder'),
        });
      }
      plugins.agentBuilder.tools.register(createTimeConverterTool());
      plugins.agentBuilder.tools.register(
        createOwnershipReportTool({ getOwnership: () => this.ownershipClient })
      );
      plugins.agentBuilder.tools.register(
        createOwnershipDecideTool({ getOwnership: () => this.ownershipClient })
      );
      plugins.agentBuilder.tools.register(
        createOwnershipFindInGithubTool({
          getOwnership: () => this.ownershipClient,
          getGithubOwnerLookup,
          logger: this.logger.get('ownership_find_in_github'),
        })
      );
      plugins.agentBuilder.tools.register(
        createOwnershipLookupTool({
          getOwnership: () => this.ownershipClient,
          getConversations: async (request) =>
            this.agentBuilder?.conversations.getScopedClient({ request }),
          getAgenticInvestigations: () => this.agenticInvestigations,
        })
      );
      plugins.agentBuilder.tools.register(
        createWikiWriteTool({
          isWikiEnabled: () => this.wikiEnabled,
          getOwnership: () => this.ownershipClient,
          getWikiPageStore: (request) => {
            if (!this.wikiEnabled || !this.elasticsearch) {
              return undefined;
            }
            return createWikiStore({
              esClient: this.elasticsearch.client.asScoped(request).asCurrentUser,
              logger: this.logger.get('wiki'),
              spaceId: this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
            });
          },
        })
      );
      // DEMO ONLY: the assistant lists a team's automations and proposes disabled ones.
      const getAutomationSpaceId = (request: KibanaRequest) =>
        this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;
      plugins.agentBuilder.tools.register(
        createAutomationsListTool({
          getOwnership: () => this.ownershipClient,
          getAutomationsSoClient: this.getAutomationsSoClient,
          getSpaceId: getAutomationSpaceId,
        })
      );
      plugins.agentBuilder.tools.register(
        createAutomationsProposeTool({
          getOwnership: () => this.ownershipClient,
          getAutomationsSoClient: this.getAutomationsSoClient,
          getWorkflowsManagement: () => this.workflowsManagement,
          getSpaceId: getAutomationSpaceId,
          getInvestigatorServiceAccountService: this.getInvestigatorServiceAccountService,
          isUniversalAlertingAvailable: () => this.alertingVTwo !== undefined,
          getSlackChannelBindingChecker: () => this.slackChannelBindingChecker,
          logger: this.logger.get('automations_propose'),
        })
      );
      const sandboxToolAvailability = createSandboxToolAvailability({
        getDeps: () => ({ featureFlags: this.featureFlags, security: this.securityStart }),
      });
      plugins.agentBuilder.tools.register({
        ...createSlackReadTool({ getActions: () => this.actionsStart }),
        availability: sandboxToolAvailability,
      });
      // DEMO ONLY: skills the assistant loads to set up a team's automations or onboarding.
      registerNightshiftSkills({
        agentBuilder: plugins.agentBuilder,
        availability: sandboxToolAvailability,
      });
      if (this.decisionTreesEnabled) {
        registerDecisionTreeReinforcementAgentType(plugins.agentBuilder);
      }
      if (plugins.sandbox?.isAvailable) {
        registerAssistantAgentType(plugins.agentBuilder, {
          ...nightshiftAgentOptions,
          // Types register in setup but resolve after start, so read the start contract lazily.
          getInheritedConnectorIds: ({ request }) =>
            getInvestigatorConnectorIds({ agentBuilder: this.agentBuilder, request }),
        });
        this.assistantEnabled = true;
      }

      if (plugins.sandbox?.isAvailable) {
        const sandboxLogger = this.logger.get('sandbox');

        // Tools are registered in setup() but only run after start(), so read start deps lazily.
        const getSandboxStart = getGatedSandboxStart;
        const sandboxWorkspaceManager = createSandboxWorkspaceManager({
          getDeps: () => ({ actions: this.actionsStart }),
          logger: sandboxLogger,
        });
        const resolveConnectorCredentials = createConnectorCredentialResolver({
          getDeps: () => ({ actions: this.actionsStart }),
          logger: sandboxLogger.get('connector_credentials'),
        });
        const outputRedactionLogger = sandboxLogger.get('output_redaction');
        const redaction = {
          getOutputRedactor: createSandboxOutputRedactorProvider({
            getDeps: () => ({ actions: this.actionsStart }),
            logger: outputRedactionLogger,
          }),
          logger: outputRedactionLogger,
        };
        const { agentBuilder } = plugins;
        const registerSandboxTool = <TSchema extends ZodObject>(
          tool: BuiltinToolDefinition<TSchema>
        ) =>
          agentBuilder.tools.register({
            ...withSandboxOutputRedaction(tool, redaction),
            availability: sandboxToolAvailability,
          });

        registerSandboxTool(
          createSandboxBashTool({
            getSandboxStart,
            sandboxWorkspaceManager,
            resolveConnectorCredentials,
            sandboxAllowlistClient,
            logger: sandboxLogger,
          })
        );
        registerSandboxTool(
          createSandboxViewFileTool({
            getSandboxStart,
            sandboxWorkspaceManager,
            logger: sandboxLogger,
          })
        );
        registerSandboxTool(
          createSandboxStrReplaceTool({
            getSandboxStart,
            sandboxWorkspaceManager,
            logger: sandboxLogger,
          })
        );
        registerSandboxTool(
          createSandboxWriteFileTool({
            getSandboxStart,
            sandboxWorkspaceManager,
            logger: sandboxLogger,
          })
        );

        if (this.decisionTreesEnabled) {
          const decisionTreeLogger = this.logger.get('decision_trees');
          const getSpaceId = (request: KibanaRequest) =>
            this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;
          for (const tool of createDecisionTreeTools({
            getSandboxStart,
            connectorNames: [],
            getSpaceId,
            getUsername: (req: KibanaRequest) => this.security?.authc.getCurrentUser(req)?.username,
            analytics: core.analytics,
            logger: decisionTreeLogger,
          })) {
            plugins.agentBuilder.tools.register(tool);
          }
        }
      }
    }

    if (plugins.workflowsManagement) {
      if (plugins.workflowsExtensions) {
        plugins.workflowsExtensions.registerStepDefinition(
          triggerInvestigationStepDefinition(
            this.getInvestigationsClient,
            this.getAutomationsSoClient,
            this.getAlertsClient,
            this.getEpisodeLookup,
            () => this.actionsStart,
            settingsLocator,
            telemetry
          )
        );
        plugins.workflowsExtensions.registerStepDefinition(
          followUpRecoveredAlertStepDefinition(this.getInvestigationsClient)
        );
        const isOnlineEvalsPaused = createIsOnlineEvalsPaused(core.getStartServices);
        const shouldIncludeExplanations = createShouldIncludeExplanations(core.getStartServices);
        plugins.workflowsExtensions.registerStepDefinition(
          classifyOnlineEvalsRoundStepDefinition({
            getAgentBuilder: () => this.agentBuilder,
            isEvalsAvailable: () => this.evals !== undefined,
            isPaused: isOnlineEvalsPaused,
            telemetry,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          scoreOnlineEvalsRoundStepDefinition({
            getAgentBuilder: () => this.agentBuilder,
            getEvaluate: () => this.evals?.evaluate,
            resolveJudgeConnectorId: (request) => {
              if (!this.inference || !this.savedObjects || !this.uiSettings) {
                throw new Error('Nightshift model resolution is unavailable');
              }
              return resolveNightshiftModelForRequest({
                request,
                inference: this.inference,
                savedObjects: this.savedObjects,
                uiSettings: this.uiSettings,
                step: 'onlineEvalsJudge',
              });
            },
            isPaused: isOnlineEvalsPaused,
            shouldIncludeExplanations,
            telemetry,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
          })
        );
        // `agentBuilder` is only available from `start()`, so the step resolves it lazily.
        plugins.workflowsExtensions.registerStepDefinition(
          ensureInvestigationAgentStepDefinition({
            getAgentBuilder: () => this.agentBuilder,
            getAgentAvailability: () => this.getInvestigationAvailability(),
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          resolveModelStepDefinition({
            getInference: () => this.inference,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            logger: this.logger.get('resolve_model'),
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          sendNotificationsStepDefinition({
            investigationLocator,
            getInvestigationsClient: this.getInvestigationsClient,
            getActions: () => this.actionsStart,
            getIsomerRuntime: this.getIsomerRuntime,
            getRoutingClient: this.getNotificationRoutingClient,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          sweepInvestigationFailuresStepDefinition({
            investigationLocator,
            getInvestigationsClient: this.getInvestigationsClient,
            getActions: () => this.actionsStart,
            getIsomerRuntime: this.getIsomerRuntime,
            getRoutingClient: this.getNotificationRoutingClient,
            getAutomationsSoClient: this.getAutomationsSoClient,
            getTriggerEmitter,
            getWorkflowsManagement: () => this.workflowsManagement,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          handleInvestigationFailureStepDefinition({
            investigationLocator,
            getInvestigationsClient: this.getInvestigationsClient,
            getActions: () => this.actionsStart,
            getIsomerRuntime: this.getIsomerRuntime,
            getRoutingClient: this.getNotificationRoutingClient,
            getAutomationsSoClient: this.getAutomationsSoClient,
            getTriggerEmitter,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          renderSlackMessageStepDefinition({
            investigationLocator,
            getInvestigationsClient: this.getInvestigationsClient,
            getIsomerRuntime: this.getIsomerRuntime,
          })
        );
        // Registered even when disabled: the combined workflow no-ops a writer branch instead
        // of failing on an unknown step type, and obtain runs first to hand both writers a sandbox.
        plugins.workflowsExtensions.registerStepDefinition(
          obtainSandboxStepDefinition({
            getSandboxStart: getGatedSandboxStart,
            logger: this.logger.get('sandbox'),
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          wikiHydrateStepDefinition({
            getSandboxStart: getGatedSandboxStart,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            analytics: core.analytics,
            logger: this.logger.get('wiki'),
            isEnabled: () => this.wikiEnabled,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          memoryMaterializeToSandboxStepDefinition({
            getSandboxStart: getGatedSandboxStart,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            logger: this.logger.get('memory'),
            isEnabled: () => this.memoryEnabled,
            telemetry,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          composeHydrateNotificationsStepDefinition({
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
          })
        );
        // Registered unconditionally: the combined materialize workflow installs with Wiki,
        // Memory, or decision trees, so a trees-off install would otherwise reference an unknown
        // step type. The handler no-ops on the flag instead, matching wiki/memory above.
        plugins.workflowsExtensions.registerStepDefinition(
          decisionTreeHydrateStepDefinition({
            getSandboxStart: getGatedSandboxStart,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            analytics: core.analytics,
            logger: this.logger.get('decision_trees'),
            isEnabled: () => this.decisionTreesEnabled,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          wikiOptimizeStepDefinition({
            getAgentBuilder: () => this.agentBuilder,
            getInference: () => this.inference,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            analytics: core.analytics,
            telemetry,
            logger: this.logger.get('wiki'),
            isEnabled: () => this.wikiEnabled,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          memoryOptimizeStepDefinition({
            getAgentBuilder: () => this.agentBuilder,
            getInference: () => this.inference,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            logger: this.logger.get('memory'),
            isEnabled: () => this.memoryEnabled,
            telemetry,
          })
        );
        // Registered unconditionally for the same reason as the tree hydrate above: the
        // combined optimize workflow installs with Wiki, Memory, or decision trees and now
        // runs the reinforcement phase too. The handler no-ops on the flag.
        plugins.workflowsExtensions.registerStepDefinition(
          decisionTreePrepareStepDefinition({
            getAgentBuilder: () => this.agentBuilder,
            getInference: () => this.inference,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            logger: this.logger.get('decision_trees'),
            isEnabled: () => this.decisionTreesEnabled,
            telemetry,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          decisionTreeReinforceStepDefinition({
            getAgentBuilder: () => this.agentBuilder,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            isEnabled: () => this.decisionTreesEnabled,
            telemetry,
          })
        );
        plugins.workflowsExtensions.registerStepDefinition(
          scoreMemoryOnlineEvalsStepDefinition({
            getAgentBuilder: () => this.agentBuilder,
            getEvaluate: () => this.evals?.evaluate,
            getSavedObjects: () => this.savedObjects,
            getUiSettings: () => this.uiSettings,
            isPaused: isOnlineEvalsPaused,
            shouldIncludeExplanations,
            telemetry,
            logger: this.logger.get('online_evals'),
            isEnabled: () => this.wikiEnabled || this.memoryEnabled || this.decisionTreesEnabled,
          })
        );
      }

      registerRoutes({
        repository: nightshiftInvestigationsRouteRepository,
        dependencies: {
          getInvestigationsClient: this.getInvestigationsClient,
          getTriggerEmitter,
          getAlertsClient: this.getAlertsClient,
          getEpisodeLookup: this.getEpisodeLookup,
          getAutomationsSoClient: this.getAutomationsSoClient,
          getWorkflowsManagement: () => this.workflowsManagement,
          getUserProfileService: async () => {
            const [start] = await core.getStartServices();
            return start.userProfile;
          },
          isUniversalAlertingAvailable: () => this.alertingVTwo !== undefined,
          getSlackChannelBindingChecker: () => this.slackChannelBindingChecker,
          isWikiEnabled: () => this.wikiEnabled,
          listSandboxConnectors,
          executeConnector: async (
            request: KibanaRequest,
            connectorId: string,
            params: Record<string, unknown>
          ) => {
            if (!this.actionsStart) {
              return {
                status: 'error',
                message: 'Connectors are not available in this deployment',
              };
            }
            const actionsClient = await this.actionsStart.getActionsClientWithRequest(request);
            return actionsClient.execute({ actionId: connectorId, params });
          },
          getConnectorSandboxCredentials: async (request: KibanaRequest, connectorId: string) => {
            if (!this.actionsStart) {
              throw new Error('Connectors are not available in this deployment');
            }
            const actionsClient = await this.actionsStart.getActionsClientWithRequest(request);
            const { headers, hosts } = await actionsClient.getSandboxCredentials({
              id: connectorId,
            });
            return { headers, hosts };
          },
          listSandboxConnectorTypes,
          sandboxAllowlistClient,
          customContextClient,
          ownershipClient,
          getSeenServices: (request: KibanaRequest) => {
            if (!this.elasticsearch) {
              throw new Error(
                'elasticsearch is not available — plugin start() has not been called'
              );
            }
            return lookupSeenServices(
              this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
              // Without a user (an API key or a service), the cache is shared by none.
              this.security?.authc.getCurrentUser(request)?.profile_uid ??
                this.security?.authc.getCurrentUser(request)?.username ??
                `anonymous-${request.id}`,
              this.elasticsearch.client.asScoped(request).asCurrentUser
            );
          },
          getRoutingDeps: async (request: KibanaRequest) => {
            const agentBuilder = this.agentBuilder;
            const agenticInvestigations = this.agenticInvestigations;
            if (!agentBuilder || !agenticInvestigations) {
              return undefined;
            }
            return {
              conversations: await agentBuilder.conversations.getScopedClient({ request }),
              ownership: ownershipClient,
              request,
              alertServices: (conversationId: string) =>
                readAlertServices(agenticInvestigations, request, conversationId),
            };
          },
          reapplyOwnership: async (
            request: KibanaRequest,
            services?: string[],
            options?: { openOnly?: boolean; clearWhenUnowned?: boolean }
          ) => {
            if (!this.agentBuilder || !this.agenticInvestigations) {
              return { examined: 0, updated: 0, skipped_person_set: 0, no_owner: 0 };
            }
            return reapplyOwnership({
              request,
              agentBuilder: this.agentBuilder,
              agenticInvestigations: this.agenticInvestigations,
              ownership: ownershipClient,
              services,
              ...options,
              logger: this.logger,
            });
          },
          investigationQuotaClient,
          onboardingClient,
          getWikiPageStore: (request: KibanaRequest) => {
            if (!this.elasticsearch) {
              throw new Error(
                'elasticsearch is not available — plugin start() has not been called'
              );
            }
            return createWikiStore({
              esClient: this.elasticsearch.client.asScoped(request).asCurrentUser,
              logger: this.logger.get('wiki'),
              spaceId: this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
            });
          },
          isDecisionTreesEnabled: () => this.decisionTreesEnabled,
          getDecisionTreeStore: (request: KibanaRequest) => {
            if (!this.elasticsearch) {
              throw new Error(
                'elasticsearch is not available — plugin start() has not been called'
              );
            }
            return createDecisionTreeStore({
              esClient: this.elasticsearch.client.asScoped(request).asCurrentUser,
              logger: this.logger.get('decision_trees'),
              spaceId: this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
            });
          },
          isMemoryEnabled: () => this.memoryEnabled,
          getInvestigatorServiceAccountService: this.getInvestigatorServiceAccountService,
          getSpaceId: (request: KibanaRequest) =>
            this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
          getMemoryPageStore: (request: KibanaRequest) => {
            if (!this.elasticsearch) {
              throw new Error(
                'elasticsearch is not available — plugin start() has not been called'
              );
            }
            return createMemoryPageStore({
              esClient: this.elasticsearch.client.asScoped(request).asCurrentUser,
              logger: this.logger.get('memory'),
              spaceId: this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
            });
          },
          getKnowledgePurgeClient: (request: KibanaRequest) =>
            this.createPurgeClient({
              request,
              spaceId: this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
            }),
          knowledgePurgeTasks: createKnowledgePurgeTasks(
            this.getTaskManager,
            this.logger.get('purge')
          ),
          scanJobs,
          getScanStatusStore: (request: KibanaRequest) => {
            if (!this.savedObjects) {
              throw new Error('savedObjects is not available — plugin start() has not been called');
            }
            // Access is authorized by the route privileges, so the security extension is skipped
            // (as for the ownership records).
            return createScanStatusStore({
              client: this.savedObjects
                .getScopedClient(request, {
                  excludedExtensions: [SECURITY_EXTENSION_ID],
                  includedHiddenTypes: [NIGHTSHIFT_SCAN_STATUS_SO_TYPE],
                })
                .asScopedToNamespace(
                  this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID
                ),
            });
          },
        },
        core,
        logger: this.logger,
        runDevModeChecks: false,
      });
    } else {
      this.logger.warn(
        'workflowsManagement is not available — nightshift investigations routes will not be registered'
      );
    }

    return {
      registerDetectionSnapshotContributor: (contributor) => {
        if (this.detectionSnapshotContributor) {
          throw new Error('Detection snapshot contributor is already registered');
        }
        this.detectionSnapshotContributor = contributor;
      },
      registerSlackChannelBindingChecker: (checker) => {
        if (this.slackChannelBindingChecker) {
          throw new Error('Slack channel binding checker is already registered');
        }
        this.slackChannelBindingChecker = checker;
      },
    };
  }

  start(
    coreStart: CoreStart,
    plugins: NightshiftInvestigationsStartDeps
  ): NightshiftInvestigationsServerStart {
    this.spaces = plugins.spaces;
    this.workflowsExtensionsStart = plugins.workflowsExtensions;
    this.agentBuilder = plugins.agentBuilder;
    this.agenticInvestigations = plugins.agenticInvestigations;
    this.proposals = plugins.proposals;
    this.evals = plugins.evals;
    this.inference = plugins.inference;
    this.sandboxStart = plugins.sandbox;
    this.ruleRegistry = plugins.ruleRegistry;
    this.alertingVTwo = plugins.alertingVTwo;
    this.elasticsearch = coreStart.elasticsearch;
    this.savedObjects = coreStart.savedObjects;
    this.uiSettings = coreStart.uiSettings;
    this.featureFlags = coreStart.featureFlags;
    this.actionsStart = plugins.actions;
    this.nightshiftSources = plugins.nightshiftSources;
    this.taskManager = plugins.taskManager;
    this.isomerStart = plugins.isomer;
    this.securityStart = plugins.security;
    this.security = coreStart.security;
    this.coreStart = coreStart;
    this.notificationRoutingService = notificationRoutingAttachment.createService({
      esClient: coreStart.elasticsearch.client.asInternalUser,
      logger: this.logger,
    });

    // Installed here so the agent is visible in the Agent Builder UI before the first run.
    if (plugins.agentBuilder) {
      const { agentBuilder } = plugins;
      void installInvestigationAgent({
        agentBuilder,
        spaceId: DEFAULT_SPACE_ID,
        availability: this.getInvestigationAvailability(),
        // Users pick the assistant when it exists and reach the investigator through investigations.
        hidden: this.assistantEnabled,
      }).catch((err) => {
        this.logger.error(`Failed to install investigation agent in default space: ${err.message}`);
      });
      if (this.assistantEnabled) {
        void installAssistantAgent({
          agentBuilder,
          spaceId: DEFAULT_SPACE_ID,
          availability: this.getInvestigationAvailability(),
        }).catch((err) => {
          this.logger.error(`Failed to install assistant agent in default space: ${err.message}`);
        });
      }
    }

    if (plugins.workflowsExtensions) {
      this.managedWorkflowsClient = plugins.workflowsExtensions.initManagedWorkflowsClient(
        NIGHTSHIFT_INVESTIGATIONS_MANAGED_WORKFLOW_OWNER
      );
      this.installManagedWorkflows(this.managedWorkflowsClient).catch((err) => {
        this.logger.error(
          `Failed to install nightshift investigations managed workflows: ${err.message}`
        );
      });
    }

    return {
      getInvestigationsClient: this.getInvestigationsClient,
      isInvestigationAvailable: (request) =>
        isInvestigationRunAvailable({
          request,
          featureFlags: coreStart.featureFlags,
          agentBuilder: this.agentBuilder,
          inference: this.inference,
          agenticInvestigations: this.agenticInvestigations,
          proposals: this.proposals,
          logger: this.logger,
          spaces: this.spaces,
          workflowsExtensions: this.workflowsExtensionsStart,
          workflowsManagement: this.workflowsManagement,
          isServiceAccountExecutionEnabled: this.isServiceAccountExecutionEnabled,
        }),
      isAssistantEnabled: () => this.assistantEnabled,
    };
  }

  private createPurgeClient = ({
    request,
    spaceId,
    signal,
  }: {
    request: KibanaRequest;
    spaceId: string;
    signal?: AbortSignal;
  }) => {
    if (!this.elasticsearch) {
      throw new Error('elasticsearch is not available — plugin start() has not been called');
    }
    return createKnowledgePurgeClient({
      esClient: this.elasticsearch.client.asScoped(request).asCurrentUser,
      logger: this.logger.get('purge'),
      spaceId,
      getConversations: async () => this.agentBuilder?.conversations.getScopedClient({ request }),
      signal,
    });
  };

  private getTaskManager = () => {
    if (!this.taskManager) {
      throw new Error('taskManager is not available — plugin start() has not been called');
    }
    return this.taskManager;
  };

  /** Spaces whose investigation entry point is installed, which is what reads as set up. */
  private listNightshiftSpaceIds = async (): Promise<string[]> => {
    const client = await this.managedWorkflowsClient;
    const states = client ? await client.listInstalledWorkflowStates() : [];
    return states
      .filter(({ workflowId, spaceId }) => workflowId === getBoundInvestigationWorkflowId(spaceId))
      .map(({ spaceId }) => spaceId);
  };

  private getNightshiftSources = () => {
    if (!this.nightshiftSources) {
      throw new Error('nightshiftSources is not available — plugin start() has not been called');
    }
    return this.nightshiftSources;
  };

  /** Created once so every `agents.ensure` call registers the same gate; deps read lazily. */
  private getInvestigationAvailability = (): AvailabilityConfig => {
    this.investigationAvailability ??= createInvestigationAvailability({
      getDeps: () => {
        if (!this.featureFlags) {
          return undefined;
        }
        return {
          featureFlags: this.featureFlags,
          agentBuilder: this.agentBuilder,
          inference: this.inference,
          agenticInvestigations: this.agenticInvestigations,
          proposals: this.proposals,
          logger: this.logger,
          spaces: this.spaces,
          workflowsExtensions: this.workflowsExtensionsStart,
          workflowsManagement: this.workflowsManagement,
          isServiceAccountExecutionEnabled: this.isServiceAccountExecutionEnabled,
        };
      },
    });
    return this.investigationAvailability;
  };

  private ensureFailureSweep = async (request: KibanaRequest, spaceId: string): Promise<void> =>
    createEnsureFailureSweep({
      getWorkflowsManagement: () => this.workflowsManagement,
      getManagedWorkflowsClient: async () => {
        if (!this.managedWorkflowsClient) throw new Error('Managed workflows are unavailable');
        return this.managedWorkflowsClient;
      },
      logger: this.logger,
    })(request, spaceId);

  private getInvestigationsClient = (request: KibanaRequest, spaceId?: string) => {
    if (!this.featureFlags) {
      throw new Error('featureFlags is not available — plugin start() has not been called');
    }
    const resolvedSpaceId =
      spaceId ?? this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;

    return new NightshiftInvestigationsClient({
      request,
      workflowsManagement: this.workflowsManagement,
      spaces: this.spaces,
      logger: this.logger,
      spaceIdOverride: spaceId,
      ensureFailureSweep: () => this.ensureFailureSweep(request, resolvedSpaceId),
      agentBuilder: this.agentBuilder,
      agenticInvestigations: this.agenticInvestigations,
      agentAvailability: this.getInvestigationAvailability(),
      assistantEnabled: this.assistantEnabled,
      investigationQuotaCallback: this.investigationQuotaCallback,
      telemetry: this.telemetry,
      inference: this.inference,
      savedObjects: this.savedObjects,
      uiSettings: this.uiSettings,
      isServiceAccountExecutionEnabled: this.isServiceAccountExecutionEnabled,
      ownership: this.ownershipClient,
      isAvailable: (connectorId) =>
        isInvestigationRunAvailable({
          request,
          featureFlags: this.featureFlags!,
          agentBuilder: this.agentBuilder,
          inference: this.inference,
          agenticInvestigations: this.agenticInvestigations,
          proposals: this.proposals,
          logger: this.logger,
          connectorId,
          spaceId: resolvedSpaceId,
          spaces: this.spaces,
          workflowsExtensions: this.workflowsExtensionsStart,
          workflowsManagement: this.workflowsManagement,
          isServiceAccountExecutionEnabled: this.isServiceAccountExecutionEnabled,
        }),
      isInfrastructureAvailable: () =>
        isInvestigationInfrastructureAvailable({
          request,
          featureFlags: this.featureFlags!,
          agentBuilder: this.agentBuilder,
          inference: this.inference,
          agenticInvestigations: this.agenticInvestigations,
          proposals: this.proposals,
          logger: this.logger,
          spaceId: resolvedSpaceId,
          spaces: this.spaces,
          workflowsExtensions: this.workflowsExtensionsStart,
          workflowsManagement: this.workflowsManagement,
          isServiceAccountExecutionEnabled: this.isServiceAccountExecutionEnabled,
        }),
    });
  };

  private isServiceAccountExecutionEnabled = (): boolean =>
    this.security?.serviceAccounts.isEnabled() ?? false;

  /** One instance, so setups of a space queue behind each other across requests. */
  private getInvestigatorServiceAccountService = (): InvestigatorServiceAccountService => {
    if (this.investigatorServiceAccountService) {
      return this.investigatorServiceAccountService;
    }
    if (!this.coreStart || !this.workflowsExtensionsStart || !this.lockManager) {
      throw new Error(
        'Required start services are unavailable — plugin start() has not been called'
      );
    }
    this.investigatorServiceAccountService = createInvestigatorServiceAccountService({
      core: this.coreStart,
      workflowsExtensions: this.workflowsExtensionsStart,
      workflowsManagement: this.workflowsManagement,
      getInstalledWorkflowState: async (workflowId, spaceId) => {
        const client = await this.managedWorkflowsClient;
        return client ? client.getInstalledWorkflowState(workflowId, spaceId) : null;
      },
      spaces: this.spaces,
      getAgentBuilder: () => this.agentBuilder,
      getAgentAvailability: () => this.getInvestigationAvailability(),
      isAssistantEnabled: () => this.assistantEnabled,
      getAutomationsSoClient: this.getAutomationsSoClient,
      lockManager: this.lockManager,
      listInstalledWorkflowStates: async () => {
        const client = await this.managedWorkflowsClient;
        return client ? client.listInstalledWorkflowStates() : [];
      },
      scheduleSourceVolumeTask: (request) =>
        this.getNightshiftSources().scheduleSourceVolumeTask(request),
      removeSourceVolumeTask: () => this.getNightshiftSources().removeSourceVolumeTask(),
      scheduleDetectionSnapshotTask: (request) =>
        scheduleDetectionSnapshotTask(this.getTaskManager(), request),
      removeDetectionSnapshotTask: () => removeDetectionSnapshotTask(this.getTaskManager()),
      isUniversalAlertingAvailable: () => this.alertingVTwo !== undefined,
      isServerless: this.ctx.env.packageInfo.buildFlavor === 'serverless',
      logger: this.logger.get('service_account'),
    });
    return this.investigatorServiceAccountService;
  };

  private getNotificationRoutingService =
    (): InvestigationAttachmentDocService<StoredNotificationRouting> => {
      if (!this.notificationRoutingService) {
        throw new Error('Notification routing storage is not available');
      }
      return this.notificationRoutingService;
    };

  private getIsomerRuntime: IsomerPluginStart['getRuntime'] = () => {
    if (!this.isomerStart) {
      throw new Error('isomer is not available');
    }
    return this.isomerStart.getRuntime();
  };

  private getNotificationRoutingClient = async (
    request: KibanaRequest,
    spaceId: string,
    conversationId: string,
    investigationId: string
  ): Promise<NotificationRoutingClient> => {
    if (!this.agentBuilder) {
      throw new Error('agentBuilder is not available');
    }
    if (request.spaceId !== spaceId) {
      throw new Error('Notification request and execution spaces do not match');
    }
    const [attachments, conversations] = await Promise.all([
      this.agentBuilder.attachments.getScopedClient({ request }),
      this.agentBuilder.conversations.getScopedClient({ request }),
    ]);
    return new NotificationRoutingClient({
      service: this.getNotificationRoutingService(),
      attachments,
      conversations,
      spaceId,
      conversationId,
      investigationId,
    });
  };

  private getAlertsClient = (request: KibanaRequest) =>
    this.ruleRegistry?.getRacClientWithRequest(request);

  private getEpisodeLookup: GetEpisodeLookup = (request, spaceId) => {
    const { elasticsearch, alertingVTwo } = this;
    if (!elasticsearch) {
      throw new Error('core services are not available — plugin start() has not been called');
    }
    const resolvedSpaceId =
      spaceId ?? this.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;
    return {
      esClient: elasticsearch.client.asScoped(request).asCurrentUser,
      getRulesClient: alertingVTwo
        ? () => alertingVTwo.getRulesClientWithRequestInSpace(request, asSpaceId(resolvedSpaceId))
        : undefined,
      spaceId: resolvedSpaceId,
    };
  };

  private getAutomationsSoClient = (request: KibanaRequest, spaceId: string) => {
    if (!this.savedObjects) {
      throw new Error('savedObjects is not available — plugin start() has not been called');
    }
    return this.savedObjects
      .getScopedClient(request, {
        excludedExtensions: [SECURITY_EXTENSION_ID],
        includedHiddenTypes: [NIGHTSHIFT_AUTOMATION_SO_TYPE, NIGHTSHIFT_AUTOMATION_BUDGET_SO_TYPE],
      })
      .asScopedToNamespace(spaceId);
  };

  /**
   * Installs the static managed workflows this plugin owns and signals readiness so the
   * platform can reconcile (prune orphans / apply upgrades) for this plugin's workflows.
   */
  private async installManagedWorkflows(
    managedWorkflowsClient: Promise<ManagedWorkflowsClient>
  ): Promise<void> {
    // Each space reaches the global investigation through an entry point bound to the Nightshift
    // service account, installed with the bound Slack thread workflow when an admin sets the space
    // up (see lib/service_account). Not installing the Slack thread's global copy here lets
    // ready() remove any left from earlier versions.
    await installStaticWorkflows({
      client: await managedWorkflowsClient,
      wikiOrMemoryEnabled: this.wikiEnabled || this.memoryEnabled,
      decisionTreesEnabled: this.decisionTreesEnabled,
    });
  }

  stop(): void {}
}
