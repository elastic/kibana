/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { AGENT_BUILDER_DECISION_INFERENCE_FEATURE_ID } from '@kbn/agent-builder-common/constants';
import { isInferenceRequestError } from '@kbn/inference-common';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';
import type { BaseDecisionProviderOptions } from './base_decision_provider';
import { BaseDecisionProvider } from './base_decision_provider';
import type { DecisionProviderParams, DecisionProviderResult } from './types';
import { DecisionProviderUnavailableError } from './types';

/**
 * Answers through the inference client's `decide()`, as the requesting user, with the model picked
 * in the Decision models section of the model settings.
 */
export class DecisionModelProvider extends BaseDecisionProvider {
  readonly id = 'decision_model';

  private readonly inference: InferenceServerStart;
  private readonly searchInferenceEndpoints: SearchInferenceEndpointsPluginStart;

  constructor({
    inference,
    searchInferenceEndpoints,
    ...options
  }: BaseDecisionProviderOptions & {
    inference: InferenceServerStart;
    searchInferenceEndpoints: SearchInferenceEndpointsPluginStart;
  }) {
    super(options);
    this.inference = inference;
    this.searchInferenceEndpoints = searchInferenceEndpoints;
  }

  protected async ask({
    request,
    input,
    questions,
    signal,
  }: DecisionProviderParams): Promise<DecisionProviderResult> {
    const inferenceId = await this.resolveInferenceId(request);

    try {
      const { answers } = await this.inference
        .getClient({ request })
        .decide({ input, inferenceId, questions, abortSignal: signal });

      return { inferenceId, answers };
    } catch (error) {
      // `decide()` reports a missing endpoint as a 404.
      if (isInferenceRequestError(error) && error.meta.status === 404) {
        throw new DecisionProviderUnavailableError(error.message);
      }

      throw error;
    }
  }

  /** The first model picked in the Decision models section. */
  private async resolveInferenceId(request: KibanaRequest): Promise<string> {
    const { endpoints } = await this.searchInferenceEndpoints.endpoints.getForFeature(
      AGENT_BUILDER_DECISION_INFERENCE_FEATURE_ID,
      request,
      { onlyReturnConfigured: true }
    );
    const [first] = endpoints;

    if (!first) {
      throw new DecisionProviderUnavailableError('No decision model picked in the model settings');
    }

    return first.connectorId;
  }
}
