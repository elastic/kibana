/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defaultInferenceEndpoints } from '@kbn/inference-common';

export const NIGHTSHIFT_DEFAULT_MODELS = {
  discovery: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA,
  investigation: defaultInferenceEndpoints.ANTHROPIC_CLAUDE_5_5_SONNET,
  kiExtraction: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
  kiQueryGeneration: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
  // Every online eval judge uses this one model, from a different provider than the investigation,
  // so an investigation is never graded by the model that ran it.
  onlineEvalsJudge: defaultInferenceEndpoints.OPENAI_GPT_6_SOL,
} as const;

export type NightshiftModelStep = keyof typeof NIGHTSHIFT_DEFAULT_MODELS;

/**
 * Ordered model list of each Nightshift step: the step default first, then fallbacks used when an
 * earlier model is not available. These are the recommended models of the step's inference
 * feature, so admins can reorder or replace them on the Feature settings page.
 */
export const NIGHTSHIFT_RECOMMENDED_MODELS: Record<NightshiftModelStep, readonly string[]> = {
  discovery: [
    NIGHTSHIFT_DEFAULT_MODELS.discovery,
    defaultInferenceEndpoints.OPENAI_GPT_5_4,
    defaultInferenceEndpoints.ANTHROPIC_CLAUDE_5_5_SONNET,
    defaultInferenceEndpoints.ANTHROPIC_CLAUDE_4_6_SONNET,
  ],
  investigation: [
    NIGHTSHIFT_DEFAULT_MODELS.investigation,
    defaultInferenceEndpoints.ANTHROPIC_CLAUDE_4_6_SONNET,
    defaultInferenceEndpoints.ANTHROPIC_CLAUDE_4_6_OPUS,
    defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
    defaultInferenceEndpoints.OPENAI_GPT_5_4,
  ],
  kiExtraction: [
    NIGHTSHIFT_DEFAULT_MODELS.kiExtraction,
    defaultInferenceEndpoints.OPENAI_GPT_6_LUNA,
    defaultInferenceEndpoints.OPENAI_GPT_5_4,
    defaultInferenceEndpoints.ANTHROPIC_CLAUDE_5_5_SONNET,
    defaultInferenceEndpoints.ANTHROPIC_CLAUDE_4_6_SONNET,
  ],
  kiQueryGeneration: [
    NIGHTSHIFT_DEFAULT_MODELS.kiQueryGeneration,
    defaultInferenceEndpoints.OPENAI_GPT_6_LUNA,
    defaultInferenceEndpoints.OPENAI_GPT_5_4,
    defaultInferenceEndpoints.ANTHROPIC_CLAUDE_5_5_SONNET,
    defaultInferenceEndpoints.ANTHROPIC_CLAUDE_4_6_SONNET,
  ],
  // Fallbacks stay with OpenAI, so the judge keeps a different provider than the investigation.
  onlineEvalsJudge: [
    NIGHTSHIFT_DEFAULT_MODELS.onlineEvalsJudge,
    defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
    defaultInferenceEndpoints.OPENAI_GPT_5_4,
    defaultInferenceEndpoints.OPENAI_GPT_5_2,
  ],
};

/** Parent inference feature that groups the Nightshift steps on the Feature settings page. */
export const NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID = 'nightshift';

/** Inference feature of each Nightshift step, registered with the inference feature registry. */
export const NIGHTSHIFT_INFERENCE_FEATURE_IDS: Record<NightshiftModelStep, string> = {
  discovery: 'nightshift_discovery',
  investigation: 'nightshift_investigation',
  kiExtraction: 'nightshift_ki_extraction',
  kiQueryGeneration: 'nightshift_ki_query_generation',
  onlineEvalsJudge: 'nightshift_online_evals_judge',
};
