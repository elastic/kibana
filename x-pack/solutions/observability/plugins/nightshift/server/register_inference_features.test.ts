/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_INFERENCE_FEATURE_IDS,
  NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
  NIGHTSHIFT_RECOMMENDED_MODELS,
  type NightshiftModelStep,
} from '@kbn/significant-events-schema';
import { registerNightshiftInferenceFeatures } from './register_inference_features';

describe('registerNightshiftInferenceFeatures', () => {
  it('registers the parent first and one child per step with its recommended models', () => {
    const register = jest.fn().mockReturnValue({ ok: true });

    registerNightshiftInferenceFeatures({ register }, loggerMock.create());

    const [parent, ...children] = register.mock.calls.map(([feature]) => feature);
    expect(parent).toMatchObject({
      featureId: NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
      recommendedEndpoints: [],
    });
    const steps = Object.keys(NIGHTSHIFT_DEFAULT_MODELS) as NightshiftModelStep[];
    expect(children).toHaveLength(steps.length);
    for (const step of steps) {
      expect(children).toContainEqual(
        expect.objectContaining({
          featureId: NIGHTSHIFT_INFERENCE_FEATURE_IDS[step],
          parentFeatureId: NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
          taskType: 'chat_completion',
          recommendedEndpoints: [...NIGHTSHIFT_RECOMMENDED_MODELS[step]],
          ignoreGlobalDefault: true,
        })
      );
    }
  });

  it('skips the steps when the parent cannot be registered', () => {
    const register = jest.fn().mockReturnValue({ ok: false, error: 'already registered' });
    const logger = loggerMock.create();

    registerNightshiftInferenceFeatures({ register }, logger);

    expect(register).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('already registered'));
  });
});
