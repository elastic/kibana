/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core-http-server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import type {
  BoundInferenceClient,
  InferenceClient,
  InferenceCallbacks,
} from '@kbn/inference-common';
import type { AnonymizationRule } from '@kbn/ai-anonymization-common';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type {
  InferenceAnonymizationOptions,
  RegexWorkerService,
} from '@kbn/ai-anonymization-server';
import type {
  ActionsClientProvider,
  InferenceServerClient,
  ScopedFeatureEndpointResolver,
  ServerBoundOptions,
} from '../types';
import { createInferenceClient } from './inference_client';
import { bindClient } from '../../common/inference_client/bind_client';
import type { InferenceEndpointIdCache } from '../util/inference_endpoint_id_cache';
import type { TokenUsageLogger } from '../token_usage';
import type { TokenBudgetCheck } from '../token_budget';

export interface CreateClientOptions {
  request: KibanaRequest;
  namespace?: string;
  actions: ActionsClientProvider;
  logger: Logger;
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
}

interface BoundCreateClientOptions extends CreateClientOptions {
  bindTo: ServerBoundOptions;
}

export function createClient(options: CreateClientOptions): InferenceServerClient;
export function createClient(options: BoundCreateClientOptions): BoundInferenceClient;
export function createClient(
  options: CreateClientOptions | BoundCreateClientOptions
): BoundInferenceClient | InferenceServerClient {
  const {
    actions,
    request,
    namespace,
    logger,
    anonymizationRulesPromise,
    esClient,
    regexWorker,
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
  } = options;
  const client = createInferenceClient({
    request,
    namespace: namespace ?? 'default',
    actions,
    logger: logger.get('client'),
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
  });
  if ('bindTo' in options) {
    return bindClient(client, options.bindTo);
  } else {
    return client;
  }
}

interface CreateClientWithoutRequestOptions {
  actionsClient: PublicMethodsOf<ActionsClient>;
  logger: Logger;
  regexWorker: RegexWorkerService;
  esClient: ElasticsearchClient;
  endpointIdCache: InferenceEndpointIdCache;
}

/**
 * Creates an inference client using pre-scoped services instead of a KibanaRequest.
 * Useful for background tasks (e.g. alerting rule executors) that have scoped clients
 * but no HTTP request context.
 *
 * Internally wraps the actionsClient in an actions-like object so that the underlying
 * createInferenceClient can resolve connectors. Anonymization is not available, and
 * inference endpoints always stream since the per-space streaming setting cannot be read.
 */
export const createClientWithoutRequest = ({
  actionsClient,
  logger,
  regexWorker,
  esClient,
  endpointIdCache,
}: CreateClientWithoutRequestOptions): InferenceClient => {
  // Wrap the pre-scoped actionsClient so that any internal code calling
  // actions.getActionsClientWithRequest() receives this client directly.
  const actions: ActionsClientProvider = {
    getActionsClientWithRequest: () => Promise.resolve(actionsClient),
  };

  return createInferenceClient({
    request: kibanaRequestFactory({ headers: {}, path: '/' }),
    namespace: 'default',
    actions,
    logger: logger.get('client'),
    anonymizationRulesPromise: Promise.resolve([]),
    regexWorker,
    esClient,
    endpointIdCache,
  });
};
