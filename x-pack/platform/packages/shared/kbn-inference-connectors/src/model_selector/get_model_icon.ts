/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InferenceConnectorType } from '@kbn/inference-common';
import {
  SERVICE_PROVIDERS,
  ServiceProviderKeys,
  getProviderKeyForCreator,
} from '@kbn/inference-endpoint-ui-common';
import type { AIConnector } from '../types';

const getStringValue = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const isServiceProviderKey = (key: string | undefined): key is ServiceProviderKeys =>
  key !== undefined && key in SERVICE_PROVIDERS;

const getServiceKey = (
  actionTypeId: string,
  config: Record<string, unknown> | undefined
): string | undefined => {
  switch (actionTypeId) {
    case InferenceConnectorType.OpenAI:
      return config?.apiProvider === 'Azure OpenAI'
        ? ServiceProviderKeys.azureopenai
        : ServiceProviderKeys.openai;
    case InferenceConnectorType.Bedrock:
      return ServiceProviderKeys.amazonbedrock;
    case InferenceConnectorType.Gemini:
      return ServiceProviderKeys.googlevertexai;
    case InferenceConnectorType.Inference:
      return getStringValue(config?.service) ?? getStringValue(config?.provider);
  }
};

const GENERIC_MODEL_ICON = 'machineLearningApp';

/** Returns the provider icon shown next to a model, or a generic icon when the provider is unknown. */
export const getModelIcon = (connector: AIConnector): string => {
  const config = 'config' in connector ? connector.config : undefined;
  const creator =
    connector.metadata?.display?.model_creator || getStringValue(config?.modelCreator);

  if (creator) {
    const creatorKey = getProviderKeyForCreator(creator);
    return creatorKey ? SERVICE_PROVIDERS[creatorKey].icon : GENERIC_MODEL_ICON;
  }

  const serviceKey = getServiceKey(connector.actionTypeId, config);
  return isServiceProviderKey(serviceKey) ? SERVICE_PROVIDERS[serviceKey].icon : GENERIC_MODEL_ICON;
};
