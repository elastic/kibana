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
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
  NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
} from '@kbn/significant-events-schema';

/**
 * Registers a Nightshift parent inference feature and an investigation child, so admins can pick
 * the investigation model on the Feature settings page.
 */
export const registerNightshiftInferenceFeatures = (
  { register }: InferenceFeatureRegistryContract,
  logger: Logger
): void => {
  // The parent only groups the steps: it recommends nothing, so a step whose models were cleared
  // does not silently inherit a model meant for another step.
  const parentResult = register({
    featureId: NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
    featureName: i18n.translate('xpack.nightshift.inferenceFeature.parentName', {
      defaultMessage: 'Nightshift',
    }),
    featureDescription: i18n.translate('xpack.nightshift.inferenceFeature.parentDescription', {
      defaultMessage: 'AI models used by Nightshift.',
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

  const result = register({
    featureId: NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
    parentFeatureId: NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
    featureName: i18n.translate('xpack.nightshift.inferenceFeature.investigationName', {
      defaultMessage: 'Investigation',
    }),
    featureDescription: i18n.translate(
      'xpack.nightshift.inferenceFeature.investigationDescription',
      {
        defaultMessage:
          'Model that investigates alerts and significant events. Nightshift is tuned for the recommended model.',
      }
    ),
    taskType: 'chat_completion',
    // Only the model the investigation is tuned for. Without it, the step has no model.
    recommendedEndpoints: [NIGHTSHIFT_DEFAULT_MODELS.investigation],
    // The recommended model is tuned for the step, so the global default model must not replace it.
    // "Default connector only" still forces the global default.
    ignoreGlobalDefault: true,
  });
  if (!result.ok) {
    logger.warn(
      `Failed to register inference feature "${NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID}": ${result.error}`
    );
  }
};
