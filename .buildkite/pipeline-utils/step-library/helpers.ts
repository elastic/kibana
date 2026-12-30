/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AgentConfig, CommandStep, GenericStep, GroupStep, Step, WaitStep } from './types.ts';

export const commandStep = (step: CommandStep): CommandStep => step;

export const withAgentOverrides = <T extends { agents: AgentConfig }>(
  defaults: T,
  overrides: AgentConfig
): Omit<T, 'agents'> & { agents: AgentConfig } => ({
  ...defaults,
  agents: { ...defaults.agents, ...overrides },
});

export const gateStep = (step: CommandStep): CommandStep => ({
  ...step,
  env: { ...step.env, CHECK_GATE: 'true' },
});

export const groupStep = (step: GroupStep): GroupStep => step;

export const waitStep = (step: Omit<WaitStep, 'wait'> = {}): WaitStep => ({ wait: null, ...step });

export const genericStep = (step: GenericStep): GenericStep => step;

// The command step with this key, for a pipeline that reuses another pipeline's step.
export const stepByKey = (steps: readonly Step[], key: string): CommandStep => {
  const found = steps.find(
    (step): step is CommandStep => typeof step === 'object' && 'key' in step && step.key === key
  );

  if (!found) {
    throw new Error(`no step with key "${key}"`);
  }

  return found;
};
