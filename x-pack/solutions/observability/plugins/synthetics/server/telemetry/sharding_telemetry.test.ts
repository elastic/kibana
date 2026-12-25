/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SNAPSHOT_INTERVAL_MS,
  classifyShardingError,
  countNewlyRecoveryEligible,
  diffHealthyAgents,
  getRebalanceReason,
  isSnapshotDue,
  summarizeDistribution,
} from './sharding_telemetry';

describe('diffHealthyAgents', () => {
  const prior = { 'ap:a': 1, 'ap:b': 1, 'other:x': 1 };

  it('reports evicted and recovered agents for the policy only', () => {
    expect(
      diffHealthyAgents({
        priorHealthySince: prior,
        agentPolicyId: 'ap',
        healthyAgentIds: ['a', 'c'],
      })
    ).toEqual({ evicted: 1, recovered: 1 });
  });

  it('reports nothing the first time a policy is seen', () => {
    expect(
      diffHealthyAgents({
        priorHealthySince: {},
        agentPolicyId: 'ap',
        healthyAgentIds: ['a', 'b'],
      })
    ).toEqual({ evicted: 0, recovered: 0 });
  });
});

describe('countNewlyRecoveryEligible', () => {
  it('counts agents whose healthy streak crossed stabilityMs since priorRunAt', () => {
    expect(
      countNewlyRecoveryEligible({
        priorHealthySince: { 'ap:old': 0, 'ap:newly-stable': 100, 'other:x': 100 },
        agentPolicyId: 'ap',
        recoveryAgentIds: ['old', 'newly-stable'],
        priorRunAt: 250,
        stabilityMs: 200,
      })
    ).toBe(1);
  });

  it('returns 0 when priorRunAt is missing', () => {
    expect(
      countNewlyRecoveryEligible({
        priorHealthySince: { 'ap:a': 100 },
        agentPolicyId: 'ap',
        recoveryAgentIds: ['a'],
        stabilityMs: 200,
      })
    ).toBe(0);
  });
});

describe('getRebalanceReason', () => {
  const none = {
    recovered: 0,
    newlyRecoveryEligible: 0,
    recoveredFromNoHealthyAgents: false,
    monitorsFailedOver: 0,
    monitorsMoved: 0,
    moveFailures: 0,
  };

  it.each([
    [{}, undefined],
    [{ recovered: 1 }, undefined],
    [{ newlyRecoveryEligible: 1 }, undefined],
    [{ monitorsFailedOver: 2, recovered: 1 }, 'failover'],
    [{ recovered: 1, monitorsMoved: 1 }, 'recovery'],
    [{ newlyRecoveryEligible: 1, monitorsMoved: 2 }, 'recovery'],
    [{ recoveredFromNoHealthyAgents: true }, 'recovery'],
    [{ monitorsMoved: 1 }, 'rebalance'],
    [{ moveFailures: 1 }, 'move_failed'],
  ])('%j -> %s', (over, expected) => {
    expect(getRebalanceReason({ ...none, ...over })).toBe(expected);
  });
});

describe('classifyShardingError', () => {
  it.each([
    [
      { meta: { body: { error: { type: 'circuit_breaking_exception' } } } },
      'circuit_breaking_exception',
    ],
    [{ output: { statusCode: 503 } }, 'http_503'],
    [{ statusCode: 429 }, 'http_429'],
    [{ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT 10.0.0.1' }, 'ETIMEDOUT'],
    [new TypeError('boom'), 'TypeError'],
    [{ code: 'unsafe message with spaces', name: 'Error' }, 'Error'],
    ['raw string', 'unknown'],
    [null, 'unknown'],
  ])('%j -> %s', (error, expected) => {
    expect(classifyShardingError(error)).toBe(expected);
  });
});

describe('summarizeDistribution', () => {
  it('summarizes an uneven spread', () => {
    expect(summarizeDistribution({ a: 8, b: 2, c: 2 })).toEqual({
      monitorsPerAgentMin: 2,
      monitorsPerAgentMedian: 2,
      monitorsPerAgentMax: 8,
      skewRatio: 2,
    });
  });

  it('floors the denominator at 1 when agents outnumber monitors', () => {
    expect(summarizeDistribution({ a: 1, b: 1, c: 0, d: 0, e: 0 }).skewRatio).toBe(1);
    expect(summarizeDistribution({ a: 2, b: 0, c: 0, d: 0 }).skewRatio).toBe(2);
  });

  it('averages the two middle values for an even agent count', () => {
    expect(summarizeDistribution({ a: 1, b: 2 }).monitorsPerAgentMedian).toBe(2);
  });

  it('returns zeros with no agents or no monitors', () => {
    expect(summarizeDistribution({}).skewRatio).toBe(0);
    expect(summarizeDistribution({ a: 0, b: 0 }).skewRatio).toBe(0);
  });
});

describe('isSnapshotDue', () => {
  it('is due on first run and once 24h have passed', () => {
    expect(isSnapshotDue(undefined, 1000)).toBe(true);
    expect(isSnapshotDue(1000, 1000 + SNAPSHOT_INTERVAL_MS)).toBe(true);
    expect(isSnapshotDue(1000, 1000 + SNAPSHOT_INTERVAL_MS - 1)).toBe(false);
  });
});
