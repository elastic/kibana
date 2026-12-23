/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalsPluginSetup } from '@kbn/evals-plugin/server';
import { securityEvaluators } from '@kbn/security-evals-evaluators';

/** Registers the Security-owned code evaluators. Call it during setup: the registry rejects registrations afterwards. */
export const registerSecurityEvaluators = (evals?: EvalsPluginSetup): void => {
  for (const evaluator of securityEvaluators) {
    evals?.registerEvaluator(evaluator);
  }
};
