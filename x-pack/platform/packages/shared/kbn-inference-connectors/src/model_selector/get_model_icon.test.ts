/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InferenceConnectorType, type ApiInferenceConnector } from '@kbn/inference-common';
import { SERVICE_PROVIDERS, ServiceProviderKeys } from '@kbn/inference-endpoint-ui-common';
import { toAIConnector } from '../load_connectors';
import { getModelIcon } from './get_model_icon';

const createConnector = (overrides: Partial<ApiInferenceConnector> = {}) =>
  toAIConnector({
    type: InferenceConnectorType.Inference,
    name: 'Model',
    connectorId: 'model',
    config: {},
    capabilities: {},
    isInferenceEndpoint: true,
    isPreconfigured: true,
    ...overrides,
  });

describe('getModelIcon', () => {
  it('uses the icon of the model creator from the metadata', () => {
    const connector = createConnector({ metadata: { display: { model_creator: 'Anthropic' } } });

    expect(getModelIcon(connector)).toBe(SERVICE_PROVIDERS[ServiceProviderKeys.anthropic].icon);
  });

  it('uses the icon of the model creator from the config when the metadata has none', () => {
    const connector = createConnector({ config: { modelCreator: 'Google' } });

    expect(getModelIcon(connector)).toBe(
      SERVICE_PROVIDERS[ServiceProviderKeys.googleaistudio].icon
    );
  });

  it('uses a generic icon for a creator without a known provider', () => {
    const connector = createConnector({
      config: { service: ServiceProviderKeys.elastic },
      metadata: { display: { model_creator: 'Mistral AI' } },
    });

    expect(getModelIcon(connector)).toBe('machineLearningApp');
  });

  it('ignores an empty model creator', () => {
    const connector = createConnector({
      type: InferenceConnectorType.Bedrock,
      metadata: { display: { model_creator: '' } },
    });

    expect(getModelIcon(connector)).toBe(SERVICE_PROVIDERS[ServiceProviderKeys.amazonbedrock].icon);
  });

  it.each([
    [InferenceConnectorType.OpenAI, {}, ServiceProviderKeys.openai],
    [
      InferenceConnectorType.OpenAI,
      { apiProvider: 'Azure OpenAI' },
      ServiceProviderKeys.azureopenai,
    ],
    [InferenceConnectorType.Bedrock, {}, ServiceProviderKeys.amazonbedrock],
    [InferenceConnectorType.Gemini, {}, ServiceProviderKeys.googlevertexai],
    [InferenceConnectorType.Inference, { service: 'cohere' }, ServiceProviderKeys.cohere],
    [InferenceConnectorType.Inference, { provider: 'cohere' }, ServiceProviderKeys.cohere],
  ])('uses the service icon for a %s connector without a creator', (type, config, serviceKey) => {
    const connector = createConnector({ type, config });

    expect(getModelIcon(connector)).toBe(SERVICE_PROVIDERS[serviceKey].icon);
  });

  it('uses a generic icon for an unknown service', () => {
    const connector = createConnector({ config: { service: 'custom_service' } });

    expect(getModelIcon(connector)).toBe('machineLearningApp');
  });

  it('uses a generic icon when there is no creator or service', () => {
    expect(getModelIcon(createConnector())).toBe('machineLearningApp');
  });
});
