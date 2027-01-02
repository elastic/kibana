/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Arrival } from './replay_types';
import type { WorkerConfig } from './worker_simulation';

export const arrivalOf = (id: string, overrides: Partial<Arrival> = {}): Arrival => ({
  id,
  atMs: 0,
  ruleId: 'rule-a',
  severity: 'low',
  riskScore: 21,
  kind: 'cloud',
  keyId: `key-${id}`,
  truth: 'benign',
  ...overrides,
});

export const workerConfigOf = (overrides: Partial<WorkerConfig> = {}): WorkerConfig => ({
  seed: 'test',
  budgetPerHour: 1300,
  intervalMinutes: 15,
  durationMinutes: 120,
  drainSweeps: 1,
  executionWindowMinutes: 5,
  maxBatches: 100,
  severityFirst: false,
  filter: false,
  filterKinds: ['cloud'],
  model: {
    attack: { true_positive: 1, false_positive: 0 },
    benign: { true_positive: 0, false_positive: 1 },
  },
  ...overrides,
});
