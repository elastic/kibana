/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isInferenceRequestError } from '@kbn/inference-common';
import {
  NIGHTSHIFT_RECOMMENDED_MODELS,
  NightshiftModelNotFoundError,
  NightshiftNoModelAvailableError,
  type NightshiftModelStep,
} from '@kbn/significant-events-schema';

export interface ResolveNightshiftModelOptions {
  step: NightshiftModelStep;
  requestedId?: string;
  roundConnectorId?: string;
  validateConnector: (connectorId: string) => Promise<{ connectorId: string }>;
  /**
   * Returns the ordered, existing models configured for the step on the Feature settings page.
   * Resolves to `undefined` when the inference feature registry is unavailable, in which case the
   * code-owned model list of the step is used.
   */
  getConfiguredModels: () => Promise<string[] | undefined>;
  /**
   * Whether the GenAI "Default connector only" setting is on. Then the configured models hold just
   * the default model, and requested or round models are ignored.
   */
  isDefaultConnectorOnly: () => Promise<boolean>;
  onFallback?: (reason: Error) => void;
}

type ConnectorValidationResult = { connectorId: string } | { notFound: true };

const validateCandidate = async (
  connectorId: string,
  validateConnector: ResolveNightshiftModelOptions['validateConnector']
): Promise<ConnectorValidationResult> => {
  try {
    return await validateConnector(connectorId);
  } catch (error) {
    if (isInferenceRequestError(error) && error.status === 404) {
      return { notFound: true };
    }
    throw error;
  }
};

const resolveFirstAvailable = async (
  modelIds: readonly string[],
  validateConnector: ResolveNightshiftModelOptions['validateConnector']
): Promise<string | undefined> => {
  for (const modelId of modelIds) {
    const result = await validateCandidate(modelId, validateConnector);
    if (!('notFound' in result)) {
      return result.connectorId;
    }
  }
  return undefined;
};

/**
 * Resolves the model of a Nightshift step: a requested model, then the round model, then the
 * first available model configured for the step's inference feature.
 */
export const resolveNightshiftModel = async ({
  step,
  requestedId,
  roundConnectorId,
  validateConnector,
  getConfiguredModels,
  isDefaultConnectorOnly,
  onFallback,
}: ResolveNightshiftModelOptions): Promise<string> => {
  const requestedModelId = requestedId?.trim();
  const roundModelId = roundConnectorId?.trim();
  const overrideModelId = requestedModelId || roundModelId;

  if (overrideModelId && (await isDefaultConnectorOnly())) {
    onFallback?.(
      new Error(
        `Model "${overrideModelId}" is ignored because the GenAI setting "Default connector only" only allows the default model`
      )
    );
  } else if (requestedModelId) {
    const result = await validateCandidate(requestedModelId, validateConnector);
    if ('notFound' in result) {
      throw new NightshiftModelNotFoundError(requestedModelId);
    }
    return result.connectorId;
  } else if (roundModelId) {
    const result = await validateCandidate(roundModelId, validateConnector);
    if (!('notFound' in result)) {
      return result.connectorId;
    }
    onFallback?.(new NightshiftModelNotFoundError(roundModelId));
  }

  const configuredModels = await getConfiguredModels();
  const connectorId = configuredModels
    ? configuredModels[0]
    : await resolveFirstAvailable(NIGHTSHIFT_RECOMMENDED_MODELS[step], validateConnector);

  if (connectorId === undefined) {
    throw new NightshiftNoModelAvailableError(step);
  }
  return connectorId;
};
