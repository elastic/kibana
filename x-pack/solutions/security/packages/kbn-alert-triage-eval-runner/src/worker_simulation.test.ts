/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { reportOf } from './replay_report';
import { arrivalOf, workerConfigOf } from './replay_test_helpers';
import { simulateWorker } from './worker_simulation';

describe('worker simulation', () => {
  it('stops at the budget: alerts beyond it get no verdict', () => {
    const arrivals = Array.from({ length: 2000 }, (_, i) => arrivalOf(`a${i}`, { atMs: i }));
    const report = reportOf(simulateWorker(arrivals, workerConfigOf({ budgetPerHour: 100 })));
    expect(report.withVerdict).toBeLessThan(2000);
    expect(report.withoutVerdict).toBe(2000 - report.withVerdict);
  });

  it('a filter benign lane removes harmless alerts from the model queue', () => {
    const arrivals = Array.from({ length: 400 }, (_, i) =>
      arrivalOf(`h${i}`, { atMs: i, lane: 'benign' })
    );
    const off = reportOf(simulateWorker(arrivals, workerConfigOf({ budgetPerHour: 100 })));
    const on = reportOf(
      simulateWorker(arrivals, workerConfigOf({ budgetPerHour: 100, filter: true }))
    );
    expect(on.bySource.filter.verdicts).toBe(400);
    expect(on.modelCalls).toBe(0);
    expect(on.withVerdict).toBeGreaterThan(off.withVerdict);
  });

  it('an attack the filter puts in the benign lane is dismissed and counted against the filter', () => {
    const arrivals = [
      arrivalOf('x1', { truth: 'attack', lane: 'benign', recordId: 'rec-1' }),
      arrivalOf('x2', { truth: 'attack', lane: 'benign', recordId: 'rec-1' }),
      arrivalOf('x3', { truth: 'attack', lane: 'attack', recordId: 'rec-2' }),
    ];
    const report = reportOf(simulateWorker(arrivals, workerConfigOf({ filter: true })));
    expect(report.bySource.filter.attacksDismissed).toBe(2);
    expect(report.distinctRecordsDismissedByFilter).toBe(1);
    expect(report.attacksFound).toBe(1);
  });

  it('only the filter kinds are filtered', () => {
    const arrivals = [arrivalOf('p1', { kind: 'process', lane: 'benign' })];
    const report = reportOf(simulateWorker(arrivals, workerConfigOf({ filter: true })));
    expect(report.bySource.filter.verdicts).toBe(0);
    expect(report.bySource.model.verdicts).toBe(1);
  });

  it('the cache reuses a verdict only after agreeing model verdicts on the same key', () => {
    const arrivals = [
      arrivalOf('k1', { keyId: 'K', atMs: 0 }),
      arrivalOf('k2', { keyId: 'K', atMs: 20 * 60 * 1000 }),
    ];
    const config = workerConfigOf({
      cache: { kinds: ['cloud'], minAgreeingVerdicts: 1, reuse: ['false_positive'] },
    });
    const report = reportOf(simulateWorker(arrivals, config));
    expect(report.bySource.cache.verdicts).toBe(1);
    expect(report.bySource.model.verdicts).toBe(1);
  });

  it('the cache does not reuse a true positive verdict', () => {
    const arrivals = [
      arrivalOf('t1', { keyId: 'T', truth: 'attack', atMs: 0 }),
      arrivalOf('t2', { keyId: 'T', truth: 'attack', atMs: 20 * 60 * 1000 }),
    ];
    const config = workerConfigOf({
      cache: { kinds: ['cloud'], minAgreeingVerdicts: 1, reuse: ['false_positive'] },
    });
    const report = reportOf(simulateWorker(arrivals, config));
    expect(report.bySource.cache.verdicts).toBe(0);
    expect(report.bySource.model.verdicts).toBe(2);
  });

  it('is deterministic for one seed', () => {
    const arrivals = Array.from({ length: 50 }, (_, i) =>
      arrivalOf(`d${i}`, { truth: i % 2 ? 'attack' : 'benign' })
    );
    const config = workerConfigOf({
      model: {
        attack: { true_positive: 0.5, false_positive: 0.3 },
        benign: { true_positive: 0.2, false_positive: 0.5 },
      },
    });
    expect(reportOf(simulateWorker(arrivals, config))).toEqual(
      reportOf(simulateWorker(arrivals, config))
    );
  });
});
