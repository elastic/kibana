/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defaultInferenceEndpoints } from '@kbn/inference-common';
import { NightshiftModelBlockedError } from './nightshift_model_blocked_error';
import { NightshiftModelNotFoundError } from './nightshift_model_not_found_error';
import { NightshiftNoModelAvailableError } from './nightshift_no_model_available_error';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_DETECTION_TRIAGER_INFERENCE_FEATURE_ID,
  NIGHTSHIFT_INFERENCE_FEATURE_IDS,
  NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
} from './nightshift_models';

describe('NIGHTSHIFT_DEFAULT_MODELS', () => {
  it('pins each Nightshift step to its recommended default inference endpoint', () => {
    expect(NIGHTSHIFT_DEFAULT_MODELS).toEqual({
      discovery: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA,
      detectionTriager: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA,
      investigation: defaultInferenceEndpoints.ANTHROPIC_CLAUDE_5_5_SONNET,
      kiExtraction: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
      kiQueryGeneration: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
      onlineEvalsJudge: defaultInferenceEndpoints.OPENAI_GPT_6_SOL,
    });
  });
});

describe('NIGHTSHIFT_INFERENCE_FEATURE_IDS', () => {
  it('makes investigation and detection triage configurable', () => {
    expect(NIGHTSHIFT_INFERENCE_FEATURE_IDS).toEqual({
      investigation: NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
      detectionTriager: NIGHTSHIFT_DETECTION_TRIAGER_INFERENCE_FEATURE_ID,
    });
  });
});

describe('Nightshift model errors', () => {
  it('points to Feature settings when no configured model exists', () => {
    expect(new NightshiftNoModelAvailableError('investigation').message).toContain(
      'Model management > Feature settings'
    );
  });

  it('names a model that was not found and gives a valid example', () => {
    expect(new NightshiftModelNotFoundError('missing-model').message).toBe(
      'Model "missing-model" was not found. Pass a chat model connector or inference endpoint id, for example ".anthropic-claude-4.6-sonnet-chat_completion".'
    );
  });

  it('names the restriction, selected model, and allowed default', () => {
    expect(new NightshiftModelBlockedError('selected-model', 'default-model').message).toBe(
      `Nightshift can't use model "selected-model": the GenAI setting "Default connector only" (genAiSettings:defaultAIConnectorOnly) only allows "default-model". Turn that setting off to use Nightshift.`
    );
  });

  it('explains that every model is blocked when no default is configured', () => {
    expect(new NightshiftModelBlockedError('selected-model').message).toBe(
      `Nightshift can't use model "selected-model": the GenAI setting "Default connector only" (genAiSettings:defaultAIConnectorOnly) is on but no default AI connector is set, so every model is blocked. Set a default AI connector or turn the setting off.`
    );
  });
});
