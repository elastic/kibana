/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_APP_CATEGORIES } from '@kbn/core/server';
import {
  type CoreSetup,
  type CoreStart,
  type KibanaRequest,
  type Plugin,
  type PluginInitializerContext,
} from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { Logger } from '@kbn/logging';
import { PLUGIN_ID, PLUGIN_NAME, EVALS_API_PRIVILEGES, EVALS_UI_PRIVILEGES } from '../common';
import type { EvalsConfig } from './config';
import { createEvaluateContract } from './evaluation/create_evaluate_contract';
import { createEvaluationService } from './evaluation/evaluation_service';
import { createEvaluatorRegistry } from './evaluators/registry';
import type { EvaluatorRegistry } from './evaluators/types';
import {
  EVALS_REMOTE_KIBANA_CONFIG_SAVED_OBJECT_TYPE,
  evalsRemoteKibanaConfigSavedObjectType,
} from './saved_objects/remote_kibana_config';
import {
  EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE,
  evalsCiBuildkiteTokenSavedObjectType,
} from './saved_objects/ci_buildkite_token';
import { createBuildkiteClient } from './ci_runs/buildkite_client';
import { createSuitesRegistry } from './ci_runs/suites_registry';
import { toCiModels } from './ci_runs/models';
import {
  EXPLAIN_OUTPUT_SCHEMA,
  createExplanationCache,
  resolveExplainConnector,
} from './ci_runs/explain';
import { EVALS_ON_DEMAND_RUNS_FLAG } from '../common/ci_runs/ci_runs';
import type {
  EvalsRequestHandlerContext,
  EvalsPluginSetup,
  EvalsPluginStart,
  EvalsSetupDependencies,
  EvalsStartDependencies,
} from './types';
import { registerRoutes } from './routes/register_routes';
import { DatasetService } from './storage/datasets/dataset_service';
import { EvaluatorDefinitionService } from './storage/evaluators/evaluator_definition_service';
import { EvaluationScoreService } from './storage/scores/evaluation_score_service';
import { evaluationsDataStreamDefinition } from './storage/scores/scores_index_template';
import { OnlineScoreService } from './storage/scores/online_score_service';
import { onlineScoresDataStreamDefinition } from './storage/scores/online_scores_index_template';
import { TurnScoreService } from './storage/turn_scores/turn_score_service';
import { turnScoresDataStreamDefinition } from './storage/turn_scores/turn_scores_data_stream';
import { TranscriptService } from './storage/transcripts/transcript_service';
import { transcriptsDataStreamDefinition } from './storage/transcripts/transcripts_data_stream';
import { createTaskProviderRegistry } from './task_providers/registry';
import type { TaskProviderRegistry } from './task_providers/types';
import { registerEvalsWorkflowSteps } from './workflows';

export class EvalsPlugin implements Plugin<
  EvalsPluginSetup,
  EvalsPluginStart,
  EvalsSetupDependencies,
  EvalsStartDependencies
> {
  private readonly logger: Logger;
  private readonly config: EvalsConfig;
  private readonly isServerless: boolean;
  private readonly isDev: boolean;
  private evaluatorRegistry?: EvaluatorRegistry;
  private datasetService?: DatasetService;
  private evaluationScoreService?: EvaluationScoreService;
  private evaluatorDefinitionService?: EvaluatorDefinitionService;
  private onlineScoreService?: OnlineScoreService;
  private turnScoreService?: TurnScoreService;
  private transcriptService?: TranscriptService;
  private started = false;

  constructor(context: PluginInitializerContext<EvalsConfig>) {
    this.logger = context.logger.get();
    this.config = context.config.get();
    this.isServerless = context.env.packageInfo.buildFlavor === 'serverless';
    this.isDev = context.env.mode.dev;
  }

  setup(
    coreSetup: CoreSetup<EvalsStartDependencies, EvalsPluginStart>,
    dependencies: EvalsSetupDependencies
  ): EvalsPluginSetup {
    const { enabled, mode } = this.config;
    if (!enabled) {
      this.logger.info('Evals plugin is disabled');
      return {
        enabled: false,
        mode,
        registerTaskProvider: () => {},
        registerEvaluator: () => {},
      };
    }

    this.logger.info(`Setting up Evals plugin in ${mode} mode`);
    const taskProviderRegistry = createTaskProviderRegistry();
    // In runtime mode the user-defined store is never created, so only built-ins resolve.
    const evaluatorRegistry = createEvaluatorRegistry({
      getDefinitionClient: ({ spaceId }) => this.evaluatorDefinitionService?.getClient({ spaceId }),
    });
    this.evaluatorRegistry = evaluatorRegistry;

    if (mode === 'full') {
      this.setupFullProduct(coreSetup, dependencies, evaluatorRegistry, taskProviderRegistry);
    } else {
      this.logger.info(
        'Evals routes, feature, data streams, app and workflow steps are not loaded in runtime mode. Set xpack.evals.mode: full to load them.'
      );
    }

    return {
      enabled: true,
      mode,
      registerTaskProvider: (provider) => taskProviderRegistry.register(provider),
      registerEvaluator: (definition) => {
        if (this.started) {
          throw new Error(
            `Cannot register evaluator "${definition.name}": evaluators must be registered during setup`
          );
        }
        evaluatorRegistry.register(definition);
      },
    };
  }

  start(coreStart: CoreStart, plugins: EvalsStartDependencies): EvalsPluginStart {
    if (!this.config.enabled) {
      return {};
    }
    this.started = true;

    const evaluatorRegistry = this.evaluatorRegistry;
    if (!evaluatorRegistry) {
      throw new Error('Evaluator registry has not been initialized');
    }

    // Runtime mode serves in-process callers, so `evaluate` is available in both modes.
    const evaluate = createEvaluateContract({
      evaluationService: createEvaluationService({
        evaluatorRegistry,
        logger: this.logger,
        getInferenceStart: async () => plugins.inference,
      }),
      getSpaceId: (request) => request.spaceId,
      getTraceReader: (request) => coreStart.elasticsearch.client.asScoped(request).asCurrentUser,
    });

    if (this.config.mode !== 'full') {
      return { evaluate };
    }

    return { ...this.startFullProduct(coreStart, plugins, evaluatorRegistry), evaluate };
  }

  stop() {}

  /** Registers what only the evals product needs: storage, the feature, routes and steps. */
  private setupFullProduct(
    coreSetup: CoreSetup<EvalsStartDependencies, EvalsPluginStart>,
    {
      features,
      encryptedSavedObjects,
      workflowsExtensions,
      workflowsManagement,
    }: EvalsSetupDependencies,
    evaluatorRegistry: EvaluatorRegistry,
    taskProviderRegistry: TaskProviderRegistry
  ) {
    coreSetup.dataStreams.registerDataStream(evaluationsDataStreamDefinition);
    coreSetup.dataStreams.registerDataStream(onlineScoresDataStreamDefinition);
    coreSetup.dataStreams.registerDataStream(turnScoresDataStreamDefinition);
    coreSetup.dataStreams.registerDataStream(transcriptsDataStreamDefinition);

    coreSetup.savedObjects.registerType(evalsRemoteKibanaConfigSavedObjectType);
    encryptedSavedObjects.registerType({
      type: EVALS_REMOTE_KIBANA_CONFIG_SAVED_OBJECT_TYPE,
      attributesToEncrypt: new Set(['apiKey']),
      attributesToIncludeInAAD: new Set(['createdAt', 'url']),
    });

    coreSetup.savedObjects.registerType(evalsCiBuildkiteTokenSavedObjectType);
    encryptedSavedObjects.registerType({
      type: EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE,
      attributesToEncrypt: new Set(['token']),
      attributesToIncludeInAAD: new Set(['owner', 'createdAt']),
      // The id is derived from the owner so each user has a single token document.
      enforceRandomId: false,
    });

    coreSetup.http.registerRouteHandlerContext<EvalsRequestHandlerContext, 'evals'>(
      'evals',
      async () => {
        if (
          !this.datasetService ||
          !this.evaluationScoreService ||
          !this.onlineScoreService ||
          !this.turnScoreService ||
          !this.transcriptService ||
          !this.evaluatorDefinitionService
        ) {
          throw new Error('Evals storage services have not been initialized');
        }

        return {
          datasetService: this.datasetService,
          evaluationScoreService: this.evaluationScoreService,
          onlineScoreService: this.onlineScoreService,
          turnScoreService: this.turnScoreService,
          transcriptService: this.transcriptService,
          evaluatorDefinitionService: this.evaluatorDefinitionService,
          evaluatorRegistry,
        };
      }
    );

    features.registerKibanaFeature({
      id: PLUGIN_ID,
      name: PLUGIN_NAME,
      order: 9000,
      category: DEFAULT_APP_CATEGORIES.kibana,
      app: ['kibana', PLUGIN_ID],
      management: { ai: [PLUGIN_ID] },
      privileges: {
        all: {
          app: ['kibana', PLUGIN_ID],
          api: [EVALS_API_PRIVILEGES.read, EVALS_API_PRIVILEGES.manage],
          management: { ai: [PLUGIN_ID] },
          savedObject: {
            all: [],
            read: [],
          },
          ui: [EVALS_UI_PRIVILEGES.show, EVALS_UI_PRIVILEGES.manage],
        },
        read: {
          app: ['kibana', PLUGIN_ID],
          api: [EVALS_API_PRIVILEGES.read],
          management: { ai: [PLUGIN_ID] },
          savedObject: {
            all: [],
            read: [],
          },
          ui: [EVALS_UI_PRIVILEGES.show],
        },
      },
    });

    const router = coreSetup.http.createRouter<EvalsRequestHandlerContext>();
    const internalRemoteConfigsSoClientPromise = coreSetup.getStartServices().then(([coreStart]) =>
      coreStart.savedObjects.getUnsafeInternalClient({
        includedHiddenTypes: [EVALS_REMOTE_KIBANA_CONFIG_SAVED_OBJECT_TYPE],
      })
    );
    const internalCiTokensSoClientPromise = coreSetup.getStartServices().then(([coreStart]) =>
      coreStart.savedObjects.getUnsafeInternalClient({
        includedHiddenTypes: [EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE],
      })
    );

    const getInferenceStart = () =>
      coreSetup.getStartServices().then(([, pluginsStart]) => pluginsStart.inference);

    const getSpaceId = async (request: KibanaRequest): Promise<string> => request.spaceId;

    const getCurrentUsername = async (request: KibanaRequest): Promise<string | undefined> => {
      const [, pluginsStart] = await coreSetup.getStartServices();
      return pluginsStart.security?.authc.getCurrentUser(request)?.username;
    };

    // When security is disabled there is no per-space authz to enforce, so grant.
    const checkManageEvalsPrivileges = async (
      request: KibanaRequest,
      spaceIds: string[]
    ): Promise<boolean> => {
      const [, pluginsStart] = await coreSetup.getStartServices();
      const security = pluginsStart.security;
      if (!security) {
        return true;
      }
      const { hasAllRequested } = await security.authz
        .checkPrivilegesWithRequest(request)
        .atSpaces(spaceIds, {
          kibana: [security.authz.actions.api.get(EVALS_API_PRIVILEGES.manage)],
        });
      return hasAllRequested;
    };

    /**
     * Spaces the caller can see, for rejecting writes that name an unknown one
     * and redacting the rest out of reads. The spaces client already filters by
     * authorization.
     */
    const getAccessibleSpaceIds = async (request: KibanaRequest): Promise<string[]> => {
      const [, pluginsStart] = await coreSetup.getStartServices();
      const spaces = pluginsStart.spaces;
      if (!spaces) {
        return [DEFAULT_SPACE_ID];
      }
      const allSpaces = await spaces.spacesService.createSpacesClient(request).getAll();
      return allSpaces.map(({ id }) => id);
    };

    registerRoutes({
      router,
      logger: this.logger,
      canEncrypt: encryptedSavedObjects.canEncrypt,
      evaluatorRegistry,
      getInferenceStart,
      getEncryptedSavedObjectsStart: () =>
        coreSetup.getStartServices().then(([, pluginsStart]) => pluginsStart.encryptedSavedObjects),
      getInternalRemoteConfigsSoClient: () => internalRemoteConfigsSoClientPromise,
      getSpaceId,
      getCurrentUsername,
      checkManageEvalsPrivileges,
      getAccessibleSpaceIds,
      taskProviderRegistry,
      workflowsManagement,
      ciRuns: {
        isEnabled: async (context) => {
          const { featureFlags } = await context.core;
          return featureFlags.getBooleanValue(EVALS_ON_DEMAND_RUNS_FLAG, false);
        },
        suitesRegistry: createSuitesRegistry({ logger: this.logger, isDev: this.isDev }),
        listModels: async (request) =>
          toCiModels(await (await getInferenceStart()).getConnectorList(request)),
        getTokenSoClient: () => internalCiTokensSoClientPromise,
        getCurrentUser: async (request) => {
          const [, pluginsStart] = await coreSetup.getStartServices();
          const user = pluginsStart.security?.authc.getCurrentUser(request);
          return user ? { username: user.username, profileUid: user.profile_uid } : undefined;
        },
        createBuildkiteClient: (token) => createBuildkiteClient({ token }),
        resolveAiConnector: async (request, connectorId) => {
          const inference = await getInferenceStart();
          const toConnector = (
            connector: { connectorId: string; name: string } | undefined
          ): { id: string; name: string } | undefined =>
            connector ? { id: connector.connectorId, name: connector.name } : undefined;
          return resolveExplainConnector({
            requestedId: connectorId,
            getConnectorById: async (id) =>
              toConnector(await inference.getConnectorById(id, request)),
            getDefaultConnector: async () =>
              toConnector(await inference.getDefaultConnector(request)),
          });
        },
        generateExplanation: async ({ request, connectorId, system, input }) => {
          const inference = await getInferenceStart();
          const { output } = await inference.getClient({ request }).output({
            id: 'evals_on_demand_run_explanation',
            connectorId,
            system,
            input,
            schema: EXPLAIN_OUTPUT_SCHEMA,
          });
          return output;
        },
        explanationCache: createExplanationCache(),
      },
    });

    if (workflowsExtensions) {
      registerEvalsWorkflowSteps(workflowsExtensions, {
        logger: this.logger,
        taskProviderRegistry,
        getInferenceStart,
      });
    } else {
      this.logger.debug(
        'workflowsExtensions plugin is not available. Evals workflow steps were not registered'
      );
    }
  }

  private startFullProduct(
    coreStart: CoreStart,
    plugins: EvalsStartDependencies,
    evaluatorRegistry: EvaluatorRegistry
  ): EvalsPluginStart {
    this.datasetService = new DatasetService(
      this.logger,
      coreStart.elasticsearch.client.asInternalUser,
      this.isServerless
    );
    this.evaluationScoreService = new EvaluationScoreService(
      this.logger,
      coreStart.dataStreams,
      coreStart.elasticsearch.client.asInternalUser
    );
    this.evaluatorDefinitionService = new EvaluatorDefinitionService(
      this.logger,
      coreStart.elasticsearch.client.asInternalUser,
      this.isServerless,
      evaluatorRegistry.isBuiltIn
    );
    this.onlineScoreService = new OnlineScoreService(this.logger, coreStart.dataStreams);
    this.turnScoreService = new TurnScoreService(this.logger, coreStart.dataStreams);
    this.transcriptService = new TranscriptService(this.logger, coreStart.dataStreams);

    return {
      datasetService: this.datasetService,
      evaluationScoreService: this.evaluationScoreService,
      listEvaluators: async ({ spaceId }) => {
        const definitions = await evaluatorRegistry.asScoped({ spaceId }).list();

        return definitions.map((def) => ({
          name: def.name,
          version: def.version,
          kind: def.kind,
          origin: def.origin,
          description: def.description,
          needsJudgeConnector: def.kind === 'llm',
        }));
      },
      listModelConnectors: async (request) => {
        const connectors = await plugins.inference.getConnectorList(request);
        return connectors.map((connector) => ({
          id: connector.connectorId,
          name: connector.name,
          type: connector.type,
        }));
      },
      onlineScoreService: this.onlineScoreService,
    };
  }
}
