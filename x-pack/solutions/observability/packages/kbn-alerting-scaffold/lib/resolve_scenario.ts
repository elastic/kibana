/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';

import type { Scenario } from './types';

const SAFE_NAME = /^[a-z0-9_]+$/;

const assertScenario = (key: string, scenario: Scenario): void => {
  if (scenario.name !== key) {
    throw createFailError(
      `Scenario "${key}" is registered under a different name "${scenario.name}".`
    );
  }
  if (!SAFE_NAME.test(scenario.name)) {
    throw createFailError(
      `Scenario "${scenario.name}" must use lowercase letters, numbers, and underscores.`
    );
  }

  const seen = new Set<string>();
  for (const definition of scenario.rules) {
    if (!SAFE_NAME.test(definition.key)) {
      throw createFailError(
        `Rule "${definition.key}" in scenario "${scenario.name}" must use lowercase letters, numbers, and underscores.`
      );
    }
    if (seen.has(definition.key)) {
      throw createFailError(
        `Scenario "${scenario.name}" has two rules with key "${definition.key}".`
      );
    }
    seen.add(definition.key);
  }
};

/** Resolves one registered scenario by name. */
export const resolveScenario = (name: string, registry: Record<string, Scenario>): Scenario => {
  for (const [key, scenario] of Object.entries(registry)) {
    assertScenario(key, scenario);
  }

  const scenario = registry[name];
  if (scenario === undefined) {
    const known = Object.keys(registry).sort().join(', ');
    throw createFailError(`Unknown scenario "${name}". Known scenarios: ${known}.`);
  }
  return scenario;
};
