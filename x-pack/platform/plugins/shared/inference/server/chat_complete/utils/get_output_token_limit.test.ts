/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InferenceConnector } from '@kbn/inference-common';
import { InferenceConnectorType } from '@kbn/inference-common';
import { getOutputTokenLimit } from './get_output_token_limit';

const connector = {
  type: InferenceConnectorType.OpenAI,
  config: { defaultModel: 'gpt-4o' },
} as unknown as InferenceConnector;

describe('getOutputTokenLimit', () => {
  it('omits an invalid cap', () => {
    expect(getOutputTokenLimit(undefined, { connector })).toEqual({});
    expect(getOutputTokenLimit(0, { connector })).toEqual({});
    expect(getOutputTokenLimit(-1, { connector })).toEqual({});
    expect(getOutputTokenLimit(1.5, { connector })).toEqual({});
  });

  it('sends max_tokens for models that still accept it', () => {
    expect(getOutputTokenLimit(16000, { connector, modelName: 'gpt-4o' })).toEqual({
      max_tokens: 16000,
    });
  });

  it('sends max_completion_tokens for reasoning model names', () => {
    for (const modelName of [
      'o1',
      'o1-mini',
      'o3',
      'o4-mini',
      'gpt-5',
      'gpt-5.2-chat',
      'openai/gpt-5',
      'llm-gateway/gpt-5.2-chat',
      '.openai-gpt-5.4-chat',
    ]) {
      expect(getOutputTokenLimit(16000, { connector, modelName })).toEqual({
        max_completion_tokens: 16000,
      });
    }
  });

  it('sends max_tokens for non-reasoning model names', () => {
    for (const modelName of ['foo1', 'bar-o3x', 'gpt-4o', 'gpt-4.1', 'prod-reasoning']) {
      expect(getOutputTokenLimit(16000, { connector, modelName })).toEqual({ max_tokens: 16000 });
    }
  });

  it('uses the connector default model when the call does not name one', () => {
    const reasoningConnector = {
      type: InferenceConnectorType.OpenAI,
      config: { defaultModel: 'gpt-5' },
    } as unknown as InferenceConnector;

    expect(getOutputTokenLimit(16000, { connector: reasoningConnector })).toEqual({
      max_completion_tokens: 16000,
    });
  });

  it('reads the model from an Azure OpenAI deployment URL when the connector has no model', () => {
    const azure = (deployment: string) =>
      ({
        type: InferenceConnectorType.OpenAI,
        config: {
          apiProvider: 'Azure OpenAI',
          apiUrl: `https://example.openai.azure.com/openai/deployments/${deployment}/chat/completions?api-version=2025-01-01-preview`,
        },
      }) as unknown as InferenceConnector;

    expect(getOutputTokenLimit(16000, { connector: azure('gpt-5-chat') })).toEqual({
      max_completion_tokens: 16000,
    });
    expect(getOutputTokenLimit(16000, { connector: azure('gpt-4.1') })).toEqual({
      max_tokens: 16000,
    });
  });

  it('sends max_completion_tokens regardless of model name when alwaysMaxCompletionTokens is set', () => {
    for (const modelName of ['gpt-4o', 'gpt-4.1', undefined]) {
      expect(
        getOutputTokenLimit(16000, { connector, modelName, alwaysMaxCompletionTokens: true })
      ).toEqual({ max_completion_tokens: 16000 });
    }
  });

  describe('connectorMaxTokens option', () => {
    it('applies without a connector, lowering a larger caller cap', () => {
      const opts = { alwaysMaxCompletionTokens: true, connectorMaxTokens: 100 };
      expect(getOutputTokenLimit(undefined, opts)).toEqual({ max_completion_tokens: 100 });
      expect(getOutputTokenLimit(500, opts)).toEqual({ max_completion_tokens: 100 });
      expect(getOutputTokenLimit(50, opts)).toEqual({ max_completion_tokens: 50 });
    });
  });

  describe('connector maxTokens ceiling', () => {
    const capped = (maxTokens: unknown) =>
      ({
        type: InferenceConnectorType.Inference,
        config: { defaultModel: 'gpt-4o', maxTokens },
      }) as unknown as InferenceConnector;

    it('applies when the caller sends no cap', () => {
      expect(getOutputTokenLimit(undefined, { connector: capped(2048) })).toEqual({
        max_tokens: 2048,
      });
    });

    it('lowers a larger caller cap', () => {
      expect(getOutputTokenLimit(16000, { connector: capped(2048) })).toEqual({
        max_tokens: 2048,
      });
    });

    it('does not raise a smaller caller cap', () => {
      expect(getOutputTokenLimit(512, { connector: capped(2048) })).toEqual({ max_tokens: 512 });
    });

    it('ignores an invalid connector value', () => {
      expect(getOutputTokenLimit(512, { connector: capped(0) })).toEqual({ max_tokens: 512 });
      expect(getOutputTokenLimit(undefined, { connector: capped('abc') })).toEqual({});
    });

    it('uses max_completion_tokens for reasoning models', () => {
      expect(
        getOutputTokenLimit(undefined, { connector: capped(2048), modelName: 'gpt-5.2-chat' })
      ).toEqual({ max_completion_tokens: 2048 });
    });
  });
});
