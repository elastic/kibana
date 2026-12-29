/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED } from '@kbn/management-settings-ids';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type {
  CoreSetup,
  CoreStart,
  KibanaRequest,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import { registerRoutes } from '@kbn/server-route-repository';
import { asSpaceId, DEFAULT_SPACE_ID, type SpaceId } from '@kbn/core-spaces-common';
import type { AlertActionsClientApi, AlertEventsClientApi } from '@kbn/alerting-v2-plugin/server';
import { combineLatest, distinctUntilChanged, filter, skip, switchMap } from 'rxjs';
import type { Subscription } from 'rxjs';
import { PROJECT_ROUTING_ALL } from '@kbn/cps-server-utils';
import {
  NIGHTSHIFT_ENABLED_FLAG,
  NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG,
} from '@kbn/nightshift-shared';
import { SIGNIFICANT_EVENTS_SOURCE_RECONCILIATION_WORKFLOW_ID } from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { nightshiftSpaceGate } from './lib/assert_nightshift_space';
import {
  createSourceKnowledgeStateClient,
  sourceKnowledgeStateSavedObjectType,
  SOURCE_KNOWLEDGE_STATE_TYPE,
  SOURCE_WRITE_LEASE_WAIT_MS,
} from './lib/knowledge_indicators/source_knowledge_state';
import { createElasticAppsProvider } from './lib/slack_app_provider';
import {
  createSeveritySync,
  registerAfterInvestigationHook,
} from './lib/significant_events/events/severity';
import { getSignificantEventsMaintenanceStateSavedObjectType } from './lib/maintenance/saved_object';
import {
  createRunQuotaInternalRepository,
  releaseRunQuota,
  runQuotaLedgerSavedObjectType,
  runQuotaSettingsSavedObjectType,
} from './lib/run_quotas';
import {
  createSignificantEventsMaintenanceService,
  type SignificantEventsMaintenanceService,
} from './lib/maintenance/maintenance_service';
import { whenNightshiftTurnsOff } from './lib/maintenance/when_nightshift_turns_off';
import {
  createManagedWorkflowsInstaller,
  type ManagedWorkflowsInstaller,
} from './lib/workflows/setup/managed_workflows_installer';
import { registerFeatureFlags } from './feature_flags';
import { getSignificantEventsTuningConfig } from './lib/significant_events/helpers/get_significant_events_tuning_config';

import { createSignificantEventsAlertingContextResolver } from './lib/significant_events/alerting/significant_events_alerting_context';
import type { SignificantEventsAlertingContext } from './lib/significant_events/alerting/significant_events_alerting_context';

import { EbtTelemetryService } from './lib/telemetry/ebt';
import {
  getDetectionSnapshotKnowledgeCounts,
  getSlackSnapshotCounts,
  getSpaceSettingsSnapshot,
} from './lib/telemetry/detection_snapshot_contributor';
import { createMaintenanceStateStore } from './lib/maintenance/state_store';
import { createMaintenanceSystemRequest } from './lib/maintenance/system_request';
import { mayDiscoveryCreateRules, normalizeHandover } from './lib/maintenance/discovery_handover';
import { significantEventsRouteRepository } from './routes';
import type {
  GetScopedClients,
  IScheduleSourceOnboardingOptions,
  RouteHandlerScopedClients,
} from './routes/types';
import { createPriceService } from './lib/cost/price_service';
import type {
  SignificantEventsPluginSetupDependencies,
  SignificantEventsPluginStartDependencies,
  SignificantEventsServer,
  SignificantEventsServerStart,
} from './types';
import {
  type KnowledgeIndicatorClient,
  KnowledgeIndicatorService,
  knowledgeIndicatorsDataStream,
  TopologySnapshotClient,
} from './lib/knowledge_indicators';
import {
  createSignificantEventsClients,
  createSignificantEventsServices,
} from './lib/significant_events/significant_events_clients';
import { detectionsDataStream } from './lib/significant_events/detections';
import { createKnowledgeIndicatorReader } from './lib/knowledge_indicators/contract/knowledge_indicator_reader';
import { registerStreamsAgentBuilder } from './agent_builder/register';
import { registerSignificantEventsSkills } from './agent_builder/skills/register_skills';
import { registerAgentBuilderSmlTypes } from './agent_builder/sml/register_sml_types';
import { classifyDetectionsStepDefinition } from './step_definitions/classify_detections';
import { resolveModelStepDefinition } from './step_definitions/resolve_model';
import { resolveWrittenDetectionsStepDefinition } from './step_definitions/resolve_written_detections';
import {
  createContinuousOnboardingWorkflowService,
  type ContinuousOnboardingWorkflowService,
} from './lib/workflows/continuous_onboarding_workflow';
import {
  createCleanupWorkflowService,
  type CleanupWorkflowService,
} from './lib/workflows/cleanup_workflow';
import { createSyncWorkflowService, type SyncWorkflowService } from './lib/workflows/sync_workflow';
import {
  createSignificantEventsScheduledWorkflowsService,
  type SignificantEventsScheduledWorkflowsService,
} from './lib/workflows/significant_events_scheduled_workflows';
import { createWorkflowClients } from './lib/workflows/create_workflow_clients';
import { registerSignificantEventsWorkflowTriggers } from './workflows/triggers/register_triggers';
import { createTriggerEmitter } from './workflows/triggers/emit';
import { KNOWLEDGE_INDICATORS_CHANGED_TRIGGER_ID } from '../common/workflows/triggers';
import {
  installDiscoveryAgents,
  registerSignificantEventsDiscoveryAgentTypes,
} from './agent_builder/agents/discovery';
import {
  installFeatureIdentificationAgent,
  registerSignificantEventsFeatureIdentificationAgentTypes,
} from './agent_builder/agents/feature_identification';
import {
  installKIQueryGenerationAgent,
  registerSignificantEventsKIQueryGenerationAgentTypes,
} from './agent_builder/agents/ki_query_generation';
import { createSignificantEventsAvailability } from './agent_builder/tools/significant_events_availability';
import { SIGNIFICANT_EVENT_TIERED_FEATURES } from '../common/constants';
import { createEnqueueSourceReconciliation } from './lib/workflows/create_enqueue_source_reconciliation';
import { isSignificantEventsAvailable } from './routes/utils/assert_significant_events_access';
import { getRequestAbortSignal } from './routes/utils/get_request_abort_signal';
import type { SignificantEventsKIsOnboardingClient } from './lib/workflows/onboarding_workflow_client';
import { WorkflowExecutionService } from './lib/workflows/workflow_execution_service';
import { createSourceChangeListener } from './routes/internal/knowledge_indicators/reconcile_source_catalog';
import { syncContinuousOnboarding } from './lib/continuous_onboarding/sync_continuous_onboarding';
import { syncScheduledDiscovery } from './lib/scheduled_discovery/sync_scheduled_discovery';
import type { SignificantEventsConfig } from './config';

const SIGNIFICANT_EVENTS_MANAGED_WORKFLOW_OWNER = 'significantEvents';
const RULE_CREATION_APP = 'nightshift';

export class SignificantEventsPlugin implements Plugin<
  void,
  SignificantEventsServerStart,
  SignificantEventsPluginSetupDependencies,
  SignificantEventsPluginStartDependencies
> {
  public logger: Logger;
  public server?: SignificantEventsServer;
  private isDev: boolean;
  private readonly config: SignificantEventsConfig;
  private ebtTelemetryService = new EbtTelemetryService();
  private getScopedClients?: GetScopedClients;
  private subscriptions: Subscription[] = [];
  private streamsKIsOnboardingClient?: SignificantEventsKIsOnboardingClient;
  private managedWorkflowsInstaller?: ManagedWorkflowsInstaller;
  /** The latest managed resource install, so source changes can wait for it. */
  private managedResourcesInstall: Promise<void> = Promise.resolve();
  private maintenanceService?: SignificantEventsMaintenanceService;
  private knowledgeIndicatorService?: KnowledgeIndicatorService;
  constructor(context: PluginInitializerContext) {
    this.isDev = context.env.mode.dev;
    this.config = context.config.get<SignificantEventsConfig>();
    this.logger = context.logger.get();
  }

  public setup(
    core: CoreSetup<SignificantEventsPluginStartDependencies>,
    plugins: SignificantEventsPluginSetupDependencies
  ): void {
    const isDiscoveryEnabled = this.config.discovery.enabled;
    if (!isDiscoveryEnabled) {
      // significant_events can't read the engine's config, so it can only remind whoever sets this.
      this.logger.warn(
        'Discovery is off (xpack.significantEvents.discovery.enabled: false): scheduled discovery ' +
          "can't be turned on and no rule is created for knowledge indicator queries. Detection " +
          'runs only where xpack.nightshiftDetection.enabled is true and the engine is set up.'
      );
    }
    this.server = {
      logger: this.logger,
      isDiscoveryEnabled,
      workflowsManagement: plugins.workflowsManagement,
      cloud: plugins.cloud,
      severitySync: createSeveritySync({
        getAgenticInvestigations: () => this.server?.agenticInvestigations,
        logger: this.logger,
      }),
    } as SignificantEventsServer;
    this.server.workflowsManagement = plugins.workflowsManagement;

    core.savedObjects.registerType(getSignificantEventsMaintenanceStateSavedObjectType());
    core.savedObjects.registerType(sourceKnowledgeStateSavedObjectType);
    core.savedObjects.registerType(runQuotaSettingsSavedObjectType);
    core.savedObjects.registerType(runQuotaLedgerSavedObjectType);

    plugins.elasticApps.registerProvider(
      createElasticAppsProvider({
        getFeatureFlags: async () => (await core.getStartServices())[0].featureFlags,
        isAssistantEnabled: () =>
          this.server?.nightshiftInvestigations?.isAssistantEnabled() ?? false,
      })
    );
    const getSlackApp = async () => (await core.getStartServices())[1].elasticApps.slack;
    plugins.nightshiftInvestigations?.registerSlackChannelBindingChecker(
      async (request, channelId) => (await getSlackApp()).isChannelBound(request, channelId)
    );

    const slackCountsByRun = new WeakMap<
      AbortSignal,
      Promise<Partial<Awaited<ReturnType<typeof getSlackSnapshotCounts>>>>
    >();
    const maintenanceStateStore = createMaintenanceStateStore(this.server);
    plugins.nightshiftInvestigations?.registerDetectionSnapshotContributor(
      async ({ spaceId, request, signal }) => {
        const readSlackCountsOncePerRun = () => {
          const cached = slackCountsByRun.get(signal);
          if (cached) return cached;
          const counts = getSlackApp()
            .then((slackApp) => getSlackSnapshotCounts(slackApp, request, signal))
            .catch((error: Error) => {
              if (signal.aborted) throw error;
              this.logger.warn(`Failed to read the Slack snapshot counts: ${error.message}`);
              return {};
            });
          slackCountsByRun.set(signal, counts);
          return counts;
        };
        const [coreStart, pluginsStart] = await core.getStartServices();
        const [knowledgeCounts, slackCounts, spaceSettings] = await Promise.all([
          getDetectionSnapshotKnowledgeCounts({
            signal,
            esClient: coreStart.elasticsearch.client.asInternalUser,
            rulesClient: await pluginsStart.alertingVTwo.getRulesClientWithRequestInSpace(
              request,
              asSpaceId(spaceId)
            ),
            space: spaceId,
            logger: this.logger.get('knowledge_indicators'),
          }),
          readSlackCountsOncePerRun(),
          getSpaceSettingsSnapshot({
            uiSettingsClient: coreStart.uiSettings.asScopedToClient(
              coreStart.savedObjects.getUnsafeInternalClient().asScopedToNamespace(spaceId)
            ),
            readState: maintenanceStateStore.readState,
            spaceId: asSpaceId(spaceId),
          }).catch((error: Error) => {
            if (signal.aborted) throw error;
            this.logger.warn(`Failed to read the space settings snapshot: ${error.message}`);
            return {};
          }),
        ]);
        return { ...knowledgeCounts, ...slackCounts, ...spaceSettings };
      }
    );

    core.dataStreams.registerDataStream(detectionsDataStream);
    core.dataStreams.registerDataStream(knowledgeIndicatorsDataStream);

    this.ebtTelemetryService.setup(
      core.analytics,
      {
        cpsEnabled: plugins.cps?.getCpsEnabled() ?? false,
        originProjectId: plugins.cloud?.serverless.projectId,
        getLinkedProjectIds: async (request) => {
          const [, pluginsStart] = await core.getStartServices();
          const linkedProjects = await pluginsStart.cps?.getLinkedProjects(request);
          return linkedProjects?.map(({ id }) => id);
        },
      },
      this.logger.get('telemetry')
    );

    const significantEventsServices = createSignificantEventsServices();
    const knowledgeIndicatorService = new KnowledgeIndicatorService(
      core,
      this.logger,
      isDiscoveryEnabled,
      async (space) =>
        mayDiscoveryCreateRules(await maintenanceStateStore.readState(asSpaceId(space))),
      async (space) =>
        normalizeHandover((await maintenanceStateStore.readState(asSpaceId(space)))?.handover).state
    );
    this.knowledgeIndicatorService = knowledgeIndicatorService;
    this.getScopedClients = async ({
      request,
    }: {
      request: KibanaRequest;
    }): Promise<RouteHandlerScopedClients> => {
      const [coreStart, pluginsStart] = await core.getStartServices();
      const cpsEnabled = plugins.cps?.getCpsEnabled() ?? false;

      const scopedSoClient = coreStart.savedObjects.getScopedClient(request);
      const uiSettingsClient = coreStart.uiSettings.asScopedToClient(scopedSoClient);
      const globalUiSettingsClient = coreStart.uiSettings.globalAsScopedToClient(scopedSoClient);

      // `scopedClusterClient`: origin-only. Used for everything the plugin owns (its hidden
      // data streams), which only ever exists in the origin project.
      // `streamDataEsClient`: always routed across every CPS-linked project, regardless of the
      // active space's project routing expression. Knowledge indicators are stored per space,
      // but they model all data available to a source, so extraction must always read across
      // every linked project.
      //
      // Detection matches that all-projects scope when CPS is enabled via `withAllProjectsRouting`.
      const scopedClusterClient = coreStart.elasticsearch.client.asScoped(request);
      const streamDataEsClient = coreStart.elasticsearch.client.asScoped(request, {
        projectRouting: 'expression',
        value: PROJECT_ROUTING_ALL,
      }).asCurrentUser;
      const soClient = scopedSoClient;
      const inferenceClient = pluginsStart.inference.getClient({ request });
      const licensing = pluginsStart.licensing;
      const fieldsMetadataClient = await pluginsStart.fieldsMetadata.getClient(request);

      const [tuningConfig, sourcesClient] = await Promise.all([
        getSignificantEventsTuningConfig(globalUiSettingsClient, this.logger),
        pluginsStart.nightshiftSources.getSourcesClient({ request }),
      ]);

      // Core always populates `request.spaceId` (default space when the URL has no prefix), so
      // no fallback is needed. Knowledge indicators and their rules are scoped to this space.
      const space = request.spaceId;

      let alertEventsClientPromise: Promise<AlertEventsClientApi> | undefined;
      const getAlertEventsClient = (): Promise<AlertEventsClientApi> => {
        alertEventsClientPromise ??=
          pluginsStart.alertingVTwo.getAlertEventsClientWithRequest(request);
        return alertEventsClientPromise;
      };

      let alertActionsClientPromise: Promise<AlertActionsClientApi> | undefined;
      const getAlertActionsClient = (): Promise<AlertActionsClientApi> => {
        alertActionsClientPromise ??=
          pluginsStart.alertingVTwo.getAlertActionsClientWithRequest(request);
        return alertActionsClientPromise;
      };

      const triggerEmitter = createTriggerEmitter({
        workflowsExtensions: pluginsStart.workflowsExtensions,
        request,
        logger: this.logger,
      });

      const significantEventsClients = createSignificantEventsClients({
        services: significantEventsServices,
        dataStreams: coreStart.dataStreams,
        esClient: scopedClusterClient.asCurrentUser,
        internalEsClient: scopedClusterClient.asInternalUser,
        logger: this.logger,
        space,
        getAlertEventsClient,
        getAlertActionsClient,
        triggerEmitter,
        telemetry: {
          trackEventStatusChanged: (params) =>
            this.ebtTelemetryService.getClient().trackEventStatusChanged(params, request),
          logger: this.logger,
        },
      });

      const getAlertingV2RulesClient = async () =>
        pluginsStart.alertingVTwo.getRulesClientWithRequestInSpace(request, space, {
          app: RULE_CREATION_APP,
        });

      const resolveSignificantEventsAlertingContext =
        createSignificantEventsAlertingContextResolver({
          getAlertingV2RulesClient,
          cpsEnabled,
        });

      const sourceKnowledgeState = createSourceKnowledgeStateClient({
        repository: coreStart.savedObjects.createInternalRepository([SOURCE_KNOWLEDGE_STATE_TYPE]),
        space,
        sourcesClient,
      });
      const createKnowledgeIndicatorClient = (
        context: SignificantEventsAlertingContext,
        source?: NightshiftSource
      ) =>
        knowledgeIndicatorService.getClient({
          esClient: scopedClusterClient.asInternalUser,
          soClient,
          space,
          context,
          config: tuningConfig,
          withSourceWrite: (sourceId, run, options) => {
            const shouldWaitForLease = options?.waitForLease !== false;
            return sourceKnowledgeState.write({
              sourceId,
              allowDisabled: options?.allowDisabled,
              waitForLeaseMs: shouldWaitForLease ? SOURCE_WRITE_LEASE_WAIT_MS : undefined,
              signal: shouldWaitForLease ? getRequestAbortSignal(request) : undefined,
              expectedRevision:
                typeof request.headers['x-nightshift-source-revision'] === 'string' &&
                request.headers['x-nightshift-source-revision']
                  ? request.headers['x-nightshift-source-revision']
                  : source?.esql_updated_at,
              run,
            });
          },
          // The emitter does not wait and logs its own failures, so a workflow can never hold up
          // or fail a write that already committed. The request carries the space to the workflow.
          onWrite: (sourceId) => {
            triggerEmitter?.(KNOWLEDGE_INDICATORS_CHANGED_TRIGGER_ID, { source_ids: [sourceId] });
          },
        });

      let kiClientPromise: ReturnType<typeof createKnowledgeIndicatorClient> | undefined;
      const getKnowledgeIndicatorClient = async (
        source?: NightshiftSource
      ): Promise<KnowledgeIndicatorClient> => {
        if (source) {
          return createKnowledgeIndicatorClient(
            await resolveSignificantEventsAlertingContext(),
            source
          );
        }
        kiClientPromise ??= (async () =>
          createKnowledgeIndicatorClient(await resolveSignificantEventsAlertingContext()))();
        return kiClientPromise;
      };

      const getTopologySnapshotClient = async (): Promise<TopologySnapshotClient> =>
        new TopologySnapshotClient({
          reader: await getKnowledgeIndicatorClient(),
          logger: this.logger.get('topology'),
        });

      const license = await licensing.getLicense();
      const isSecurityEnabled = license.getFeature('security').isEnabled;

      return {
        scopedClusterClient,
        streamDataEsClient,
        soClient,
        space,
        getSignificantEventsAlertingContext: resolveSignificantEventsAlertingContext,
        getKnowledgeIndicatorClient,
        getTopologySnapshotClient,
        sourceKnowledgeState,
        scheduleSourceOnboarding: async (
          source: NightshiftSource,
          { ignoreContinuousSetting = false }: IScheduleSourceOnboardingOptions = {}
        ): Promise<boolean> => {
          if (
            !streamsKIsOnboardingClient ||
            !source.enabled ||
            // The toggle governs the periodic sweeps only. A created or edited source is
            // onboarded once for its new revision whatever the toggle says.
            (!ignoreContinuousSetting &&
              !(await uiSettingsClient.get<boolean>(
                OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED
              ))) ||
            (await this.maintenanceService?.getState({ request })) === 'paused'
          ) {
            return false;
          }
          const now = Date.now();
          await streamsKIsOnboardingClient.run({
            request,
            inputs: {
              sourceId: source.id,
              sourceSlug: source.slug,
              sourceRevision: source.esql_updated_at,
              rootTriggeredBy: 'scheduled',
              features: {
                skip: false,
                start: now - 24 * 60 * 60_000,
                end: now,
                recencyThresholdHours: 0,
              },
              queries: { skip: false },
            },
          });
          return true;
        },
        getAlertEventsClient,
        getAlertActionsClient,
        ...significantEventsClients,
        inferenceClient,
        fieldsMetadataClient,
        sourcesClient,
        licensing,
        uiSettingsClient,
        globalUiSettingsClient,
        isSecurityEnabled,
        tuningConfig,
      };
    };

    const telemetryClient = this.ebtTelemetryService.getClient();
    const { server: runQuotaServer } = this;

    const workflowClients = createWorkflowClients(
      plugins.workflowsManagement?.management,
      telemetryClient,
      this.logger,
      async (request) => {
        const [, pluginsStart] = await core.getStartServices();
        return pluginsStart.nightshiftSources.getSourcesClient({ request });
      },
      ({ date }) =>
        releaseRunQuota({
          internalRepository: createRunQuotaInternalRepository(runQuotaServer),
          group: 'ki_extraction',
          date,
        })
    );
    const streamsKIsOnboardingClient = workflowClients.streamsKIsOnboardingClient;
    this.streamsKIsOnboardingClient = streamsKIsOnboardingClient;

    if (plugins.agentBuilderSml && this.getScopedClients) {
      registerAgentBuilderSmlTypes({
        agentBuilderSml: plugins.agentBuilderSml,
        getScopedClients: this.getScopedClients,
        isAvailable: async () => {
          const [, pluginsStart] = await core.getStartServices();
          return this.server
            ? isSignificantEventsAvailable({
                server: this.server,
                licensing: pluginsStart.licensing,
              })
            : false;
        },
      });
    }

    if (plugins.agentBuilder) {
      registerAfterInvestigationHook({
        agentBuilder: plugins.agentBuilder,
        logger: this.logger.get('afterInvestigation'),
        getDeps: () => {
          const { getScopedClients, server } = this;
          if (!getScopedClients || !server) return undefined;
          return {
            agenticInvestigations: server.agenticInvestigations,
            severitySync: server.severitySync,
            getEventClient: async (request) =>
              (await getScopedClients({ request })).getEventSearchClient(),
          };
        },
      });
      registerSignificantEventsDiscoveryAgentTypes({ agentBuilder: plugins.agentBuilder });
      registerSignificantEventsFeatureIdentificationAgentTypes({
        agentBuilder: plugins.agentBuilder,
      });
      registerSignificantEventsKIQueryGenerationAgentTypes({
        agentBuilder: plugins.agentBuilder,
      });
      void core
        .getStartServices()
        .then(async () => {
          const { getScopedClients, server, maintenanceService } = this;
          if (!getScopedClients || !server || !maintenanceService) return;
          await registerStreamsAgentBuilder({
            agentBuilder: plugins.agentBuilder!,
            getScopedClients,
            server,
            logger: this.logger,
            telemetry: telemetryClient,
            maintenanceService,
          });
        })
        .catch((err) => {
          this.logger.error(`Failed to register agent builder: ${err.message}`);
        });
    }

    let continuousOnboardingWorkflowService: ContinuousOnboardingWorkflowService | undefined;
    let syncWorkflowService: SyncWorkflowService | undefined;
    let cleanupWorkflowService: CleanupWorkflowService | undefined;
    let significantEventsScheduledWorkflowsService:
      | SignificantEventsScheduledWorkflowsService
      | undefined;

    plugins.workflowsExtensions?.registerManagedWorkflowOwner(
      SIGNIFICANT_EVENTS_MANAGED_WORKFLOW_OWNER
    );
    plugins.workflowsExtensions?.registerStepDefinition(
      resolveModelStepDefinition({
        getInference: () => this.server?.inference,
        getSavedObjects: () => this.server?.core?.savedObjects,
        getUiSettings: () => this.server?.core?.uiSettings,
        logger: this.logger.get('resolve_model'),
      })
    );
    plugins.workflowsExtensions?.registerStepDefinition(
      classifyDetectionsStepDefinition({ logger: this.logger.get('classify_detections') })
    );
    plugins.workflowsExtensions?.registerStepDefinition(
      resolveWrittenDetectionsStepDefinition({
        logger: this.logger.get('resolve_written_detections'),
      })
    );

    // Custom event-driven triggers users can subscribe to from their own workflows.
    registerSignificantEventsWorkflowTriggers(plugins.workflowsExtensions);

    if (plugins.workflowsManagement && plugins.workflowsExtensions) {
      const { management: managementApi } = plugins.workflowsManagement;
      const getManagedWorkflowsClient = async () => {
        const [, pluginsStart] = await core.getStartServices();
        if (!pluginsStart.workflowsExtensions) {
          throw new Error('Workflows extensions are not available');
        }
        return pluginsStart.workflowsExtensions.initManagedWorkflowsClient(
          SIGNIFICANT_EVENTS_MANAGED_WORKFLOW_OWNER
        );
      };

      if (streamsKIsOnboardingClient) {
        continuousOnboardingWorkflowService = createContinuousOnboardingWorkflowService({
          logger: this.logger,
          managementApi,
          streamsKIsOnboardingClient,
          getManagedWorkflowsClient,
        });
      }

      syncWorkflowService = createSyncWorkflowService({
        logger: this.logger,
        managementApi,
        getManagedWorkflowsClient,
      });

      cleanupWorkflowService = createCleanupWorkflowService({
        logger: this.logger,
        managementApi: plugins.workflowsManagement.management,
        getManagedWorkflowsClient,
      });

      significantEventsScheduledWorkflowsService = createSignificantEventsScheduledWorkflowsService(
        {
          logger: this.logger,
          managementApi: plugins.workflowsManagement.management,
          getManagedWorkflowsClient,
        }
      );
    }

    core.pricing.registerProductFeatures(SIGNIFICANT_EVENT_TIERED_FEATURES);
    registerFeatureFlags(core, this.logger, plugins.cloud);

    this.maintenanceService = createSignificantEventsMaintenanceService({
      logger: this.logger,
      server: this.server,
      getScopedClients: this.getScopedClients,
      internalRuleBackedRules: {
        listRuleIds: async (spaceId) => {
          const [coreStart] = await core.getStartServices();
          return knowledgeIndicatorService.listRuleBackedRuleIds({
            esClient: coreStart.elasticsearch.client.asInternalUser,
            space: spaceId,
          });
        },
        bulkDisableRules: async (params) => {
          const [, pluginsStart] = await core.getStartServices();
          const rulesClient = await pluginsStart.alertingVTwo.getUnsafeInternalRulesClient();
          return rulesClient.bulkDisableRules(params);
        },
      },
      uninstallScheduledDiscovery: async (spaceId) => {
        // Without workflows management no per-space workflow can exist, so there is nothing to remove.
        await significantEventsScheduledWorkflowsService?.uninstall({
          request: createMaintenanceSystemRequest(),
          spaceId,
        });
      },
    });

    const sourceReconciliation = plugins.workflowsManagement?.management
      ? new WorkflowExecutionService<{ sourceId: string; sourceSlug: string }>({
          managementApi: plugins.workflowsManagement.management,
          workflowId: SIGNIFICANT_EVENTS_SOURCE_RECONCILIATION_WORKFLOW_ID,
          workflowSpaceId: GLOBAL_WORKFLOW_SPACE_ID,
        })
      : undefined;
    plugins.nightshiftSources.onSourceChange(
      createSourceChangeListener({
        enqueueReconciliation: createEnqueueSourceReconciliation({
          whenInstalled: () => this.managedResourcesInstall,
          isAvailable: async () => {
            const [, pluginsStart] = await core.getStartServices();
            return this.server
              ? isSignificantEventsAvailable({
                  server: this.server,
                  licensing: pluginsStart.licensing,
                })
              : false;
          },
          execute: async ({ sourceId, sourceSlug, request }) => {
            if (!sourceReconciliation) {
              throw new Error('Workflows management is required to reconcile source knowledge');
            }
            await sourceReconciliation.execute({
              executionSpaceId: request.spaceId,
              inputs: { sourceId, sourceSlug },
              request,
            });
          },
          logger: this.logger,
        }),
        ensurePeriodicReconciliation: async (request) => {
          // Keep periodic repair available even when continuous onboarding is switched off.
          if ((await this.maintenanceService?.getState({ request })) !== 'paused') {
            await syncWorkflowService?.ensureEnabled({ request, spaceId: request.spaceId });
          }
        },
        syncContinuousOnboarding: (event) =>
          syncContinuousOnboarding({
            event,
            workflowService: continuousOnboardingWorkflowService,
            maintenanceService: this.maintenanceService,
            getStartServices: async () => {
              const [coreStart, pluginsStart] = await core.getStartServices();
              return { coreStart, pluginsStart };
            },
            logger: this.logger,
          }),
        syncScheduledDiscovery: (event) =>
          syncScheduledDiscovery({
            event,
            isDiscoveryEnabled,
            workflowService: significantEventsScheduledWorkflowsService,
            maintenanceService: this.maintenanceService,
            getStartServices: async () => {
              const [coreStart, pluginsStart] = await core.getStartServices();
              return { coreStart, pluginsStart };
            },
            logger: this.logger,
          }),
      })
    );

    const priceService = createPriceService({
      fetchFn: fetch,
      getNow: () => new Date(),
      logger: this.logger.get('cost'),
      timeoutMs: 10_000,
      cacheTtlMs: 6 * 60 * 60 * 1000,
      maxBodyBytes: 4 * 1024 * 1024,
      maxScopedRows: 10_000,
      baseUrl: plugins.cloud?.baseUrl ?? 'https://cloud.elastic.co',
    });

    registerRoutes({
      repository: significantEventsRouteRepository,
      dependencies: {
        server: this.server,
        telemetry: telemetryClient,
        getScopedClients: this.getScopedClients,
        continuousOnboardingWorkflowService,
        syncWorkflowService,
        cleanupWorkflowService,
        significantEventsScheduledWorkflowsService,
        workflowClients,
        maintenanceService: this.maintenanceService,
        priceService,
        // Same resolution as the knowledge indicator space above; core always populates it.
        getSpaceId: async (request: KibanaRequest) => request.spaceId,
      },
      core,
      logger: this.logger,
      runDevModeChecks: this.isDev,
    });
  }

  public start(
    core: CoreStart,
    plugins: SignificantEventsPluginStartDependencies
  ): SignificantEventsServerStart {
    nightshiftSpaceGate.followMultiSpaceFlag(
      core.featureFlags.getBooleanValue$(NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG, false)
    );
    if (this.server) {
      this.server.core = core;
      this.server.isServerless = this.server.cloud?.isServerlessEnabled ?? false;
      this.server.security = plugins.security;
      this.server.actions = plugins.actions;
      this.server.encryptedSavedObjects = plugins.encryptedSavedObjects;
      this.server.inference = plugins.inference;
      this.server.licensing = plugins.licensing;
      this.server.spaces = plugins.spaces;
      this.server.workflowsExtensions = plugins.workflowsExtensions;
      this.server.agentBuilder = plugins.agentBuilder;
      this.server.nightshiftInvestigations = plugins.nightshiftInvestigations;
      this.server.agenticInvestigations = plugins.agenticInvestigations;
    }

    // Availability is the same requirement registry that gates requests, so a deployment never gets
    // resources it cannot run. Only the flag and the license change at runtime, so only those feed
    // the stream.
    const isAvailable = () =>
      this.server
        ? isSignificantEventsAvailable({ server: this.server, licensing: plugins.licensing })
        : Promise.resolve(false);
    const available$ = combineLatest([
      core.featureFlags.getBooleanValue$(NIGHTSHIFT_ENABLED_FLAG, false),
      plugins.licensing.license$,
    ]).pipe(switchMap(isAvailable), distinctUntilChanged());

    // The availability observable emits its current value on subscribe. `skip(1)` drops that
    // initial emission so the stream represents *changes* only; the initial install/registration is
    // driven explicitly below. `filter((enabled) => enabled)` then keeps only the off->on
    // transitions, since installation only ever adds resources (a flip back to off is handled by
    // request-time gating).
    const availabilityEnabled$ = available$.pipe(
      skip(1),
      filter((enabled) => enabled)
    );

    // Managed workflows go through a single serialized installer that owns the only `ready()` call,
    // so a runtime flag flip can never close the reconciliation window with a partial set (which
    // would prune the owner's other workflows). Created here so the availability path below reuses
    // the same instance.
    if (plugins.workflowsExtensions) {
      const { workflowsExtensions } = plugins;
      this.managedWorkflowsInstaller = createManagedWorkflowsInstaller({
        getClient: () =>
          workflowsExtensions.initManagedWorkflowsClient(SIGNIFICANT_EVENTS_MANAGED_WORKFLOW_OWNER),
        dataStreams: core.dataStreams,
        isAvailable,
        logger: this.logger,
      });
    }

    void this.ensureSignificantEventsInstalled(isAvailable).catch((error: unknown) => {
      this.logManagedResourceError('startup', error);
    });

    this.subscriptions.push(
      availabilityEnabled$.subscribe(() => {
        void this.ensureSignificantEventsInstalled(isAvailable).catch((error: unknown) => {
          this.logManagedResourceError('availability flag change', error);
        });
      })
    );

    // Turning Nightshift off at runtime (once the value settles) pauses background activity.
    // Turning it back on leaves the pause in place (the install above re-asserts it) until a
    // user resumes.
    this.subscriptions.push(
      whenNightshiftTurnsOff(
        core.featureFlags.getBooleanValue$(NIGHTSHIFT_ENABLED_FLAG, false)
      ).subscribe(() => {
        void this.maintenanceService?.pauseOnFlagOff().catch((error: unknown) => {
          this.logFlagOffPauseError(error);
        });
      })
    );

    // Editable discovery agents: installed via agents.ensure when significant events is
    // available. skip(1) on availabilityEnabled$ drops the initial emission, so catch up at
    // startup as well. Per-space installs also happen just-in-time from scheduled discovery
    // enablement and manual discovery execute, and for the feature identification and KI query
    // generation agents from the routes that run them.
    // Pause re-assert runs inside ensureSignificantEventsInstalled after every install.
    if (plugins.agentBuilder && this.server) {
      const agentBuilder = plugins.agentBuilder;
      const availability = createSignificantEventsAvailability({
        server: this.server,
        logger: this.logger,
      });
      void installDiscoveryAgents({ agentBuilder, spaceId: DEFAULT_SPACE_ID, availability }).catch(
        (error: unknown) => {
          this.logManagedResourceError('significant events agents', error);
        }
      );
      void installFeatureIdentificationAgent({
        agentBuilder,
        spaceId: DEFAULT_SPACE_ID,
        availability,
      }).catch((error: unknown) => {
        this.logManagedResourceError('feature identification agent', error);
      });
      void installKIQueryGenerationAgent({
        agentBuilder,
        spaceId: DEFAULT_SPACE_ID,
        availability,
      }).catch((error: unknown) => {
        this.logManagedResourceError('KI query generation agent', error);
      });
    }

    if (plugins.agentBuilder && this.server && this.getScopedClients) {
      const agentBuilder = plugins.agentBuilder;
      const telemetry = this.ebtTelemetryService.getClient();

      // Managed resources (templates + workflows) and agent-builder skills install on independent
      // async paths, so on a runtime flip skills can be advertised a moment before their templates and
      // workflows finish installing. We accept that transient window rather than serializing skills
      // behind the installer: every installer is idempotent and self-heals, request-time gating
      // (assertSignificantEventsAccess) already blocks calls until the feature is truly available, and
      // runtime flips are rare admin actions. On a normal boot with the flag already on there is no
      // window, since installation runs before any request can reach a skill.

      // Core skills (including investigation): registered through the start-phase skills API, gated
      // by the availability flag and (re)registered when the flag flips on.
      registerSignificantEventsSkills({
        agentBuilder,
        telemetry,
        streamsKIsOnboardingClient: this.streamsKIsOnboardingClient,
        maintenanceService: this.maintenanceService,
        getScopedClients: this.getScopedClients,
        server: this.server,
        logger: this.logger,
        isAvailable,
        availability: createSignificantEventsAvailability({
          server: this.server,
          logger: this.logger,
        }),
      })
        .then(({ ensureRegistered }) => {
          const onFlip = () => {
            void ensureRegistered().catch((error: unknown) => {
              this.logSkillsRegistrationError('core', error);
            });
          };
          this.subscriptions.push(availabilityEnabled$.subscribe(onFlip));
          // The availability flag may have flipped between the initial registration inside the
          // registrar and this subscription; `skip(1)` would have dropped that emission, so re-check
          // current state once now. `ensureRegistered` is idempotent, so this is a no-op when
          // nothing changed.
          onFlip();
        })
        .catch((err) => {
          this.logger.error(`Failed to register significant events skills: ${err.message}`);
        });
    }

    const { knowledgeIndicatorService } = this;

    const getIndicatorReader = (spaceId: SpaceId) => {
      if (!knowledgeIndicatorService) {
        throw new Error('Knowledge indicators are read only after the plugin is set up');
      }
      // The data stream is read as the internal user, filtered by the space, as the plugin's own
      // knowledge indicator client does.
      return knowledgeIndicatorService.getReader({
        esClient: core.elasticsearch.client.asInternalUser,
        space: spaceId,
      });
    };

    const getMaintenanceService = (): SignificantEventsMaintenanceService => {
      if (!this.maintenanceService) {
        throw new Error('Discovery is handed over only after the plugin is set up');
      }
      return this.maintenanceService;
    };

    return {
      isDiscoveryEnabled: this.config.discovery.enabled,
      retireDiscovery: (params) => getMaintenanceService().retireDiscovery(params),
      purgeDiscovery: (params) => getMaintenanceService().purgeDiscovery(params),
      getKnowledgeIndicatorReader: ({ spaceId }) =>
        createKnowledgeIndicatorReader({ indicatorReader: getIndicatorReader(spaceId) }),
      getTopologySnapshotReader: ({ spaceId }) =>
        new TopologySnapshotClient({
          reader: getIndicatorReader(spaceId),
          logger: this.logger.get('topology'),
        }),
    };
  }

  private ensureSignificantEventsInstalled(isAvailable: () => Promise<boolean>): Promise<void> {
    this.managedResourcesInstall = this.installManagedResources(isAvailable);
    return this.managedResourcesInstall;
  }

  private async installManagedResources(isAvailable: () => Promise<boolean>): Promise<void> {
    if (!(await isAvailable())) {
      this.logger.debug(
        'significantEvents: availability flag disabled, skipping managed resource installation'
      );
      return;
    }

    try {
      await this.managedWorkflowsInstaller?.install();
    } finally {
      // A partial install can still leave workflows enabled in a paused space.
      await this.reassertPauseAfterWorkflowInstall();
    }
  }

  private async reassertPauseAfterWorkflowInstall(): Promise<void> {
    if (!this.maintenanceService) {
      return;
    }
    // Propagate failures: swallowing them lets install succeed while newly
    // installed workflows stay enabled in a paused space.
    await this.maintenanceService.reassertPause();
  }

  private logManagedResourceError(context: string, error: unknown): void {
    this.logger.error(
      `significantEvents: failed to install managed resources (${context}): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  private logFlagOffPauseError(error: unknown): void {
    this.logger.error(
      `significantEvents: failed to pause after nightshift was turned off: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  private logSkillsRegistrationError(scope: string, error: unknown): void {
    this.logger.error(
      `significantEvents: failed to register ${scope} skills: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  public async stop() {
    this.subscriptions.forEach((s) => s.unsubscribe());
  }
}
