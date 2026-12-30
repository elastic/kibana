/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { allocateBudget, sweepBudgetOf } from './budget_allocation';
import { unitOf } from './replay_rng';
import type { Arrival, QueueKind, ReplayTruth } from './replay_types';

export type Verdict = 'true_positive' | 'false_positive' | 'inconclusive';
export type VerdictSource = 'model' | 'filter' | 'cache';

export interface ModelRates {
  attack: { true_positive: number; false_positive: number };
  benign: { true_positive: number; false_positive: number };
}

export interface CacheConfig {
  kinds: readonly QueueKind[];
  minAgreeingVerdicts: number;
  reuse: readonly Verdict[];
}

export interface WorkerConfig {
  seed: string;
  budgetPerHour: number;
  intervalMinutes: number;
  durationMinutes: number;
  drainSweeps: number;
  executionWindowMinutes: number;
  maxBatches: number;
  severityFirst: boolean;
  filter: boolean;
  filterKinds: readonly QueueKind[];
  cache?: CacheConfig;
  model: ModelRates;
}

export interface Decision {
  verdict: Verdict;
  source: VerdictSource;
  atMs: number;
}

export interface SimulationResult {
  arrivals: readonly Arrival[];
  decisions: ReadonlyMap<string, Decision>;
  modelCalls: number;
  sweeps: number;
  costUnits: number;
  config: WorkerConfig;
}

const MINUTE_MS = 60 * 1000;

const visibleAtMs = (alert: Arrival, windowMinutes: number): number =>
  Math.ceil(alert.atMs / (windowMinutes * MINUTE_MS)) * windowMinutes * MINUTE_MS;

const modelVerdictOf = (alert: Arrival, rates: ModelRates, seed: string): Verdict => {
  const { true_positive: tp, false_positive: fp } =
    alert.truth === 'attack' ? rates.attack : rates.benign;
  const roll = unitOf(`${seed}:model:${alert.id}`);
  if (roll < tp) return 'true_positive';
  if (roll < tp + fp) return 'false_positive';
  return 'inconclusive';
};

const correctVerdict = (truth: ReplayTruth): Verdict =>
  truth === 'attack' ? 'true_positive' : 'false_positive';

const cacheVerdictOf = (
  alert: Arrival,
  cache: CacheConfig,
  history: ReadonlyMap<string, Verdict[]>
): Verdict | undefined => {
  const prior = history.get(alert.keyId) ?? [];
  const [first] = prior;
  const agrees =
    first !== undefined &&
    cache.reuse.includes(first) &&
    prior.length >= cache.minAgreeingVerdicts &&
    prior.every((verdict) => verdict === first);
  return cache.kinds.includes(alert.kind) && agrees ? first : undefined;
};

export const simulateWorker = (
  arrivals: readonly Arrival[],
  config: WorkerConfig
): SimulationResult => {
  const decisions = new Map<string, Decision>();
  const history = new Map<string, Verdict[]>();
  const sweepBudget = sweepBudgetOf(config.budgetPerHour, config.intervalMinutes);
  const sweeps = Math.ceil(config.durationMinutes / config.intervalMinutes) + config.drainSweeps;
  const sorted = [...arrivals].sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));
  let modelCalls = 0;
  let costUnits = 0;

  for (let sweep = 1; sweep <= sweeps; sweep++) {
    const at = sweep * config.intervalMinutes * MINUTE_MS;
    const decide = (alert: Arrival, verdict: Verdict, source: VerdictSource): void => {
      decisions.set(alert.id, { verdict, source, atMs: at });
    };
    const pending = sorted.filter(
      (alert) => visibleAtMs(alert, config.executionWindowMinutes) <= at && !decisions.has(alert.id)
    );

    if (config.filter) {
      for (const alert of pending) {
        if (alert.lane === 'benign' && config.filterKinds.includes(alert.kind)) {
          decide(alert, 'false_positive', 'filter');
        }
      }
    }
    const afterFilter = pending.filter((alert) => !decisions.has(alert.id));
    const { cache } = config;
    if (cache) {
      for (const alert of afterFilter) {
        const verdict = cacheVerdictOf(alert, cache, history);
        if (verdict) decide(alert, verdict, 'cache');
      }
    }
    const open = afterFilter.filter((alert) => !decisions.has(alert.id));
    const allocation = allocateBudget({
      alerts: open,
      budget: sweepBudget,
      maxBatches: config.maxBatches,
      severityFirst: config.severityFirst,
    });
    modelCalls += allocation.batches.length;
    costUnits += allocation.cost;
    for (const batch of allocation.batches) {
      for (const alert of batch.alerts) {
        const verdict = modelVerdictOf(alert, config.model, config.seed);
        decide(alert, verdict, 'model');
        history.set(alert.keyId, [...(history.get(alert.keyId) ?? []), verdict]);
      }
    }
  }
  return { arrivals, decisions, modelCalls, sweeps, costUnits, config };
};

export { correctVerdict };
