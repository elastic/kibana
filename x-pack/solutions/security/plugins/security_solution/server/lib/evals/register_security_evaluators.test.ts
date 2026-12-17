/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalsPluginSetup } from '@kbn/evals-plugin/server';
import { securityEvaluators } from '@kbn/security-evals-evaluators';
import { registerSecurityEvaluators } from './register_security_evaluators';

describe('registerSecurityEvaluators', () => {
  it('registers every security evaluator when evals is present', () => {
    const registerEvaluator = jest.fn();

    registerSecurityEvaluators({ registerEvaluator } as unknown as EvalsPluginSetup);

    expect(registerEvaluator).toHaveBeenCalledTimes(5);
    expect(registerEvaluator.mock.calls.map(([definition]) => definition)).toEqual([
      ...securityEvaluators,
    ]);
  });

  it('does nothing when evals is absent', () => {
    expect(() => registerSecurityEvaluators(undefined)).not.toThrow();
  });
});
