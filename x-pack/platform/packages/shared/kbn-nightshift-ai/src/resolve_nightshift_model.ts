/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isInferenceRequestError } from '@kbn/inference-common';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NightshiftModelBlockedError,
  NightshiftModelNotFoundError,
  NightshiftNoModelAvailableError,
  type NightshiftModelStep,
} from '@kbn/significant-events-schema';

export interface NightshiftModelRestriction {
  defaultOnly: boolean;
  defaultConnectorId?: string;
}

export interface ResolveNightshiftModelOptions {
  step: NightshiftModelStep;
  requestedId?: string;
  roundConnectorId?: string;
  validateConnector: (connectorId: string) => Promise<{ connectorId: string }>;
  getModelRestriction: () => Promise<NightshiftModelRestriction>;
  /**
   * Returns the existing models configured for the step on the Feature settings page. Only steps
   * with an inference feature pass it; resolving to `undefined` (feature not registered) falls back
   * to the step default. It is not used while "Default connector only" is on, because then the
   * feature resolution reports the default connector instead of the configured models: the step
   * default is checked against the restriction like for every other step.
   */
  getConfiguredModels?: () => Promise<string[] | undefined>;
  onFallback?: (reason: NightshiftModelNotFoundError) => void;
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

/**
 * Resolves the model of a Nightshift step: a requested model, then the round model, then the model
 * configured for the step on the Feature settings page, else the step default. While "Default
 * connector only" is on, any model other than the default connector is blocked.
 */
export const resolveNightshiftModel = async ({
  step,
  requestedId,
  roundConnectorId,
  validateConnector,
  getModelRestriction,
  getConfiguredModels,
  onFallback,
}: ResolveNightshiftModelOptions): Promise<string> => {
  const requestedModelId = requestedId?.trim();
  const roundModelId = roundConnectorId?.trim();
  let selectedConnectorId: string | undefined;

  if (requestedModelId) {
    const result = await validateCandidate(requestedModelId, validateConnector);
    if ('notFound' in result) {
      throw new NightshiftModelNotFoundError(requestedModelId);
    }
    selectedConnectorId = result.connectorId;
  } else if (roundModelId) {
    const result = await validateCandidate(roundModelId, validateConnector);
    if ('notFound' in result) {
      onFallback?.(new NightshiftModelNotFoundError(roundModelId));
    } else {
      selectedConnectorId = result.connectorId;
    }
  }

  let restriction: NightshiftModelRestriction | undefined;
  if (selectedConnectorId === undefined) {
    restriction = getConfiguredModels ? await getModelRestriction() : undefined;
    const configuredModels =
      restriction && !restriction.defaultOnly ? await getConfiguredModels?.() : undefined;
    if (configuredModels) {
      const [configuredModelId] = configuredModels;
      if (configuredModelId === undefined) {
        throw new NightshiftNoModelAvailableError(step);
      }
      return configuredModelId;
    }
    const defaultModelId = NIGHTSHIFT_DEFAULT_MODELS[step];
    const result = await validateCandidate(defaultModelId, validateConnector);
    if ('notFound' in result) {
      throw new NightshiftModelNotFoundError(defaultModelId);
    }
    selectedConnectorId = result.connectorId;
  }

  restriction ??= await getModelRestriction();
  if (!restriction.defaultOnly || selectedConnectorId === restriction.defaultConnectorId) {
    return selectedConnectorId;
  }

  throw new NightshiftModelBlockedError(selectedConnectorId, restriction.defaultConnectorId);
};
