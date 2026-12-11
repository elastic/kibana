/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { BoundOptions, InferenceCallbacks } from '@kbn/inference-common';
import type { AnonymizationRule } from '@kbn/ai-anonymization-common';
import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  InferenceAnonymizationOptions,
  RegexWorkerService,
} from '@kbn/ai-anonymization-server';
import type {
  ActionsClientProvider,
  InferenceServerClient,
  ScopedFeatureEndpointResolver,
} from '../types';
import { createChatCompleteApi } from '../chat_complete';
import { createOutputApi } from '../../common/output/create_output_api';
import { bindClient } from '../../common/inference_client/bind_client';
import { getConnectorById } from '../util/get_connector_by_id';
import { getConnectorList } from '../util/get_connector_list';
import { createPromptApi } from '../prompt';
import { createDecideApi } from '../decide';
import { createChatCompleteCallbackApi } from '../chat_complete/callback_api';
import { createCallbackManager } from './callback_manager';
import type { InferenceEndpointIdCache } from '../util/inference_endpoint_id_cache';
import type { TokenUsageLogger } from '../token_usage';
import type { TokenBudgetCheck } from '../token_budget';

export function createInferenceClient({
  request,
  namespace,
  actions,
  logger,
  anonymizationRulesPromise,
  regexWorker,
  esClient,
  replacementsEsClient,
  endpointIdCache,
  callbacks,
  anonymization,
  tokenUsageLogger,
  isTokenUsageTrackingEnabled,
  checkTokenBudget,
  isDefaultConnectorOnly,
  getDefaultConnectorId,
  resolveConnectorId,
  shouldStreamInferenceEndpoint,
  resolveFeatureEndpoint,
}: {
  request: KibanaRequest;
  namespace: string;
  logger: Logger;
  actions: ActionsClientProvider;
  anonymizationRulesPromise: Promise<AnonymizationRule[]>;
  regexWorker: RegexWorkerService;
  esClient: ElasticsearchClient;
  replacementsEsClient?: ElasticsearchClient;
  endpointIdCache: InferenceEndpointIdCache;
  callbacks?: InferenceCallbacks;
  anonymization?: InferenceAnonymizationOptions;
  tokenUsageLogger?: TokenUsageLogger;
  isTokenUsageTrackingEnabled?: () => Promise<boolean>;
  checkTokenBudget?: TokenBudgetCheck;
  isDefaultConnectorOnly?: () => Promise<boolean>;
  getDefaultConnectorId?: () => Promise<string | undefined>;
  resolveConnectorId?: (connectorId: string) => Promise<string>;
  shouldStreamInferenceEndpoint?: (service?: string) => Promise<boolean>;
  resolveFeatureEndpoint?: ScopedFeatureEndpointResolver;
}): InferenceServerClient {
  const callbackManager = createCallbackManager(callbacks);

  const callbackApi = createChatCompleteCallbackApi({
    request,
    namespace,
    actions,
    logger,
    anonymizationRulesPromise,
    regexWorker,
    esClient,
    endpointIdCache,
    callbackManager,
    anonymization: {
      ...anonymization,
      replacements: {
        ...anonymization?.replacements,
        ...(replacementsEsClient ? { esClient: replacementsEsClient } : {}),
      },
    },
    tokenUsageLogger,
    isTokenUsageTrackingEnabled,
    checkTokenBudget,
    isDefaultConnectorOnly,
    getDefaultConnectorId,
    resolveConnectorId,
    shouldStreamInferenceEndpoint,
    resolveFeatureEndpoint,
  });

  const chatComplete = createChatCompleteApi({
    callbackApi,
  });
  const output = createOutputApi(chatComplete);
  const prompt = createPromptApi({
    callbackApi,
  });
  const decide = createDecideApi({
    esClient,
    logger,
    anonymizationRulesPromise,
    regexWorker,
    anonymization,
  });

  const eventEmitter = callbackManager.asEventEmitter();

  const client: InferenceServerClient = {
    on: eventEmitter.on.bind(eventEmitter),
    chatComplete,
    output,
    prompt,
    decide,
    listConnectors: async () => {
      return await getConnectorList({ actions, request, esClient, logger });
    },
    getConnectorById: async (connectorId: string) => {
      return await getConnectorById({ connectorId, actions, request, esClient, logger });
    },
    bindTo: (options: BoundOptions) => {
      return bindClient(client, options);
    },
  };

  return client;
}
