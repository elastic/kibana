/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { defaultInferenceEndpoints } from '@kbn/inference-common';
import {
  NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
  NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
} from '@kbn/significant-events-schema';
import { registerNightshiftInferenceFeatures } from './register_inference_features';

describe('registerNightshiftInferenceFeatures', () => {
  it('registers the parent first, then the investigation step with only its default model', () => {
    const register = jest.fn().mockReturnValue({ ok: true });

    registerNightshiftInferenceFeatures({ register }, loggerMock.create());

    expect(register.mock.calls.map(([feature]) => feature)).toEqual([
      expect.objectContaining({
        featureId: NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
        recommendedEndpoints: [],
      }),
      expect.objectContaining({
        featureId: NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
        parentFeatureId: NIGHTSHIFT_INFERENCE_PARENT_FEATURE_ID,
        taskType: 'chat_completion',
        recommendedEndpoints: [defaultInferenceEndpoints.ANTHROPIC_CLAUDE_5_5_SONNET],
        ignoreGlobalDefault: true,
      }),
    ]);
  });

  it('skips the investigation step when the parent cannot be registered', () => {
    const register = jest.fn().mockReturnValue({ ok: false, error: 'already registered' });
    const logger = loggerMock.create();

    registerNightshiftInferenceFeatures({ register }, logger);

    expect(register).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('already registered'));
  });
});
