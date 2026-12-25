/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InferenceConnectorType, type InferenceConnector } from '@kbn/inference-common';
import { toCiModels } from './models';

const connector = (overrides: Partial<InferenceConnector>): InferenceConnector => ({
  type: InferenceConnectorType.Inference,
  name: 'Model',
  connectorId: 'id',
  config: {},
  capabilities: {},
  isInferenceEndpoint: true,
  isPreconfigured: true,
  ...overrides,
});

describe('toCiModels', () => {
  it('maps EIS chat endpoints to model groups and judge connector ids', () => {
    expect(
      toCiModels([
        connector({
          name: 'Claude 4.6 Sonnet',
          isEis: true,
          config: {
            taskType: 'chat_completion',
            providerConfig: { model_id: 'anthropic-claude-4.6-sonnet' },
          },
        }),
        connector({
          name: 'GPT-5.4',
          isEis: true,
          config: { taskType: 'chat_completion', providerConfig: { model_id: 'openai-gpt-5.4' } },
        }),
      ])
    ).toEqual([
      {
        name: 'Claude 4.6 Sonnet',
        model_group: 'eis/anthropic-claude-4.6-sonnet',
        connector_id: 'eis-anthropic-claude-4-6-sonnet',
      },
      { name: 'GPT-5.4', model_group: 'eis/openai-gpt-5.4', connector_id: 'eis-openai-gpt-5-4' },
    ]);
  });

  it('skips connectors CI cannot run and duplicates', () => {
    const eis = connector({
      isEis: true,
      config: { taskType: 'chat_completion', providerConfig: { model_id: 'openai-gpt-5.4' } },
    });

    expect(
      toCiModels([
        eis,
        eis,
        connector({ type: InferenceConnectorType.Bedrock, isEis: false, config: {} }),
        connector({ isEis: true, config: { taskType: 'text_embedding' } }),
        connector({ isEis: true, config: { taskType: 'chat_completion' } }),
      ])
    ).toHaveLength(1);
  });
});
