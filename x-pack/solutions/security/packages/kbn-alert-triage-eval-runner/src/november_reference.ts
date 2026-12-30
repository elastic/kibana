/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LaneRates } from './arrival_files';
import type { ModelRates, WorkerConfig } from './worker_simulation';

export const NOVEMBER_MODEL_RATES: ModelRates = {
  attack: { true_positive: 692 / 734, false_positive: 4 / 734 },
  benign: { true_positive: 5 / 1055, false_positive: 800 / 1055 },
};

export const NOVEMBER_LANE_RATES: LaneRates = {
  attack: { benign: 0, middle: 882 / 1344, attack: 462 / 1344 },
  benign: { benign: 3666 / 3672, middle: 6 / 3672, attack: 0 },
};

export const NOVEMBER_BASE_CONFIG: WorkerConfig = {
  seed: 'november',
  budgetPerHour: 1300,
  intervalMinutes: 15,
  durationMinutes: 120,
  drainSweeps: 0,
  executionWindowMinutes: 5,
  maxBatches: 100,
  severityFirst: false,
  filter: false,
  filterKinds: ['cloud', 'aggregate'],
  model: NOVEMBER_MODEL_RATES,
};

export const NOVEMBER_LAYERED_CONFIG: WorkerConfig = {
  ...NOVEMBER_BASE_CONFIG,
  severityFirst: true,
  filter: true,
  cache: {
    kinds: ['cloud', 'process', 'registry', 'file'],
    minAgreeingVerdicts: 1,
    reuse: ['false_positive'],
  },
};

export const NOVEMBER_BASELINE = {
  openAlerts: 7313,
  openAttacks: 1915,
  withVerdict: 1789,
  modelCalls: 162,
  within15Share: 0.1623,
  attacksFound: 692,
  attacksDismissed: 4,
};

export const NOVEMBER_LAYERED = {
  openAlerts: 7313,
  openAttacks: 1915,
  withVerdict: 5824,
  modelCalls: 140,
  within15Share: 0.6926,
  attacksFound: 1183,
  attacksDismissed: 8,
  bySource: { model: 1928, cache: 388, filter: 3508 },
};
