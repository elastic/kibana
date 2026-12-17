/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  RunSettingsResponse,
  RunSettingsWorkflow,
} from '../../../../../common/http_api/run_settings';

export const managedRow = (
  kind: NonNullable<RunSettingsWorkflow['kind']>,
  overrides: Partial<RunSettingsWorkflow> = {}
): RunSettingsWorkflow => ({
  workflow_id: `system-${kind}-support`,
  name: kind,
  owner: 'managed',
  kind,
  scheduled: true,
  interval: '24h',
  enabled: true,
  valid: true,
  edited: false,
  budget_controlled: true,
  ...overrides,
});

/** The run settings of an AI index on the Normal tier with dreaming set up and feedback analysis on. */
export const normalRunSettings = (
  overrides: Partial<RunSettingsResponse> = {}
): RunSettingsResponse => ({
  budget: 'normal',
  knobs: {
    dreaming: { value: true, available: 'available' },
    learn_every: { value: '24h', available: 'available' },
    link_relationships: { value: true, available: 'available' },
    tidy_up: {
      value: { enabled: true, every: '24h', mode: 'report' },
      available: 'available',
    },
    analyze_feedback_every: { value: '24h', available: 'available' },
  },
  pause: { paused: false },
  status: 'active',
  dreaming_status: 'active',
  counts: { active_managed: 5, active_custom: 1, paused: 0 },
  paused_automations: [],
  workflows: [
    managedRow('dreaming'),
    managedRow('transcript_dreaming'),
    managedRow('relationships'),
    managedRow('tidy_up'),
    managedRow('feedback_analysis'),
    {
      workflow_id: 'custom-1',
      name: 'My automation',
      owner: 'custom',
      scheduled: true,
      interval: '1h',
      enabled: true,
      valid: true,
      edited: false,
      budget_controlled: false,
    },
  ],
  memory_enabled: true,
  ...overrides,
});
