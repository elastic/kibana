/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Subscription } from 'rxjs';
import { i18n } from '@kbn/i18n';
import type { PublicMethodsOf, Writable } from '@kbn/utility-types';
import type { UsageCollectionSetup, UsageCounter } from '@kbn/usage-collection-plugin/server';
import type {
  PluginInitializerContext,
  Plugin,
  CoreSetup,
  CoreStart,
  KibanaRequest,
  Logger,
  IContextProvider,
  ElasticsearchServiceStart,
  SavedObjectsClientContract,
  SavedObjectsBulkGetObject,
  ISavedObjectsRepository,
} from '@kbn/core/server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { SECURITY_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import { HTTPAuthorizationHeader } from '@kbn/core-security-server';
import type {
  EncryptedSavedObjectsClient,
  EncryptedSavedObjectsPluginSetup,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { LicensingPluginSetup, LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { SpacesPluginStart, SpacesPluginSetup } from '@kbn/spaces-plugin/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import type { SecurityPluginSetup, SecurityPluginStart } from '@kbn/security-plugin/server';
import type {
  IEventLogClientService,
  IEventLogger,
  IEventLogService,
} from '@kbn/event-log-plugin/server';
import type { MonitoringCollectionSetup } from '@kbn/monitoring-collection-plugin/server';

import type { ServerlessPluginSetup, ServerlessPluginStart } from '@kbn/serverless/server';
import type { PackageRegistryPluginStart } from '@kbn/package-registry-plugin/server';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { AxiosInstance } from 'axios';
import type { UsageApiSetup } from '@kbn/usage-api-plugin/server';
import type { ConnectorSigningKey, CredentialAccessor } from '@kbn/connector-specs';
import type { SpaceId } from '@kbn/core-spaces-common';
import { type ActionsConfig, type EnabledConnectorTypes } from './config';
import { AllowedHosts, getValidatedConfig } from './config';
import { resolveCustomHosts } from './lib/custom_host_settings';
import { events } from './lib/event_based_telemetry';
import { ActionsClient } from './actions_client/actions_client';
import { ActionTypeRegistry } from './action_type_registry';
import { AuthTypeRegistry, registerAuthTypes } from './auth_types';
import { createBulkExecutionEnqueuerFunction } from './create_execute_function';
import { registerActionsUsageCollector } from './usage';
import type { ILicenseState } from './lib';
import {
  ActionExecutor,
  TaskRunnerFactory,
  LicenseState,
  spaceIdToNamespace,
  LeasePool,
} from './lib';
import type {
  Services,
  ActionType,
  InMemoryConnector,
  ActionTypeConfig,
  ActionTypeSecrets,
  ActionTypeParams,
  ActionsRequestHandlerContext,
  UnsecuredServices,
  ConnectorLifecycleListener,
} from './types';

import type { ActionsConfigurationUtilities } from './actions_config';
import { getActionsConfigurationUtilities } from './actions_config';

import { defineRoutes } from './routes';
import { setupInboundEvents, type ConnectorEventEmitter } from './inbound';
import { registerConnectorEventTopics } from './inbound/register_connector_event_topics';
import { setConnectorEventPublisher } from './inbound/publish_connector_event';
import { initializeActionsTelemetry, scheduleActionsTelemetry } from './usage/task';
import {
  initializeOAuthStateCleanupTask,
  scheduleOAuthStateCleanupTask,
} from './lib/oauth_state_cleanup_task';
import {
  initializeUserConnectorTokenCleanupTask,
  scheduleUserConnectorTokenCleanupTask,
} from './lib/user_connector_token_cleanup_task';
import {
  CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
  CONNECTOR_SIGNING_KEY_SAVED_OBJECT_TYPE,
  ACTION_SAVED_OBJECT_TYPE,
  ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE,
  ALERT_SAVED_OBJECT_TYPE,
  CONNECTOR_TOKEN_SAVED_OBJECT_TYPE,
  USER_CONNECTOR_TOKEN_SAVED_OBJECT_TYPE,
} from './constants/saved_objects';
import { createConnectorJwtSigner } from './lib/connector_signing_keys';
import { setupSavedObjects } from './saved_objects';
import { ACTIONS_FEATURE } from './feature';
import { ActionsAuthorization } from './authorization/actions_authorization';
import { ensureSufficientLicense } from './lib/ensure_sufficient_license';
import { getCurrentUserProfileIdFromRequest } from './lib/get_current_user_profile_id';
import { renderMustacheObject } from './lib/mustache_renderer';
import { getAlertHistoryEsIndex } from './preconfigured_connectors/alert_history_es_index/alert_history_es_index';
import { createAlertHistoryIndexTemplate } from './preconfigured_connectors/alert_history_es_index/create_alert_history_index_template';
import {
  ACTIONS_CONNECTOR_CATALOG_ENABLED_FLAG,
  ACTIONS_FEATURE_ID,
  AlertHistoryEsIndexConnectorId,
} from '../common';
import { EVENT_LOG_ACTIONS, EVENT_LOG_PROVIDER } from './constants/event_log';
import { ConnectorTokenClient } from './lib/connector_token_client';
import { UserConnectorTokenClient } from './lib/user_connector_token_client';
import { InMemoryMetrics, registerClusterCollector, registerNodeCollector } from './monitoring';
import type { ConnectorWithOptionalDeprecation } from './application/connector/lib';
import { isConnectorDeprecated } from './application/connector/lib';
import { createSubActionConnectorFramework } from './sub_action_framework';
import type {
  ICaseServiceAbstract,
  IServiceAbstract,
  SubActionConnectorType,
} from './sub_action_framework/types';
import { SubActionConnector } from './sub_action_framework/sub_action_connector';
import { CaseConnector } from './sub_action_framework/case';
import type { IUnsecuredActionsClient } from './unsecured_actions_client/unsecured_actions_client';
import { UnsecuredActionsClient } from './unsecured_actions_client/unsecured_actions_client';
import { createBulkUnsecuredExecutionEnqueuerFunction } from './create_unsecured_execute_function';
import { createSystemConnectors } from './create_system_actions';
import { ConnectorUsageReportingTask } from './usage/connector_usage_reporting_task';
import { ConnectorRateLimiter } from './lib/connector_rate_limiter';
import { OAuthRateLimiter } from './lib/oauth_rate_limiter';
import type { GetAxiosInstanceWithAuthFnOpts, GetCredentialFnOpts } from './lib/get_axios_instance';
import { getAxiosInstanceWithAuth, getCredentialWithAuth } from './lib/get_axios_instance';
import type { AgentConnectorRunner } from './lib/agent_connector_runner';
import { RelayClient, type RelayClientContract } from './lib/relay';
import {
  buildTypeFromStoredSpec,
  CATALOG_MAX_MANIFEST_ENTRIES,
  CATALOG_REQUEST_WAIT_MS,
  createCatalogIconStore,
  createConnectorCatalogStorage,
  createContentHashVerifier,
  startConnectorCatalog,
  syncConnectorCatalog,
  type CatalogIconStore,
  type ConnectorCatalogHandle,
} from './lib/connector_catalog';
import { checkEprManifestUpdate, createEprCatalogSource } from './lib/connector_catalog/epr';

export interface PluginSetupContract {
  registerType<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
    Params extends ActionTypeParams = ActionTypeParams,
    ExecutorResultData = void,
  >(
    actionType: ActionType<Config, Secrets, Params, ExecutorResultData>
  ): void;

  registerSubActionConnectorType<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
  >(
    connector: SubActionConnectorType<Config, Secrets>
  ): void;

  getAxiosInstanceWithAuth(opts: GetAxiosInstanceWithAuthFnOpts): Promise<AxiosInstance>;

  getCredential(opts: GetCredentialFnOpts): CredentialAccessor;

  /** Signs claims with the Kibana-managed key of a connector whose spec publishes keys. */
  getConnectorJwtSigner(
    connectorId: string,
    signingKey: ConnectorSigningKey
  ): (claims: Record<string, unknown>) => Promise<string>;

  /**
   * Process-wide pool for reusable, long-lived connector clients. Empty until a client
   * type is registered.
   */
  getClientLeasePool(): LeasePool<unknown>;

  isPreconfiguredConnector(connectorId: string): boolean;

  getSubActionConnectorClass: <Config, Secrets>() => IServiceAbstract<Config, Secrets>;
  getCaseConnectorClass: <Config, Secrets, Incident, GetIncidentResponse>() => ICaseServiceAbstract<
    Config,
    Secrets,
    Incident,
    GetIncidentResponse
  >;
  getActionsHealth: () => { hasPermanentEncryptionKey: boolean };
  getActionsConfigurationUtilities: () => ActionsConfigurationUtilities;
  getRelayClient: () => RelayClientContract | undefined;
  setEnabledConnectorTypes: (connectorTypes: EnabledConnectorTypes) => void;

  isActionTypeEnabled(id: string, options?: { notifyUsage: boolean }): boolean;

  registerConnectorLifecycleListener(listener: ConnectorLifecycleListener): void;

  /**
   * Registers the single consumer that receives connector events from the public inbound hub.
   * Throws if an emitter is already registered (exactly one emitter is supported).
   */
  registerConnectorEventEmitter(emitter: ConnectorEventEmitter): void;

  /**
   * Registers the runner that sends requests of agent-based connectors (those
   * with `agentPolicyId` set) through Elastic Agent. Only one is supported.
   */
  registerAgentConnectorRunner(runner: AgentConnectorRunner): void;

  getAgentConnectorRunner(): AgentConnectorRunner | undefined;
}

export interface PluginStartContract {
  isActionTypeEnabled(id: string, options?: { notifyUsage: boolean }): boolean;

  isActionExecutable(
    actionId: string,
    actionTypeId: string,
    options?: { notifyUsage: boolean }
  ): boolean;

  getAllTypes: ActionTypeRegistry['getAllTypes'];

  listTypes(featureId?: string): ReturnType<ActionTypeRegistry['list']>;

  getActionsClientWithRequest(request: KibanaRequest): Promise<PublicMethodsOf<ActionsClient>>;

  /**
   * Returns an ActionsClient that is bound to the provided spaceId (namespace) while preserving
   * the original request (and its auth context).
   *
   * This enables space-agnostic consumers to manage/execute connectors in a fixed space
   * without forging fake requests (which can break auth under UIAM).
   */
  getActionsClientWithRequestInSpace(
    request: KibanaRequest,
    spaceId: SpaceId
  ): Promise<PublicMethodsOf<ActionsClient>>;

  getActionsAuthorizationWithRequest(request: KibanaRequest): PublicMethodsOf<ActionsAuthorization>;

  inMemoryConnectors: InMemoryConnector[];

  getUnsecuredActionsClient(): IUnsecuredActionsClient;

  renderActionParameterTemplates<Params extends ActionTypeParams = ActionTypeParams>(
    actionTypeId: string,
    actionId: string,
    params: Params,
    variables: Record<string, unknown>
  ): Params;

  isSystemActionConnector: (connectorId: string) => boolean;

  /**
   * Add a new dynamic InMemoryConnector to the inMemoryConnectors list if a connector with the id doesn't already exist.
   * @param connector to add to the inMemoryConnectors list
   * @returns boolean indicating whether the connector was added or not
   */
  registerDynamicConnector: (connector: InMemoryConnector) => boolean;

  /**
   * Remove a previously registered dynamic InMemoryConnector from the inMemoryConnectors list.
   * Only connectors flagged as dynamic (via registerDynamicConnector) can be removed this way;
   * preconfigured or system connectors are left untouched.
   * Triggers client-pool eviction (fire-and-forget); cache keys are dropped before return so a
   * re-register of the same id cannot reuse a stale pooled client.
   * @param connectorId id of the dynamic connector to remove
   * @returns boolean indicating whether the connector was removed or not
   */
  unregisterDynamicConnector: (connectorId: string) => boolean;
  getRelayClient: () => RelayClientContract | undefined;

  /**
   * Returns the subset of `connectorIds` for which the current user holds a usable OAuth token:
   * unexpired, or refreshable with an unexpired refresh token.
   */
  getUsableUserOAuthConnectorIds: (
    request: KibanaRequest,
    connectorIds: string[]
  ) => Promise<Set<string>>;

  /** Resolves when the first connector catalog load is done, failed, or timed out. Never rejects. */
  whenCatalogReady(): Promise<void>;
}

export interface ActionsPluginsSetup {
  taskManager: TaskManagerSetupContract;
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
  licensing: LicensingPluginSetup;
  eventLog: IEventLogService;
  usageCollection?: UsageCollectionSetup;
  security?: SecurityPluginSetup;
  features: FeaturesPluginSetup;
  spaces?: SpacesPluginSetup;
  monitoringCollection?: MonitoringCollectionSetup;
  serverless?: ServerlessPluginSetup;
  cloud: CloudSetup;
  usageApi?: UsageApiSetup;
}

export interface ActionsPluginsStart {
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  taskManager: TaskManagerStartContract;
  licensing: LicensingPluginStart;
  eventLog: IEventLogClientService;
  spaces?: SpacesPluginStart;
  security?: SecurityPluginStart;
  serverless?: ServerlessPluginStart;
  packageRegistry?: PackageRegistryPluginStart;
}

const includedHiddenTypes = [
  ACTION_SAVED_OBJECT_TYPE,
  CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
  CONNECTOR_SIGNING_KEY_SAVED_OBJECT_TYPE,
  ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE,
  ALERT_SAVED_OBJECT_TYPE,
  CONNECTOR_TOKEN_SAVED_OBJECT_TYPE,
];

export class ActionsPlugin implements Plugin<
  PluginSetupContract,
  PluginStartContract,
  ActionsPluginsSetup,
  ActionsPluginsStart
> {
  private readonly logger: Logger;
  private readonly kibanaVersion: string;
  private readonly actionsConfig: ActionsConfig;
  private taskRunnerFactory?: TaskRunnerFactory;
  private actionTypeRegistry?: ActionTypeRegistry;
  private authTypeRegistry?: AuthTypeRegistry;
  private actionExecutor?: ActionExecutor;
  private licenseState: ILicenseState | null = null;
  private security?: SecurityPluginSetup;
  private securityStart?: SecurityPluginStart;
  private spaces?: SpacesPluginSetup;
  private eventLogService?: IEventLogService;
  private eventLogger?: IEventLogger;
  private isESOCanEncrypt?: boolean;
  private usageCounter?: UsageCounter;
  private readonly telemetryLogger: Logger;
  private inMemoryConnectors: InMemoryConnector[];
  private inMemoryMetrics: InMemoryMetrics;
  private connectorUsageReportingTask: ConnectorUsageReportingTask | undefined;
  private connectorLifecycleListeners: ConnectorLifecycleListener[] = [];
  private connectorEventEmitter?: ConnectorEventEmitter;
  /** Topics registered in setup when inbound events are enabled. `start` installs the publisher only when this is set. */
  private connectorEventTopicsByEventId?: ReturnType<typeof registerConnectorEventTopics>;
  private agentConnectorRunner?: AgentConnectorRunner;
  private skippedPreconfiguredConnectorIds: Set<string> = new Set();
  // Process-wide: a warm client must outlive a single action, and the per-action context is
  // discarded when the action returns, so the plugin instance owns the pool.
  private readonly clientLeasePool: LeasePool<unknown>;
  private relayClient?: RelayClientContract;
  private setupContract?: PluginSetupContract;
  private isCatalogFeatureFlagEnabled = false;
  private connectorCatalogFeatureFlagSubscription?: Subscription;
  private connectorCatalog?: ConnectorCatalogHandle;
  private readonly catalogIconStore: CatalogIconStore = createCatalogIconStore();
  private catalogReady: Promise<void> = Promise.resolve();
  // Request paths wait on this instead of catalogReady. It resolves at ready or after CATALOG_REQUEST_WAIT_MS.
  private catalogRequestWait: Promise<void> = Promise.resolve();
  private catalogRequestWaitTimer?: ReturnType<typeof setTimeout>;
  private isStopping = false;

  constructor(initContext: PluginInitializerContext) {
    this.logger = initContext.logger.get();
    this.kibanaVersion = initContext.env.packageInfo.version;
    this.clientLeasePool = new LeasePool<unknown>(this.logger);
    this.actionsConfig = getValidatedConfig(
      this.logger,
      resolveCustomHosts(this.logger, initContext.config.get<ActionsConfig>())
    );
    this.telemetryLogger = initContext.logger.get('usage');
    this.inMemoryConnectors = [];
    this.inMemoryMetrics = new InMemoryMetrics(initContext.logger.get('in_memory_metrics'));
  }

  public setup(
    core: CoreSetup<ActionsPluginsStart, PluginStartContract>,
    plugins: ActionsPluginsSetup
  ): PluginSetupContract {
    this.licenseState = new LicenseState(plugins.licensing.license$);
    this.isESOCanEncrypt = plugins.encryptedSavedObjects.canEncrypt;

    if (!this.isESOCanEncrypt) {
      this.logger.warn(
        'APIs are disabled because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command.'
      );
    }

    plugins.features.registerKibanaFeature(ACTIONS_FEATURE);

    this.eventLogService = plugins.eventLog;
    plugins.eventLog.registerProviderActions(EVENT_LOG_PROVIDER, Object.values(EVENT_LOG_ACTIONS));
    this.eventLogger = plugins.eventLog.getLogger({
      event: { provider: EVENT_LOG_PROVIDER },
    });
    events.forEach((eventConfig) => core.analytics.registerEventType(eventConfig));
    const actionExecutor = new ActionExecutor({
      isESOCanEncrypt: this.isESOCanEncrypt,
      connectorRateLimiter: new ConnectorRateLimiter({ config: this.actionsConfig.rateLimiter }),
    });

    // get executions count
    const taskRunnerFactory = new TaskRunnerFactory(actionExecutor, this.inMemoryMetrics);
    const actionsConfigUtils = getActionsConfigurationUtilities(this.actionsConfig);
    this.relayClient = this.actionsConfig.relay
      ? new RelayClient({
          baseUrl: this.actionsConfig.relay.url,
          configurationUtilities: actionsConfigUtils,
          logger: this.logger.get('relay-client'),
          useSystemIdentity: this.actionsConfig.relay.uiam?.enabled ?? false,
          getSystemIdentity: () => this.securityStart?.authc.systemIdentity,
        })
      : undefined;

    if (this.actionsConfig.preconfiguredAlertHistoryEsIndex) {
      this.inMemoryConnectors.push(getAlertHistoryEsIndex());
    }

    for (const preconfiguredId of Object.keys(this.actionsConfig.preconfigured)) {
      if (preconfiguredId !== AlertHistoryEsIndexConnectorId) {
        const rawPreconfiguredConnector: ConnectorWithOptionalDeprecation = {
          ...this.actionsConfig.preconfigured[preconfiguredId],
          id: preconfiguredId,
          isPreconfigured: true,
          isSystemAction: false,
          isConnectorTypeDeprecated: false,
        };

        this.inMemoryConnectors.push({
          ...rawPreconfiguredConnector,
          isDeprecated: isConnectorDeprecated(rawPreconfiguredConnector),
          isConnectorTypeDeprecated: false,
        });
      } else {
        this.logger.warn(
          `Preconfigured connectors cannot have the id "${AlertHistoryEsIndexConnectorId}" because this is a reserved id.`
        );
      }
    }

    const actionTypeRegistry = new ActionTypeRegistry({
      licensing: plugins.licensing,
      taskRunnerFactory,
      taskManager: plugins.taskManager,
      actionsConfigUtils,
      licenseState: this.licenseState,
      inMemoryConnectors: this.inMemoryConnectors,
    });
    this.taskRunnerFactory = taskRunnerFactory;
    this.actionTypeRegistry = actionTypeRegistry;
    this.actionExecutor = actionExecutor;
    this.security = plugins.security;
    this.spaces = plugins.spaces;

    includedHiddenTypes.push(USER_CONNECTOR_TOKEN_SAVED_OBJECT_TYPE);

    this.authTypeRegistry = new AuthTypeRegistry();
    registerAuthTypes(this.authTypeRegistry);

    setupSavedObjects(
      core.savedObjects,
      plugins.encryptedSavedObjects,
      this.actionTypeRegistry!,
      plugins.taskManager.index,
      this.inMemoryConnectors,
      async () => {
        const [coreStart] = await core.getStartServices();
        return coreStart.savedObjects.createInternalRepository([ACTION_SAVED_OBJECT_TYPE]);
      }
    );

    const usageCollection = plugins.usageCollection;
    if (usageCollection) {
      registerActionsUsageCollector(
        usageCollection,
        this.actionsConfig,
        core.getStartServices().then(([_, { taskManager }]) => taskManager)
      );
    }

    core.http.registerRouteHandlerContext<ActionsRequestHandlerContext, 'actions'>(
      'actions',
      this.createRouteHandlerContext(core, actionsConfigUtils)
    );
    if (usageCollection) {
      const eventLogIndex = this.eventLogService.getIndexPattern();

      initializeActionsTelemetry(
        this.telemetryLogger,
        plugins.taskManager,
        core,
        this.getInMemoryConnectors,
        eventLogIndex
      );

      // We plan to remove the usage config from this plugin in the future in favor of the new Usage API plugin.
      let usageApiConfig: Writable<ActionsConfig['usage']> = {};
      if (plugins.usageApi?.config) {
        usageApiConfig.enabled = plugins.usageApi?.config?.enabled;
        usageApiConfig.url = plugins.usageApi?.config?.url;
        if (plugins.usageApi?.config?.tls?.ca) {
          // Normalize the CA path to the format expected by the ConnectorUsageReportingTask
          usageApiConfig.ca = { path: plugins.usageApi.config.tls.ca };
        }
      } else {
        // If no configuration is provided via the Usage API plugin, use the configuration from this plugin.
        usageApiConfig = this.actionsConfig.usage;
      }

      this.connectorUsageReportingTask = new ConnectorUsageReportingTask({
        logger: this.logger,
        eventLogIndex,
        core,
        taskManager: plugins.taskManager,
        projectId: plugins.cloud.serverless.projectId,
        config: usageApiConfig,
      });
    }

    // Usage counter for telemetry
    this.usageCounter = plugins.usageCollection?.createUsageCounter(ACTIONS_FEATURE_ID);

    if (plugins.monitoringCollection) {
      registerNodeCollector({
        monitoringCollection: plugins.monitoringCollection,
        inMemoryMetrics: this.inMemoryMetrics,
      });
      registerClusterCollector({
        monitoringCollection: plugins.monitoringCollection,
        core,
      });
    }

    initializeOAuthStateCleanupTask(this.logger, plugins.taskManager, core);
    initializeUserConnectorTokenCleanupTask(this.logger, plugins.taskManager, core);

    const subActionFramework = createSubActionConnectorFramework({
      actionTypeRegistry,
      logger: this.logger,
      actionsConfigUtils,
    });

    // Initialize OAuth rate limiter
    const oauthRateLimiter = new OAuthRateLimiter({
      config: this.actionsConfig.auth.oauth_authorization_code.rate_limits,
    });

    // Routes
    const router = core.http.createRouter<ActionsRequestHandlerContext>();
    const inboundEvents = setupInboundEvents({
      actionsConfigUtils,
      http: core.http,
      getStartServices: core.getStartServices,
      logger: this.logger,
      inMemoryConnectors: this.inMemoryConnectors,
      getConnectorEventEmitter: () => this.connectorEventEmitter,
    });
    if (actionsConfigUtils.isInboundEventsEnabled()) {
      this.connectorEventTopicsByEventId = registerConnectorEventTopics((topic) => {
        core.pubsub.registerTopic(topic);
      });
    }
    defineRoutes({
      getSpaceId: (request) => request.spaceId,
      router,
      licenseState: this.licenseState,
      actionsConfigUtils,
      usageCounter: this.usageCounter,
      logger: this.logger,
      core,
      oauthRateLimiter,
      inboundEvents,
    });

    const setupContract: PluginSetupContract = {
      registerType: <
        Config extends ActionTypeConfig = ActionTypeConfig,
        Secrets extends ActionTypeSecrets = ActionTypeSecrets,
        Params extends ActionTypeParams = ActionTypeParams,
        ExecutorResultData = void,
      >(
        actionType: ActionType<Config, Secrets, Params, ExecutorResultData>
      ) => {
        ensureSufficientLicense(actionType);
        actionTypeRegistry.register(actionType);
      },
      registerSubActionConnectorType: <
        Config extends ActionTypeConfig = ActionTypeConfig,
        Secrets extends ActionTypeSecrets = ActionTypeSecrets,
      >(
        connector: SubActionConnectorType<Config, Secrets>
      ) => {
        subActionFramework.registerConnector(connector);
      },
      getAxiosInstanceWithAuth: this.getAxiosInstanceWithAuthHelper(
        actionsConfigUtils,
        plugins.cloud
      ),
      getCredential: this.getCredentialHelper(actionsConfigUtils),
      getConnectorJwtSigner: (connectorId: string, { jwtType }: ConnectorSigningKey) =>
        createConnectorJwtSigner({
          getEncryptedSavedObjectsClient: async () => {
            const [, { encryptedSavedObjects }] = await core.getStartServices();
            return encryptedSavedObjects.getClient({
              includedHiddenTypes: [CONNECTOR_SIGNING_KEY_SAVED_OBJECT_TYPE],
            });
          },
          getSavedObjectsRepository: async () => {
            const [coreStart] = await core.getStartServices();
            return coreStart.savedObjects.createInternalRepository([ACTION_SAVED_OBJECT_TYPE]);
          },
          connectorId,
          jwtType,
        }),
      getClientLeasePool: () => this.clientLeasePool,
      isPreconfiguredConnector: (connectorId: string): boolean => {
        return !!this.inMemoryConnectors.find(
          (inMemoryConnector) =>
            inMemoryConnector.isPreconfigured && inMemoryConnector.id === connectorId
        );
      },
      getSubActionConnectorClass: () => SubActionConnector,
      getCaseConnectorClass: () => CaseConnector,
      getActionsHealth: () => {
        return {
          hasPermanentEncryptionKey: plugins.encryptedSavedObjects.canEncrypt,
        };
      },
      getActionsConfigurationUtilities: () => actionsConfigUtils,
      getRelayClient: () => this.relayClient,
      setEnabledConnectorTypes: (connectorTypes) => {
        if (
          !!plugins.serverless &&
          this.actionsConfig.enabledActionTypes.length === 1 &&
          this.actionsConfig.enabledActionTypes[0] === AllowedHosts.Any
        ) {
          this.actionsConfig.enabledActionTypes.pop();
          this.actionsConfig.enabledActionTypes.push(...connectorTypes);
        } else {
          throw new Error(
            "Enabled connector types can be set only if they haven't already been set in the config"
          );
        }
      },
      isActionTypeEnabled: (id, options = { notifyUsage: false }) => {
        return this.actionTypeRegistry!.isActionTypeEnabled(id, options);
      },
      registerConnectorLifecycleListener: (listener: ConnectorLifecycleListener) => {
        this.connectorLifecycleListeners.push(listener);
      },
      registerConnectorEventEmitter: (emitter: ConnectorEventEmitter) => {
        if (this.connectorEventEmitter !== undefined) {
          throw new Error(
            'A connector event emitter is already registered; only one emitter is supported.'
          );
        }
        this.connectorEventEmitter = emitter;
      },
      registerAgentConnectorRunner: (runner: AgentConnectorRunner) => {
        if (this.agentConnectorRunner !== undefined) {
          throw new Error('An agent connector runner is already registered');
        }
        this.agentConnectorRunner = runner;
      },
      getAgentConnectorRunner: () => this.agentConnectorRunner,
    };
    // Kept for start(): catalog types are built with the same setup helpers that stack_connectors uses.
    this.setupContract = setupContract;
    return setupContract;
  }

  public start(core: CoreStart, plugins: ActionsPluginsStart): PluginStartContract {
    const connectorEventTopicsByEventId = this.connectorEventTopicsByEventId;
    if (connectorEventTopicsByEventId) {
      setConnectorEventPublisher({
        pubsub: core.pubsub,
        logger: this.logger,
        topics: connectorEventTopicsByEventId,
      });
    }
    this.securityStart = plugins.security;
    if (this.actionsConfig.relay?.uiam?.enabled && !plugins.security?.authc.systemIdentity) {
      this.logger.warn(
        '`xpack.actions.relay.uiam.enabled` is set but this Kibana has no UIAM system identity. Relay requests will fail until `xpack.security.uiam` is configured with a client certificate (`ssl.certificate` and `ssl.key`).'
      );
    }

    const connectorCatalog = this.startConnectorCatalog(core, plugins.packageRegistry);
    this.connectorCatalogFeatureFlagSubscription = core.featureFlags
      .getBooleanValue$(ACTIONS_CONNECTOR_CATALOG_ENABLED_FLAG, false)
      .subscribe((isCatalogEnabled: boolean) => {
        this.isCatalogFeatureFlagEnabled = isCatalogEnabled;
      });

    const {
      logger,
      licenseState,
      actionExecutor,
      actionTypeRegistry,
      taskRunnerFactory,
      isESOCanEncrypt,
      instantiateAuthorization,
      getUnsecuredSavedObjectsClient,
      actionsConfig,
    } = this;

    const actionsConfigUtils = getActionsConfigurationUtilities(actionsConfig);

    licenseState?.setNotifyUsage(plugins.licensing.featureUsage.notifyUsage);

    const encryptedSavedObjectsClient = plugins.encryptedSavedObjects.getClient({
      includedHiddenTypes,
    });

    this.throwIfSystemActionsInConfig();

    /**
     * Warning: this call mutates the inMemory collection
     *
     * Warning: it maybe possible for the task manager to start before
     * the system actions are being set.
     *
     * Issue: https://github.com/elastic/kibana/issues/160797
     */
    this.setSystemActions();

    this.detectPreconfiguredConflicts(core);

    const createActionsClient = async ({
      request,
      unsecuredSavedObjectsClient,
      spaceId,
    }: {
      request: KibanaRequest;
      unsecuredSavedObjectsClient: SavedObjectsClientContract;
      spaceId?: SpaceId;
    }) => {
      await this.catalogRequestWait;
      return new ActionsClient({
        publicBaseUrl: core.http.basePath.publicBaseUrl,
        connectorSigningKeysEnabled: this.actionsConfig.connectorSigningKeys.enabled,
        logger,
        unsecuredSavedObjectsClient,
        actionTypeRegistry: actionTypeRegistry!,
        catalogIconStore: this.catalogIconStore,
        authTypeRegistry: this.authTypeRegistry!,
        kibanaIndices: core.savedObjects.getAllIndices(),
        scopedClusterClient: core.elasticsearch.client.asScoped(request),
        inMemoryConnectors: this.inMemoryConnectors,
        request,
        spaceId,
        authorization: instantiateAuthorization(request),
        actionExecutor: actionExecutor!,
        bulkExecutionEnqueuer: createBulkExecutionEnqueuerFunction({
          taskManager: plugins.taskManager,
          actionTypeRegistry: actionTypeRegistry!,
          isESOCanEncrypt: isESOCanEncrypt!,
          inMemoryConnectors: this.inMemoryConnectors,
          configurationUtilities: actionsConfigUtils,
          logger,
        }),
        auditLogger: this.security?.audit.asScoped(request),
        usageCounter: this.usageCounter,
        connectorTokenClient: new ConnectorTokenClient({
          unsecuredSavedObjectsClient,
          encryptedSavedObjectsClient,
          logger,
          configurationUtilities: actionsConfigUtils,
        }),
        async getEventLogClient() {
          return plugins.eventLog.getClient(request);
        },
        getAxiosInstanceWithAuth: this.getAxiosInstanceWithAuthHelper(actionsConfigUtils),
        spaces: this.spaces?.spacesService,
        isESOCanEncrypt: isESOCanEncrypt!,
        encryptedSavedObjectsClient,
        connectorLifecycleListeners: this.connectorLifecycleListeners,
        getCurrentUserProfileId,
        evictClientPool: async (connectorId: string) => {
          await this.clientLeasePool.evict(connectorId);
        },
        securityService: core.security,
      });
    };

    const throwIfCannotEncrypt = () => {
      if (isESOCanEncrypt !== true) {
        throw new Error(
          `Unable to create actions client because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command.`
        );
      }
    };

    const getActionsClientWithRequest = async (request: KibanaRequest) => {
      throwIfCannotEncrypt();

      const unsecuredSavedObjectsClient = getUnsecuredSavedObjectsClient(
        core.savedObjects,
        request
      );
      return await createActionsClient({ request, unsecuredSavedObjectsClient });
    };

    const getActionsClientWithRequestInSpace = async (request: KibanaRequest, spaceId: SpaceId) => {
      throwIfCannotEncrypt();

      const unsecuredSavedObjectsClient = getUnsecuredSavedObjectsClient(
        core.savedObjects,
        request
      ).asScopedToNamespace(spaceId);

      return await createActionsClient({ request, unsecuredSavedObjectsClient, spaceId });
    };

    const getUnsecuredActionsClient = () => {
      const internalSavedObjectsRepository = core.savedObjects.createInternalRepository([
        ACTION_SAVED_OBJECT_TYPE,
        ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE,
      ]);

      return new UnsecuredActionsClient({
        actionExecutor: actionExecutor!,
        clusterClient: core.elasticsearch.client,
        executionEnqueuer: createBulkUnsecuredExecutionEnqueuerFunction({
          taskManager: plugins.taskManager,
          connectorTypeRegistry: actionTypeRegistry!,
          inMemoryConnectors: this.inMemoryConnectors,
          configurationUtilities: actionsConfigUtils,
        }),
        inMemoryConnectors: this.inMemoryConnectors,
        internalSavedObjectsRepository,
        kibanaIndices: core.savedObjects.getAllIndices(),
        logger: this.logger,
        connectorTypeRegistry: actionTypeRegistry!,
        waitForCatalog: () => this.catalogRequestWait,
      });
    };

    const secureGetActionsClientWithRequest = (request: KibanaRequest) =>
      getActionsClientWithRequest(request);

    this.eventLogService!.registerSavedObjectProvider('action', (request) => {
      const client = secureGetActionsClientWithRequest(request);
      return (objects?: SavedObjectsBulkGetObject[]) =>
        objects
          ? Promise.all(
              objects.map(
                async (objectItem) =>
                  /**
                   * TODO: Change with getBulk
                   */
                  await (await client).get({ id: objectItem.id, throwIfSystemAction: false })
              )
            )
          : Promise.resolve([]);
    });

    const getScopedSavedObjectsClientWithoutAccessToActions = (request: KibanaRequest) =>
      core.savedObjects.getScopedClient(request);

    const getInternalSavedObjectsRepositoryWithoutAccessToActions = () =>
      core.savedObjects.createInternalRepository();

    /**
     * Resolves profile UID from the `Authorization` API-key header for callers that run under a
     * `FakeRequest` (action executor / background execution), where there is no browser session
     * and `userProfiles.getCurrent` cannot run. Core resolves an Elasticsearch key by looking it up,
     * and a UIAM key, which Elasticsearch can't look up, from the creator UIAM reports. For real
     * `KibanaRequest` traffic, use `getCurrentUserProfileIdFromRequest` instead.
     */
    async function getCurrentUserProfileIdFromAPIKey(
      request: KibanaRequest
    ): Promise<string | undefined> {
      // Sessions and Basic credentials fall back to the executor's current user; resolving them
      // here would read the session or activate the profile on every run.
      if (HTTPAuthorizationHeader.parseFromRequest(request)?.scheme.toLowerCase() !== 'apikey') {
        return undefined;
      }
      try {
        return (await core.userProfile.getCurrentProfileId({ request })) ?? undefined;
      } catch (error) {
        logger.debug(
          `Failed to resolve the profile ID of the API key: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
      return undefined;
    }

    const getCurrentUserProfileId = (requestWithAuth: KibanaRequest) =>
      getCurrentUserProfileIdFromRequest(requestWithAuth, plugins.security, logger);

    actionExecutor!.initialize({
      logger,
      eventLogger: this.eventLogger!,
      spaces: plugins.spaces?.spacesService,
      security: core.security,
      getServices: this.getServicesFactory(
        getScopedSavedObjectsClientWithoutAccessToActions,
        core.elasticsearch,
        encryptedSavedObjectsClient,
        (request: KibanaRequest) => this.getUnsecuredSavedObjectsClient(core.savedObjects, request),
        actionsConfigUtils
      ),
      getUnsecuredServices: this.getUnsecuredServicesFactory(
        getInternalSavedObjectsRepositoryWithoutAccessToActions,
        core.elasticsearch,
        encryptedSavedObjectsClient,
        () => this.getUnsecuredSavedObjectsClientWithFakeRequest(core.savedObjects),
        actionsConfigUtils
      ),
      encryptedSavedObjectsClient,
      actionTypeRegistry: actionTypeRegistry!,
      inMemoryConnectors: this.inMemoryConnectors,
      getActionsAuthorizationWithRequest(request: KibanaRequest) {
        return instantiateAuthorization(request);
      },
      analyticsService: core.analytics,
      getCurrentUserProfileIdFromAPIKey,
      kibanaVersion: this.kibanaVersion,
    });

    taskRunnerFactory!.initialize({
      logger,
      actionTypeRegistry: actionTypeRegistry!,
      encryptedSavedObjectsClient,
      spaceIdToNamespace: (spaceId?: string) => spaceIdToNamespace(plugins.spaces, spaceId),
      savedObjectsRepository: core.savedObjects.createInternalRepository([
        ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE,
      ]),
    });

    this.eventLogService!.isEsContextReady()
      .then(() => {
        scheduleActionsTelemetry(this.telemetryLogger, plugins.taskManager);
        scheduleOAuthStateCleanupTask(this.logger, plugins.taskManager);
        scheduleUserConnectorTokenCleanupTask(this.logger, plugins.taskManager);
      })
      .catch(() => {});

    if (this.actionsConfig.preconfiguredAlertHistoryEsIndex) {
      createAlertHistoryIndexTemplate({
        client: core.elasticsearch.client.asInternalUser,
        logger: this.logger,
      }).catch(() => {});
    }

    this.validateEnabledConnectorTypes(plugins, connectorCatalog.ready);

    this.connectorUsageReportingTask?.start(plugins.taskManager).catch(() => {});

    return {
      isActionTypeEnabled: (id, options = { notifyUsage: false }) => {
        return this.actionTypeRegistry!.isActionTypeEnabled(id, options);
      },
      isActionExecutable: (
        actionId: string,
        actionTypeId: string,
        options = { notifyUsage: false }
      ) => {
        return this.actionTypeRegistry!.isActionExecutable(actionId, actionTypeId, options);
      },
      getAllTypes: actionTypeRegistry!.getAllTypes.bind(actionTypeRegistry),
      listTypes: (featureId?: string) => {
        return this.actionTypeRegistry!.list({ featureId, exposeValidation: true });
      },
      getActionsAuthorizationWithRequest(request: KibanaRequest) {
        return instantiateAuthorization(request);
      },
      getActionsClientWithRequest: secureGetActionsClientWithRequest,
      getActionsClientWithRequestInSpace,
      getUnsecuredActionsClient,
      inMemoryConnectors: this.inMemoryConnectors,
      renderActionParameterTemplates: (...args) =>
        renderActionParameterTemplates(this.logger, actionTypeRegistry, ...args),
      isSystemActionConnector: (connectorId: string): boolean => {
        return this.inMemoryConnectors.some(
          (inMemoryConnector) =>
            inMemoryConnector.isSystemAction && inMemoryConnector.id === connectorId
        );
      },
      registerDynamicConnector: (connector: InMemoryConnector) =>
        this.registerDynamicConnector(connector),
      unregisterDynamicConnector: (connectorId: string) =>
        this.unregisterDynamicConnector(connectorId),
      getRelayClient: () => this.relayClient,
      whenCatalogReady: () => this.catalogReady,
      getUsableUserOAuthConnectorIds: async (request: KibanaRequest, connectorIds: string[]) => {
        throwIfCannotEncrypt();
        const profileUid = await getCurrentUserProfileId(request);
        if (!profileUid) {
          return new Set<string>();
        }
        return new UserConnectorTokenClient({
          unsecuredSavedObjectsClient: getUnsecuredSavedObjectsClient(core.savedObjects, request),
          encryptedSavedObjectsClient,
          logger,
          configurationUtilities: actionsConfigUtils,
        }).getUsableOAuthConnectorIds({ profileUid, connectorIds });
      },
    };
  }

  private getUnsecuredSavedObjectsClient = (
    savedObjects: CoreStart['savedObjects'],
    request: KibanaRequest
  ) =>
    savedObjects.getScopedClient(request, {
      excludedExtensions: [SECURITY_EXTENSION_ID],
      includedHiddenTypes,
    });

  // replace when https://github.com/elastic/kibana/issues/209413 is resolved
  private getUnsecuredSavedObjectsClientWithFakeRequest = (
    savedObjects: CoreStart['savedObjects']
  ) => {
    const fakeRequest = kibanaRequestFactory({ headers: {}, path: '/' });
    return savedObjects.getScopedClient(fakeRequest, {
      excludedExtensions: [SECURITY_EXTENSION_ID],
      includedHiddenTypes,
    });
  };

  private instantiateAuthorization = (request: KibanaRequest) => {
    return new ActionsAuthorization({
      request,
      authorization: this.security?.authz,
    });
  };

  private getServicesFactory(
    getScopedClient: (request: KibanaRequest) => SavedObjectsClientContract,
    elasticsearch: ElasticsearchServiceStart,
    encryptedSavedObjectsClient: EncryptedSavedObjectsClient,
    unsecuredSavedObjectsClient: (request: KibanaRequest) => SavedObjectsClientContract,
    configurationUtilities: ActionsConfigurationUtilities
  ): (request: KibanaRequest) => Services {
    return (request) => {
      return {
        savedObjectsClient: getScopedClient(request),
        scopedClusterClient: elasticsearch.client.asScoped(request).asCurrentUser,
        connectorTokenClient: new ConnectorTokenClient({
          unsecuredSavedObjectsClient: unsecuredSavedObjectsClient(request),
          encryptedSavedObjectsClient,
          logger: this.logger,
          configurationUtilities,
        }),
      };
    };
  }

  private getUnsecuredServicesFactory(
    getSavedObjectRepository: () => ISavedObjectsRepository,
    elasticsearch: ElasticsearchServiceStart,
    encryptedSavedObjectsClient: EncryptedSavedObjectsClient,
    unsecuredSavedObjectsRepository: () => SavedObjectsClientContract,
    configurationUtilities: ActionsConfigurationUtilities
  ): () => UnsecuredServices {
    return () => {
      return {
        savedObjectsClient: getSavedObjectRepository(),
        scopedClusterClient: elasticsearch.client.asInternalUser,
        connectorTokenClient: new ConnectorTokenClient({
          unsecuredSavedObjectsClient: unsecuredSavedObjectsRepository(),
          encryptedSavedObjectsClient,
          logger: this.logger,
          configurationUtilities,
        }),
      };
    };
  }

  private getInMemoryConnectors = () => this.inMemoryConnectors;

  private setSystemActions = () => {
    const systemConnectors = createSystemConnectors(this.actionTypeRegistry?.list() ?? []);
    this.inMemoryConnectors.push(...systemConnectors);
  };

  private detectPreconfiguredConflicts = (core: CoreStart) => {
    const preconfiguredIds = new Set(
      this.inMemoryConnectors.filter((c) => c.isPreconfigured).map((c) => c.id)
    );

    if (preconfiguredIds.size === 0) return;

    const internalRepo = core.savedObjects.createInternalRepository([ACTION_SAVED_OBJECT_TYPE]);

    void (async () => {
      try {
        const rawIds = Array.from(preconfiguredIds).map(
          (id) => `${ACTION_SAVED_OBJECT_TYPE}:${id}`
        );
        const result = await internalRepo.search({
          type: ACTION_SAVED_OBJECT_TYPE,
          query: { ids: { values: rawIds } },
          _source: false,
          namespaces: ['*'],
        });

        const conflictingIds = (result?.hits?.hits ?? [])
          .map((hit) => hit._id?.replace(`${ACTION_SAVED_OBJECT_TYPE}:`, ''))
          .filter((id): id is string => id !== undefined && preconfiguredIds.has(id));

        if (conflictingIds.length > 0) {
          this.skippedPreconfiguredConnectorIds = new Set(conflictingIds);
          const conflictSet = new Set(conflictingIds);
          this.inMemoryConnectors.splice(
            0,
            this.inMemoryConnectors.length,
            ...this.inMemoryConnectors.filter((c) => !(c.isPreconfigured && conflictSet.has(c.id)))
          );
          this.logger.error(
            i18n.translate('xpack.actions.preconfiguredConnectorConflictSkipped', {
              defaultMessage:
                'Preconfigured {count, plural, one {connector} other {connectors}} with {count, plural, one {ID} other {IDs}} [{ids}] {count, plural, one {conflicts} other {conflict}} with existing saved {count, plural, one {connector} other {connectors}} and {count, plural, one {was} other {were}} skipped.',
              values: {
                count: conflictingIds.length,
                ids: conflictingIds.join(', '),
              },
            })
          );
        }
      } catch (err) {
        this.logger.debug(`Failed to check for preconfigured connector conflicts: ${err.message}`);
      }
    })();
  };

  private throwIfSystemActionsInConfig = () => {
    const hasSystemActionAsPreconfiguredInConfig = this.inMemoryConnectors
      .filter((connector) => connector.isPreconfigured)
      .some((connector) => this.actionTypeRegistry!.isSystemActionType(connector.actionTypeId));

    if (hasSystemActionAsPreconfiguredInConfig) {
      throw new Error('Setting system action types in preconfigured connectors are not allowed');
    }
  };

  private createRouteHandlerContext = (
    core: CoreSetup<ActionsPluginsStart>,
    actionsConfigUtils: ActionsConfigurationUtilities
  ): IContextProvider<ActionsRequestHandlerContext, 'actions'> => {
    const {
      actionTypeRegistry,
      authTypeRegistry,
      isESOCanEncrypt,
      getInMemoryConnectors,
      actionExecutor,
      instantiateAuthorization,
      security,
      usageCounter,
      logger,
      getAxiosInstanceWithAuthHelper,
      spaces,
      connectorLifecycleListeners,
      actionsConfig,
      catalogIconStore,
    } = this;
    const getSkippedPreconfiguredIds = () => this.skippedPreconfiguredConnectorIds;
    const isCatalogFeatureFlagEnabled = () => this.isCatalogFeatureFlagEnabled;
    const evictClientPool = async (connectorId: string): Promise<void> => {
      await this.clientLeasePool.evict(connectorId);
    };
    const waitForCatalog = () => this.catalogRequestWait;

    return async function actionsRouteHandlerContext(context, request) {
      const [coreStart, pluginsStart] = await core.getStartServices();
      // Requests that arrive before the first catalog load ends wait for it, up to a cap.
      await waitForCatalog();
      const { taskManager, encryptedSavedObjects, eventLog } = pluginsStart;
      const { savedObjects } = coreStart;

      const coreContext = await context.core;
      const inMemoryConnectors = getInMemoryConnectors();

      return {
        getActionsClient: () => {
          if (isESOCanEncrypt !== true) {
            throw new Error(
              `Unable to create actions client because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command.`
            );
          }
          const unsecuredSavedObjectsClient = savedObjects.getScopedClient(request, {
            excludedExtensions: [SECURITY_EXTENSION_ID],
            includedHiddenTypes,
          });
          const encryptedSavedObjectsClient = encryptedSavedObjects.getClient({
            includedHiddenTypes,
          });

          return new ActionsClient({
            publicBaseUrl: coreStart.http.basePath.publicBaseUrl,
            connectorSigningKeysEnabled: actionsConfig.connectorSigningKeys.enabled,
            logger,
            unsecuredSavedObjectsClient,
            actionTypeRegistry: actionTypeRegistry!,
            catalogIconStore,
            authTypeRegistry: authTypeRegistry!,
            kibanaIndices: savedObjects.getAllIndices(),
            scopedClusterClient: coreContext.elasticsearch.client,
            inMemoryConnectors,
            request,
            authorization: instantiateAuthorization(request),
            actionExecutor: actionExecutor!,
            bulkExecutionEnqueuer: createBulkExecutionEnqueuerFunction({
              taskManager,
              actionTypeRegistry: actionTypeRegistry!,
              isESOCanEncrypt: isESOCanEncrypt!,
              inMemoryConnectors,
              configurationUtilities: actionsConfigUtils,
              logger,
            }),
            auditLogger: security?.audit.asScoped(request),
            usageCounter,
            connectorTokenClient: new ConnectorTokenClient({
              unsecuredSavedObjectsClient,
              encryptedSavedObjectsClient,
              logger,
              configurationUtilities: actionsConfigUtils,
            }),
            async getEventLogClient() {
              return eventLog.getClient(request);
            },
            getAxiosInstanceWithAuth: getAxiosInstanceWithAuthHelper(actionsConfigUtils),
            spaces: spaces?.spacesService,
            isESOCanEncrypt: isESOCanEncrypt!,
            encryptedSavedObjectsClient,
            connectorLifecycleListeners,
            getCurrentUserProfileId: (requestWithAuth: KibanaRequest) =>
              getCurrentUserProfileIdFromRequest(requestWithAuth, pluginsStart.security, logger),
            evictClientPool,
            securityService: coreStart.security,
          });
        },
        listTypes: (featureId?: string) => {
          return actionTypeRegistry!.list({ featureId });
        },
        getSkippedPreconfiguredConnectorIds: getSkippedPreconfiguredIds,
        isCatalogFeatureFlagEnabled,
      };
    };
  };

  private startConnectorCatalog(
    core: CoreStart,
    packageRegistry: PackageRegistryPluginStart | undefined
  ): ConnectorCatalogHandle {
    const { setupContract, actionTypeRegistry, logger } = this;
    const { enabled: isEnabled, epr } = this.actionsConfig.catalog;
    // The source vouches for the manifest; every definition and icon is checked against its hash.
    const verifier = createContentHashVerifier();
    const storage = createConnectorCatalogStorage({
      esClient: core.elasticsearch.client.asInternalUser,
      logger,
    });
    const handle = startConnectorCatalog({
      isEnabled,
      storage,
      sync:
        isEnabled && packageRegistry
          ? async (signal) => {
              // A stored manifest is the last known working state: start sends no request, and
              // later updates come from the refresh task.
              const stored = await storage.getManifest({ signal });
              if (stored?.raw !== undefined) {
                logger.debug(
                  'A connector catalog manifest is stored. Skipping the catalog sync at start.'
                );
                return;
              }
              const name = `package ${epr.packageName} from ${packageRegistry.location}`;
              const source = createEprCatalogSource({
                // The registry is read with the package registry plugin's own settings.
                client: packageRegistry.createClient(),
                packageName: epr.packageName,
                includePrerelease: epr.includePrerelease,
                maxUnpackedBytes: epr.maxPackageSize.getValueInBytes(),
                logger,
              });
              const { definitionsCreated, assetsCreated, manifestReplaced, manifestUpdateSkipped } =
                await syncConnectorCatalog({
                  source,
                  storage,
                  verifier,
                  checkManifestUpdate: checkEprManifestUpdate,
                  maxManifestEntries: CATALOG_MAX_MANIFEST_ENTRIES,
                  logger,
                  signal,
                });
              if (signal.aborted || manifestUpdateSkipped) {
                return;
              }
              if (manifestReplaced || definitionsCreated > 0 || assetsCreated > 0) {
                logger.info(
                  `Synced the connector catalog from ${name}: created ${definitionsCreated} definition(s) and ${assetsCreated} asset(s).`
                );
              } else {
                logger.debug(`The connector catalog from ${name} is up to date.`);
              }
            }
          : undefined,
      actionTypeRegistry: actionTypeRegistry!,
      iconStore: this.catalogIconStore,
      buildType: (definition) => {
        if (!setupContract) {
          throw new Error('The actions plugin setup contract is not available.');
        }
        return buildTypeFromStoredSpec(definition, setupContract);
      },
      logger,
    });
    this.connectorCatalog = handle;
    this.catalogReady = handle.ready;
    this.catalogRequestWait = this.createCatalogRequestWait(isEnabled, handle.ready);
    return handle;
  }

  private createCatalogRequestWait(isEnabled: boolean, ready: Promise<void>): Promise<void> {
    if (!isEnabled) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.catalogRequestWaitTimer = setTimeout(resolve, CATALOG_REQUEST_WAIT_MS);
      void ready.then(() => {
        this.clearCatalogRequestWaitTimer();
        resolve();
      });
    });
  }

  private clearCatalogRequestWaitTimer(): void {
    clearTimeout(this.catalogRequestWaitTimer);
    this.catalogRequestWaitTimer = undefined;
  }

  /** Checks the serverless connector type allowlist; catalog types are checked again after the catalog load. */
  private validateEnabledConnectorTypes = (
    plugins: ActionsPluginsStart,
    catalogReady: Promise<void>
  ): void => {
    const { enabledActionTypes } = this.actionsConfig;
    if (
      !plugins.serverless ||
      enabledActionTypes.length === 0 ||
      enabledActionTypes[0] === AllowedHosts.Any
    ) {
      return;
    }

    if (!this.actionsConfig.catalog.enabled) {
      enabledActionTypes.forEach((connectorType) => {
        // Throws error if action type doesn't exist
        this.actionTypeRegistry?.get(connectorType);
      });
      return;
    }

    const pendingTypes = enabledActionTypes.filter(
      (connectorType) => !this.actionTypeRegistry?.has(connectorType)
    );
    if (pendingTypes.length === 0) {
      return;
    }

    void this.warnAboutUnregisteredConnectorTypes(pendingTypes, catalogReady);
  };

  private warnAboutUnregisteredConnectorTypes = async (
    pendingTypes: string[],
    catalogReady: Promise<void>
  ): Promise<void> => {
    // Catalog types register after start(), so check again once the load has ended.
    await catalogReady;
    if (this.isStopping) {
      return;
    }
    const unavailableTypes = pendingTypes.filter(
      (connectorType) => !this.actionTypeRegistry?.has(connectorType)
    );
    if (unavailableTypes.length > 0) {
      this.logger.warn(
        `Connector types [${unavailableTypes.join(
          ', '
        )}] in xpack.actions.enabledActionTypes are not registered.`
      );
    }
  };

  private getAxiosInstanceWithAuthHelper = (
    actionsConfigUtils: ActionsConfigurationUtilities,
    cloud?: CloudSetup
  ) => {
    const getAxiosInstanceFn = getAxiosInstanceWithAuth({
      authTypeRegistry: this.authTypeRegistry!,
      cloud,
      configurationUtilities: actionsConfigUtils,
      logger: this.logger,
    });

    return async (getAxiosParams: GetAxiosInstanceWithAuthFnOpts) => {
      return await getAxiosInstanceFn(getAxiosParams);
    };
  };

  private getCredentialHelper = (actionsConfigUtils: ActionsConfigurationUtilities) => {
    return getCredentialWithAuth({
      authTypeRegistry: this.authTypeRegistry!,
      configurationUtilities: actionsConfigUtils,
      logger: this.logger,
    });
  };

  private registerDynamicConnector = (connector: InMemoryConnector): boolean => {
    if (!this.inMemoryConnectors.find((c) => c.id === connector.id)) {
      const { isInboundEventsEnabled: requestedEventsEnabled, ...withoutEventsFlag } = connector;
      this.inMemoryConnectors.push({
        ...withoutEventsFlag,
        isDynamic: true,
        isPreconfigured: true,
        ...(this.actionsConfig.inboundEvents.enabled && requestedEventsEnabled === true
          ? { isInboundEventsEnabled: true }
          : {}),
      });
      this.logger.info(`Registered dynamic connector with id ${connector.id}`);
      return true;
    }
    return false;
  };

  private unregisterDynamicConnector = (connectorId: string): boolean => {
    const index = this.inMemoryConnectors.findIndex(
      (c) => c.id === connectorId && c.isDynamic === true
    );
    if (index === -1) {
      return false;
    }
    this.inMemoryConnectors.splice(index, 1);
    // Fire-and-forget: LeasePool.evict deletes cache keys synchronously before its first await,
    // so a same-id re-register cannot hit a stale entry. Remote terminate may still be in flight.
    void this.clientLeasePool.evict(connectorId);
    this.logger.info(`Unregistered dynamic connector with id ${connectorId}`);
    return true;
  };

  public stop() {
    setConnectorEventPublisher(undefined);
    this.connectorCatalogFeatureFlagSubscription?.unsubscribe();
    this.connectorCatalogFeatureFlagSubscription = undefined;
    this.isCatalogFeatureFlagEnabled = false;
    this.isStopping = true;
    this.connectorCatalog?.stop();
    this.clearCatalogRequestWaitTimer();
    if (this.licenseState) {
      this.licenseState.clean();
    }
    this.clientLeasePool.stop();
  }
}

export function renderActionParameterTemplates<Params extends ActionTypeParams = ActionTypeParams>(
  logger: Logger,
  actionTypeRegistry: ActionTypeRegistry | undefined,
  actionTypeId: string,
  actionId: string,
  params: Params,
  variables: Record<string, unknown>
): Params {
  const actionType = actionTypeRegistry?.get(actionTypeId);
  if (actionType?.renderParameterTemplates) {
    return actionType.renderParameterTemplates(logger, params, variables, actionId) as Params;
  } else {
    return renderMustacheObject(logger, params, variables);
  }
}
