/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { example, output } from '../../utils/test_helpers/checkout';
import { createAntiLeakageEvaluator } from '.';

describe('rca_anti_leakage', () => {
  it('is n/a without a trajectory', async () => {
    const prompt = jest.fn().mockResolvedValue({});
    const result = await createAntiLeakageEvaluator(prompt).evaluate({
      ...example,
      output: output({ tool_call_trajectory: undefined }),
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(result).toMatchObject({ score: null, label: 'n/a' });
  });
});
