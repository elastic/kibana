/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import { i18n } from '@kbn/i18n';
import type { InferenceFeatureRegistryContract } from '@kbn/search-inference-endpoints/server';
import {
  NIGHTSHIFT_INFERENCE_FEATURE_IDS,
  NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
  NIGHTSHIFT_RECOMMENDED_MODELS,
  type NightshiftModelStep,
} from '@kbn/significant-events-schema';

const STEP_FEATURES: Array<{
  step: NightshiftModelStep;
  featureName: string;
  featureDescription: string;
}> = [
  {
    step: 'kiExtraction',
    featureName: i18n.translate('xpack.nightshift.inferenceFeature.kiExtractionName', {
      defaultMessage: 'Knowledge indicator extraction',
    }),
    featureDescription: i18n.translate(
      'xpack.nightshift.inferenceFeature.kiExtractionDescription',
      { defaultMessage: 'Model that identifies features of a source from its sample documents.' }
    ),
  },
  {
    step: 'kiQueryGeneration',
    featureName: i18n.translate('xpack.nightshift.inferenceFeature.kiQueryGenerationName', {
      defaultMessage: 'Knowledge indicator query generation',
    }),
    featureDescription: i18n.translate(
      'xpack.nightshift.inferenceFeature.kiQueryGenerationDescription',
      { defaultMessage: 'Model that writes the ES|QL queries that detect significant events.' }
    ),
  },
  {
    step: 'discovery',
    featureName: i18n.translate('xpack.nightshift.inferenceFeature.discoveryName', {
      defaultMessage: 'Discovery',
    }),
    featureDescription: i18n.translate('xpack.nightshift.inferenceFeature.discoveryDescription', {
      defaultMessage: 'Model that groups detections into significant events.',
    }),
  },
  {
    step: 'investigation',
    featureName: i18n.translate('xpack.nightshift.inferenceFeature.investigationName', {
      defaultMessage: 'Investigation',
    }),
    featureDescription: i18n.translate(
      'xpack.nightshift.inferenceFeature.investigationDescription',
      { defaultMessage: 'Model that investigates alerts and significant events.' }
    ),
  },
  {
    step: 'onlineEvalsJudge',
    featureName: i18n.translate('xpack.nightshift.inferenceFeature.onlineEvalsJudgeName', {
      defaultMessage: 'Investigation evaluation',
    }),
    featureDescription: i18n.translate(
      'xpack.nightshift.inferenceFeature.onlineEvalsJudgeDescription',
      {
        defaultMessage:
          'Model that grades finished investigations. Use a different provider than the investigation model.',
      }
    ),
  },
];

/**
 * Registers a Nightshift parent inference feature and one child per model step, so admins can
 * pick the models of each step on the Feature settings page.
 */
export const registerNightshiftInferenceFeatures = (
  { register }: InferenceFeatureRegistryContract,
  logger: Logger
): void => {
  // The parent only groups the steps: it recommends nothing, so a step whose models were cleared
  // does not silently inherit a list meant for another step.
  const parentResult = register({
    featureId: NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
    featureName: i18n.translate('xpack.nightshift.inferenceFeature.parentName', {
      defaultMessage: 'Nightshift',
    }),
    featureDescription: i18n.translate('xpack.nightshift.inferenceFeature.parentDescription', {
      defaultMessage: 'AI models used by the Nightshift steps.',
    }),
    taskType: 'chat_completion',
    recommendedEndpoints: [],
  });
  if (!parentResult.ok) {
    logger.warn(
      `Failed to register inference feature "${NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID}": ${parentResult.error}`
    );
    return;
  }

  for (const { step, featureName, featureDescription } of STEP_FEATURES) {
    const featureId = NIGHTSHIFT_INFERENCE_FEATURE_IDS[step];
    const result = register({
      featureId,
      parentFeatureId: NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
      featureName,
      featureDescription,
      taskType: 'chat_completion',
      recommendedEndpoints: [...NIGHTSHIFT_RECOMMENDED_MODELS[step]],
      // Each step's first model is tuned for it, so the global default model must not replace it.
      // "Default connector only" still forces the global default for every step.
      ignoreGlobalDefault: true,
    });
    if (!result.ok) {
      logger.warn(`Failed to register inference feature "${featureId}": ${result.error}`);
    }
  }
};
