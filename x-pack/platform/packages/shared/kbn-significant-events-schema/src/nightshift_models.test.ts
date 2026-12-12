/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defaultInferenceEndpoints } from '@kbn/inference-common';
import { NightshiftModelNotFoundError } from './nightshift_model_not_found_error';
import { NightshiftNoModelAvailableError } from './nightshift_no_model_available_error';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_INFERENCE_FEATURE_IDS,
  NIGHTSHIFT_RECOMMENDED_MODELS,
  type NightshiftModelStep,
} from './nightshift_models';

const steps = Object.keys(NIGHTSHIFT_DEFAULT_MODELS) as NightshiftModelStep[];

describe('NIGHTSHIFT_DEFAULT_MODELS', () => {
  it('pins each Nightshift step to its recommended default inference endpoint', () => {
    expect(NIGHTSHIFT_DEFAULT_MODELS).toEqual({
      discovery: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA,
      investigation: defaultInferenceEndpoints.ANTHROPIC_CLAUDE_5_5_SONNET,
      kiExtraction: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
      kiQueryGeneration: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
      onlineEvalsJudge: defaultInferenceEndpoints.OPENAI_GPT_6_SOL,
    });
  });
});

describe('NIGHTSHIFT_RECOMMENDED_MODELS', () => {
  it.each(steps)('puts the default model of %s first, followed by distinct fallbacks', (step) => {
    const models = NIGHTSHIFT_RECOMMENDED_MODELS[step];
    expect(models[0]).toBe(NIGHTSHIFT_DEFAULT_MODELS[step]);
    expect(models.length).toBeGreaterThan(1);
    expect(new Set(models).size).toBe(models.length);
  });

  it('keeps the online evals judge on a different provider than the investigation', () => {
    for (const model of NIGHTSHIFT_RECOMMENDED_MODELS.onlineEvalsJudge) {
      expect(model).toMatch(/^\.openai-/);
    }
    expect(NIGHTSHIFT_DEFAULT_MODELS.investigation).toMatch(/^\.anthropic-/);
  });
});

describe('NIGHTSHIFT_INFERENCE_FEATURE_IDS', () => {
  it('registers a distinct, valid inference feature id per step', () => {
    const ids = steps.map((step) => NIGHTSHIFT_INFERENCE_FEATURE_IDS[step]);
    expect(new Set(ids).size).toBe(steps.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });
});

describe('Nightshift model errors', () => {
  it('names a model that was not found and gives a valid example', () => {
    expect(new NightshiftModelNotFoundError('missing-model').message).toBe(
      'Model "missing-model" was not found. Pass a chat model connector or inference endpoint id, for example ".anthropic-claude-4.6-sonnet-chat_completion".'
    );
  });

  it('points to the Feature settings when no configured model is available', () => {
    expect(new NightshiftNoModelAvailableError('investigation').message).toBe(
      'No model is available for the Nightshift step "investigation": none of the models configured for it exist. Pick an available model in GenAI Settings > Feature settings.'
    );
  });
});
