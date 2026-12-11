/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { BoundInferenceClient } from '@kbn/inference-common';
import {
  aiAnonymizationSettings,
  parseLegacyAnonymizationRules,
  parseLegacyOnFailureMode,
} from '@kbn/ai-anonymization-common';
import type { AnonymizationFailureMode, AnonymizationRule } from '@kbn/ai-anonymization-common';
import type { KibanaRequest } from '@kbn/core-http-server';
import {
  GEN_AI_SETTINGS_DAILY_TOKEN_BUDGETS,
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY,
  GEN_AI_SETTINGS_INFERENCE_STREAMING,
  GEN_AI_SETTINGS_TOKEN_USAGE_TRACKING,
} from '@kbn/management-settings-ids';
import { RegexWorkerService, getAnonymizationUiSettings } from '@kbn/ai-anonymization-server';
import {
  createClient as createInferenceClient,
  createClientWithoutRequest,
  createChatModel,
} from './inference_client';
import { registerRoutes } from './routes';
import type { InferenceConfig } from './config';
import type {
  FeatureEndpointResolver,
  InferenceBoundClientCreateOptions,
  InferenceClientCreateOptions,
  InferenceServerClient,
  InferenceServerSetup,
  InferenceServerStart,
  InferenceSetupDependencies,
  InferenceStartDependencies,
} from './types';
import { getConnectorList, type GetConnectorListFilter } from './util/get_connector_list';
import { loadDefaultConnector } from './util/load_default_connector';
import {
  getConnectorById,
  getConnectorByIdWithoutClientRequest,
  getConnectorsByIds,
} from './util/get_connector_by_id';
import { getInferenceEndpointById } from './util/get_inference_endpoint_by_id';
import { InferenceEndpointIdCache } from './util/inference_endpoint_id_cache';
import { shouldStreamInferenceEndpoint } from './util/should_stream_inference_endpoint';
import { resolveFeatureEndpointOrThrow } from './util/resolve_feature_endpoint';
import { TokenUsageLogger } from './token_usage';
import {
  TokenBudgetService,
  createTokenBudgetCheck,
  getApplicableTokenBudgetStatuses,
  type TokenBudgetsSettingValue,
} from './token_budget';
import { installTokenUsageDashboard } from './dashboard';

/**
 * Resolves the `onFailure` mode from the legacy `ai:anonymizationSettings` read. A failed read
 * resolves to `block`: the rules promise built from the same read already fails the request, and
 * this promise must not reject on its own when nothing awaits it.
 */
export const resolveOnFailureMode = async ({
  anonymizationEnabled,
  legacySettingsPromise,
}: {
  anonymizationEnabled: boolean;
  legacySettingsPromise?: Promise<unknown>;
}): Promise<AnonymizationFailureMode> => {
  // The profile-based path doesn't define a failure-mode concept; keep the safe default.
  if (anonymizationEnabled || !legacySettingsPromise) {
    return 'block';
  }
  try {
    return parseLegacyOnFailureMode(await legacySettingsPromise);
  } catch {
    return 'block';
  }
};

export const resolveReplacementsEncryptionKey = async ({
  namespace,
  anonymizationEnabled,
  policyService,
}: {
  namespace: string;
  anonymizationEnabled: boolean;
  policyService?: {
    getReplacementsEncryptionKey: (targetNamespace: string) => Promise<string>;
  };
}): Promise<string | undefined> => {
  if (!anonymizationEnabled || !policyService) {
    return undefined;
  }

  return policyService.getReplacementsEncryptionKey(namespace);
};

/**
 * Builds the per-request streaming resolver. The space setting is read with the request-scoped
 * saved objects client so it reflects the request's space, while the service capability lookup
 * (`GET _inference/_services`) uses the internal ES client because the user calling chat
 * completion is not expected to hold inference management privileges.
 */
export const createInferenceStreamingResolver = ({
  core,
  logger,
  request,
}: {
  core: Pick<CoreStart, 'elasticsearch' | 'savedObjects' | 'uiSettings'>;
  logger: Logger;
  request: KibanaRequest;
}) => {
  return (service?: string): Promise<boolean> =>
    shouldStreamInferenceEndpoint({
      service,
      esClient: core.elasticsearch.client.asInternalUser,
      isStreamingEnabled: async () => {
        const scopedSavedObjectsClient = core.savedObjects.getScopedClient(request);
        const uiSettingsClient = core.uiSettings.asScopedToClient(scopedSavedObjectsClient);
        return await uiSettingsClient.get<boolean>(GEN_AI_SETTINGS_INFERENCE_STREAMING);
      },
      logger,
    });
};

export class InferencePlugin implements Plugin<
  InferenceServerSetup,
  InferenceServerStart,
  InferenceSetupDependencies,
  InferenceStartDependencies
> {
  private logger: Logger;
  private config: InferenceConfig;
  private regexWorker?: RegexWorkerService;
  private endpointIdCache: InferenceEndpointIdCache;
  private tokenUsageLogger: TokenUsageLogger;
  private tokenBudgetService: TokenBudgetService;
  private featureEndpointResolver?: FeatureEndpointResolver;

  constructor(context: PluginInitializerContext<InferenceConfig>) {
    this.logger = context.logger.get();
    this.config = context.config.get<InferenceConfig>();
    this.endpointIdCache = new InferenceEndpointIdCache();
    this.tokenBudgetService = new TokenBudgetService();
    this.tokenUsageLogger = new TokenUsageLogger(this.logger, {
      onDocumentWritten: (document) => this.tokenBudgetService.recordUsage(document),
    });
  }
  setup(
    coreSetup: CoreSetup<InferenceStartDependencies, InferenceServerStart>,
    pluginsSetup: InferenceSetupDependencies
  ): InferenceServerSetup {
    coreSetup.uiSettings.register(getAnonymizationUiSettings());
    // The settings page's pattern tester runs caller-supplied regexes, which is only safe on worker
    // threads, so it follows whether this plugin runs anonymization on them.
    pluginsSetup.aiAnonymizationSettings?.configurePatternTester({
      enabled: this.config.workers.anonymization.enabled,
    });
    const router = coreSetup.http.createRouter();

    registerRoutes({
      router,
      coreSetup,
      logger: this.logger,
    });

    return {
      registerFeatureEndpointResolver: (resolver) => {
        if (this.featureEndpointResolver) {
          throw new Error('A feature endpoint resolver is already registered');
        }
        this.featureEndpointResolver = resolver;
      },
    };
  }

  start(core: CoreStart, pluginsStart: InferenceStartDependencies): InferenceServerStart {
    // Two anonymization implementations coexist here:
    //  - Legacy (live): rules from the `ai:anonymizationSettings` uiSetting, no persisted replacements.
    //  - Policy-service (dormant): profiles, per-space salt and persistent replacements from the
    //    `anonymization` plugin, awaiting removal. The pipeline no longer applies that plugin's
    //    field policies, so re-activating it would NOT mask fields it is configured to mask.
    // `anonymization.isEnabled()` is backed by the hard-coded `ANONYMIZATION_FEATURE_ACTIVE = false`,
    // so this is always false and every `anonymizationEnabled` branch below is dead code. Treat the
    // uiSetting path as the only real one.
    const anonymizationEnabled = pluginsStart.anonymization?.isEnabled() ?? false;
    this.endpointIdCache.setEsClient(core.elasticsearch.client.asInternalUser);
    this.tokenUsageLogger.setEsClient(core.elasticsearch.client.asInternalUser);
    this.tokenBudgetService.setEsClient(core.elasticsearch.client.asInternalUser);

    const installDashboardIfTokenUsageTrackingEnabled = async () => {
      const internalRepository = core.savedObjects.createInternalRepository();
      const internalClient = new SavedObjectsClient(internalRepository);
      const uiSettingsClient = core.uiSettings.asScopedToClient(internalClient);
      const isEnabled = await uiSettingsClient.get<boolean>(GEN_AI_SETTINGS_TOKEN_USAGE_TRACKING);
      if (!isEnabled) {
        return;
      }
      const savedObjectsImporter = core.savedObjects.createImporter(internalClient);
      await installTokenUsageDashboard(savedObjectsImporter, this.logger);
    };

    // Apply mapping changes to an existing data stream at startup, so that during a rolling upgrade
    // the mappings are in place before any node writes documents with new fields.
    this.tokenUsageLogger.updateExistingDataStream().catch((e) => {
      this.logger.error(`Failed to update token usage data stream: ${e.message}`);
    });

    installDashboardIfTokenUsageTrackingEnabled().catch((e) => {
      this.logger.error(`Failed to install token usage dashboard: ${e.message}`);
    });

    if (anonymizationEnabled) {
      this.logger.info(
        'Persistent anonymization replacements key material is auto-managed per space via the anonymization plugin'
      );
    }

    this.regexWorker = new RegexWorkerService(
      this.config.workers.anonymization,
      this.logger.get('regex_worker')
    );

    const readLegacyAnonymizationSettings = (request: KibanaRequest): Promise<unknown> => {
      const scopedSavedObjectsClient = core.savedObjects.getScopedClient(request);
      const uiSettingsClient = core.uiSettings.asScopedToClient(scopedSavedObjectsClient);
      return uiSettingsClient.get<unknown>(aiAnonymizationSettings);
    };

    const createAnonymizationRulesPromise = async (
      request: KibanaRequest,
      legacySettingsPromise?: Promise<unknown>
    ) => {
      const namespace =
        core.savedObjects.getScopedClient(request).getCurrentNamespace() ?? 'default';
      const policyService = pluginsStart.anonymization?.getPolicyService();

      const getLegacyRules = async (): Promise<AnonymizationRule[]> =>
        parseLegacyAnonymizationRules(
          await (legacySettingsPromise ?? readLegacyAnonymizationSettings(request))
        );

      if (!anonymizationEnabled || !policyService) {
        return getLegacyRules();
      }

      await policyService.ensureGlobalProfile(namespace);
      const globalProfile = await policyService.getGlobalProfile(namespace);
      if (!globalProfile) {
        return [];
      }

      const regexRules: AnonymizationRule[] = globalProfile.rules.regexRules.map((rule) => ({
        type: 'RegExp',
        enabled: rule.enabled,
        pattern: rule.pattern,
        entityClass: rule.entityClass,
      }));
      const nerRules: AnonymizationRule[] = globalProfile.rules.nerRules.map((rule) => ({
        type: 'NER',
        enabled: rule.enabled,
        modelId: rule.modelId,
        allowedEntityClasses: rule.allowedEntityClasses,
      }));

      return [...regexRules, ...nerRules];
    };

    const getAnonymizationOptions = (request: KibanaRequest) => {
      const namespace =
        core.savedObjects.getScopedClient(request).getCurrentNamespace() ?? 'default';
      const policyService = pluginsStart.anonymization?.getPolicyService();
      const replacementsEncryptionKeyPromise = resolveReplacementsEncryptionKey({
        namespace,
        anonymizationEnabled,
        policyService,
      });
      // One read of the setting feeds both the rules and the failure mode.
      const legacySettingsPromise = anonymizationEnabled
        ? undefined
        : readLegacyAnonymizationSettings(request);
      const anonymizationRulesPromise = createAnonymizationRulesPromise(
        request,
        legacySettingsPromise
      );
      void anonymizationRulesPromise.catch(() => {});
      return {
        namespace,
        anonymizationRulesPromise,
        regexWorker: (() => {
          if (!this.regexWorker) {
            this.logger.error(
              'RegexWorkerService is not initialized — Anonymization plugin.start() may not have completed'
            );
          }
          return this.regexWorker!;
        })(),
        esClient: core.elasticsearch.client.asScoped(request).asCurrentUser,
        anonymization: {
          saltPromise: anonymizationEnabled ? policyService?.getSalt(namespace) : undefined,
          onFailurePromise: resolveOnFailureMode({ anonymizationEnabled, legacySettingsPromise }),
          replacements: {
            esClient: core.elasticsearch.client.asInternalUser,
            encryptionKeyPromise: replacementsEncryptionKeyPromise,
            usePersistentReplacements: anonymizationEnabled,
            requireEncryptionKey: anonymizationEnabled,
          },
        },
      };
    };

    const createDefaultConnectorOnlyCheck = (request: KibanaRequest) => {
      return async () => {
        const scopedSavedObjectsClient = core.savedObjects.getScopedClient(request);
        const uiSettingsClient = core.uiSettings.asScopedToClient(scopedSavedObjectsClient);
        return await uiSettingsClient.get<boolean>(
          GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY,
          { request }
        );
      };
    };

    const createDefaultConnectorIdGetter = (request: KibanaRequest) => {
      return async () => {
        const scopedSavedObjectsClient = core.savedObjects.getScopedClient(request);
        const uiSettingsClient = core.uiSettings.asScopedToClient(scopedSavedObjectsClient);
        const defaultConnector = await loadDefaultConnector({
          actions: pluginsStart.actions,
          request,
          esClient: core.elasticsearch.client.asInternalUser,
          uiSettingsClient,
          logger: this.logger,
        });
        return defaultConnector?.connectorId;
      };
    };

    // uses the internal ES client, like the default connector lookup, so that aliases resolve
    // the same way regardless of whether the user can list inference endpoints
    const createConnectorIdResolver = (request: KibanaRequest) => {
      return async (connectorId: string) => {
        const connector = await getConnectorById({
          connectorId,
          actions: pluginsStart.actions,
          request,
          esClient: core.elasticsearch.client.asInternalUser,
          logger: this.logger,
        });
        return connector.connectorId;
      };
    };

    const createTokenUsageTrackingEnabledCheck = (request: KibanaRequest) => {
      return async () => {
        try {
          const scopedSavedObjectsClient = core.savedObjects.getScopedClient(request);
          const uiSettingsClient = core.uiSettings.asScopedToClient(scopedSavedObjectsClient);
          return await uiSettingsClient.get<boolean>(GEN_AI_SETTINGS_TOKEN_USAGE_TRACKING);
        } catch (e) {
          return false;
        }
      };
    };

    const getTokenBudgetDependencies = (request: KibanaRequest) => {
      const scopedSavedObjectsClient = core.savedObjects.getScopedClient(request);
      const uiSettingsClient = core.uiSettings.asScopedToClient(scopedSavedObjectsClient);
      return {
        service: this.tokenBudgetService,
        spaceId: scopedSavedObjectsClient.getCurrentNamespace() ?? 'default',
        getBudgets: () =>
          uiSettingsClient.get<TokenBudgetsSettingValue>(GEN_AI_SETTINGS_DAILY_TOKEN_BUDGETS),
        isTrackingEnabled: createTokenUsageTrackingEnabledCheck(request),
        logger: this.logger.get('token_budget'),
      };
    };

    const createStreamingResolver = (request: KibanaRequest) =>
      createInferenceStreamingResolver({ core, logger: this.logger, request });

    const createFeatureEndpointResolver = (request: KibanaRequest) => {
      const resolver = this.featureEndpointResolver;
      return resolver ? (featureId: string) => resolver(featureId, request) : undefined;
    };

    return {
      getClient: <T extends InferenceClientCreateOptions>(options: T) => {
        return createInferenceClient({
          ...options,
          ...getAnonymizationOptions(options.request),
          actions: pluginsStart.actions,
          logger: this.logger.get('client'),
          esClient: core.elasticsearch.client.asScoped(options.request).asCurrentUser,
          endpointIdCache: this.endpointIdCache,
          tokenUsageLogger: this.tokenUsageLogger,
          isTokenUsageTrackingEnabled: createTokenUsageTrackingEnabledCheck(options.request),
          checkTokenBudget: createTokenBudgetCheck(getTokenBudgetDependencies(options.request)),
          isDefaultConnectorOnly: createDefaultConnectorOnlyCheck(options.request),
          getDefaultConnectorId: createDefaultConnectorIdGetter(options.request),
          resolveConnectorId: createConnectorIdResolver(options.request),
          shouldStreamInferenceEndpoint: createStreamingResolver(options.request),
          resolveFeatureEndpoint: createFeatureEndpointResolver(options.request),
        }) as T extends InferenceBoundClientCreateOptions
          ? BoundInferenceClient
          : InferenceServerClient;
      },

      getChatModel: async (options) => {
        return createChatModel({
          ...options,
          ...getAnonymizationOptions(options.request),
          actions: pluginsStart.actions,
          regexWorker: this.regexWorker!,
          esClient: core.elasticsearch.client.asScoped(options.request).asCurrentUser,
          endpointIdCache: this.endpointIdCache,
          logger: this.logger,
          tokenUsageLogger: this.tokenUsageLogger,
          isTokenUsageTrackingEnabled: createTokenUsageTrackingEnabledCheck(options.request),
          checkTokenBudget: createTokenBudgetCheck(getTokenBudgetDependencies(options.request)),
          isDefaultConnectorOnly: createDefaultConnectorOnlyCheck(options.request),
          getDefaultConnectorId: createDefaultConnectorIdGetter(options.request),
          resolveConnectorId: createConnectorIdResolver(options.request),
          shouldStreamInferenceEndpoint: createStreamingResolver(options.request),
          resolveFeatureEndpoint: createFeatureEndpointResolver(options.request),
        });
      },

      resolveFeatureConnector: async (featureId: string, request: KibanaRequest) => {
        // Only the connector is exposed: the endpoint's `reasoning` applies on each
        // `chatComplete({ featureId })` call, and `temperature` stays a caller option.
        const { connectorId } = await resolveFeatureEndpointOrThrow({
          featureId,
          resolveFeatureEndpoint: createFeatureEndpointResolver(request),
        });
        return getConnectorById({
          connectorId,
          actions: pluginsStart.actions,
          request,
          esClient: core.elasticsearch.client.asScoped(request).asCurrentUser,
          logger: this.logger,
        });
      },

      getConnectorList: async (request: KibanaRequest, filter?: GetConnectorListFilter) => {
        const esClient = core.elasticsearch.client.asInternalUser;
        return getConnectorList({
          actions: pluginsStart.actions,
          request,
          esClient,
          logger: this.logger,
          taskType: filter?.taskType,
        });
      },
      getDefaultConnector: async (request: KibanaRequest) => {
        const esClient = core.elasticsearch.client.asInternalUser;
        const scopedSavedObjectsClient = core.savedObjects.getScopedClient(request);
        const uiSettingsClient = core.uiSettings.asScopedToClient(scopedSavedObjectsClient);
        return loadDefaultConnector({
          actions: pluginsStart.actions,
          request,
          esClient,
          uiSettingsClient,
          logger: this.logger,
        });
      },
      getConnectorById: async (
        id: string,
        request: KibanaRequest,
        filter?: GetConnectorListFilter
      ) => {
        const esClient = core.elasticsearch.client.asInternalUser;
        return getConnectorById({
          connectorId: id,
          actions: pluginsStart.actions,
          request,
          esClient,
          logger: this.logger,
          taskType: filter?.taskType,
        });
      },
      getConnectorsByIds: async (ids: string[], request: KibanaRequest) => {
        return getConnectorsByIds({
          connectorIds: ids,
          actions: pluginsStart.actions,
          request,
          esClient: core.elasticsearch.client.asInternalUser,
          logger: this.logger,
        });
      },
      getClientWithoutRequest: (actionsClient, esClient) => {
        return createClientWithoutRequest({
          actionsClient,
          logger: this.logger,
          regexWorker: this.regexWorker!,
          esClient,
          endpointIdCache: this.endpointIdCache,
        });
      },
      getConnectorByIdWithoutClientRequest: async (id, actionsClient, esClient) => {
        return getConnectorByIdWithoutClientRequest({
          connectorId: id,
          actionsClient,
          esClient,
          logger: this.logger,
        });
      },
      getInferenceEndpointById: async (inferenceId: string) => {
        const esClient = core.elasticsearch.client.asInternalUser;
        return getInferenceEndpointById({ inferenceId, esClient });
      },
      getTokenBudgetStatus: async (request, scope) => {
        return getApplicableTokenBudgetStatuses({
          ...getTokenBudgetDependencies(request),
          scope,
        });
      },
      installTokenUsageDashboard: async () => {
        const internalRepository = core.savedObjects.createInternalRepository();
        const internalClient = new SavedObjectsClient(internalRepository);
        const savedObjectsImporter = core.savedObjects.createImporter(internalClient);
        await installTokenUsageDashboard(savedObjectsImporter, this.logger);
      },
    };
  }

  async stop() {
    await this.regexWorker?.stop();
  }
}
