/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defaultInferenceEndpoints } from '@kbn/inference-common';

const DISCOVERY_MODEL = defaultInferenceEndpoints.OPENAI_GPT_6_LUNA;

export const NIGHTSHIFT_DEFAULT_MODELS = {
  discovery: DISCOVERY_MODEL,
  detectionTriager: DISCOVERY_MODEL,
  investigation: defaultInferenceEndpoints.ANTHROPIC_CLAUDE_5_5_SONNET,
  kiExtraction: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
  kiQueryGeneration: defaultInferenceEndpoints.OPENAI_GPT_6_LUNA_PRO,
  // Every online eval judge uses this one model, from a different provider than the investigation,
  // so an investigation is never graded by the model that ran it.
  onlineEvalsJudge: defaultInferenceEndpoints.OPENAI_GPT_6_SOL,
} as const;

export type NightshiftModelStep = keyof typeof NIGHTSHIFT_DEFAULT_MODELS;

/** Parent inference feature that groups the configurable Nightshift steps on the Feature settings page. */
export const NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID = 'nightshift';

/** Inference feature of the investigation step. */
export const NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID = 'nightshift_investigation';
/** Inference feature of the detection triager step. */
export const NIGHTSHIFT_DETECTION_TRIAGER_INFERENCE_FEATURE_ID = 'nightshift_detection_triager';

/**
 * Inference features of the Nightshift steps whose model admins can pick on the Feature settings
 * page. Each feature recommends just the step default; steps without a feature always use it.
 */
export const NIGHTSHIFT_INFERENCE_FEATURE_IDS: Partial<Record<NightshiftModelStep, string>> = {
  investigation: NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
  detectionTriager: NIGHTSHIFT_DETECTION_TRIAGER_INFERENCE_FEATURE_ID,
};
