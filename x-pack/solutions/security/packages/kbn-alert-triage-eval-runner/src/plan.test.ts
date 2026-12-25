/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { batchesOf, buildPlan, sampleOf, selectRecords } from './plan';
import type { PlanOptions } from './plan';
import { attackRecord } from './test_helpers';

const options: PlanOptions = {
  target: 'decision',
  split: 'test',
  includeMiddle: false,
  seed: 's',
  batchSize: 1,
  repeats: 1,
  fields: ['analysis'],
  contexts: ['name'],
  redact: [false],
  arms: ['alert_only'],
  esql: [false],
};

const rec = (id: string, overrides: Partial<CorpusRecord> = {}, rule = 'rule-1'): CorpusRecord => {
  const seed = attackRecord();
  return { ...seed, id, rule: { ...seed.rule, uuid: rule }, ...overrides };
};

describe('sampleOf', () => {
  const pool = [
    ...Array.from({ length: 30 }, (_, at) => rec(`atk-${at}`, {}, `rule-${at % 6}`)),
    ...Array.from({ length: 30 }, (_, at) =>
      rec(`ben-${at}`, { truth: 'benign' }, `rule-${at % 6}`)
    ),
  ];

  it('balances the labels instead of taking the first records in file order', () => {
    const picked = sampleOf(pool, 10, 's');
    expect(picked.filter((r) => r.truth === 'attack')).toHaveLength(5);
    expect(picked.filter((r) => r.truth === 'benign')).toHaveLength(5);
  });

  it('is repeatable for a seed and differs for another', () => {
    const ids = (seed: string) => sampleOf(pool, 10, seed).map((r) => r.id);
    expect(ids('s')).toEqual(ids('s'));
    expect(ids('t')).not.toEqual(ids('s'));
  });

  it('returns everything when the limit exceeds the pool', () => {
    expect(sampleOf(pool, 500, 's')).toHaveLength(60);
  });
});

describe('buildPlan', () => {
  const records = [
    rec('a'),
    rec('b', { truth: 'benign' }),
    rec('c', { truth: 'expected_middle' }),
    rec('d', { split: 'dev' }),
  ];

  it('scores only the split asked for and leaves expected_middle out unless asked', () => {
    expect(selectRecords(records, options).map((r) => r.id)).toEqual(['a', 'b']);
    expect(selectRecords(records, { ...options, includeMiddle: true }).map((r) => r.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('counts one call per request per repeat per variant', () => {
    const plan = buildPlan(records, {
      ...options,
      repeats: 3,
      redact: [false, true],
    });
    expect(plan.requests).toHaveLength(4);
    expect(plan.calls).toBe(12);
    expect(plan.variants.map((v) => v.calls)).toEqual([6, 6]);
  });

  it('never mixes rules in one request', () => {
    const batches = batchesOf([rec('a'), rec('b', {}, 'rule-2'), rec('c')], 5);
    expect(batches.map((batch) => batch.map((r) => r.id))).toEqual([['a', 'c'], ['b']]);
  });

  it('gives the same request ids on every build, so a resumed run matches earlier rows', () => {
    const first = buildPlan(records, options).requests.map((r) => r.requestId);
    const second = buildPlan(records, options).requests.map((r) => r.requestId);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
  });

  it('flags requests over the endpoint token limit', () => {
    const many = Array.from({ length: 30 }, (_, at) =>
      rec(`big-${at}`, { alert: { 'user.name': 'u'.repeat(1900) } })
    );
    expect(buildPlan(many, { ...options, batchSize: 30 }).variants[0].overLimit).toBe(1);
    expect(buildPlan(many, options).variants[0].overLimit).toBe(0);
  });

  it('keeps results of different batch sizes apart by variant and request id', () => {
    const one = buildPlan(records, options);
    const five = buildPlan(records, { ...options, batchSize: 5 });
    expect(five.variants[0].variantKey).toContain('batch=5');
    expect(five.variants[0].variantKey).not.toBe(one.variants[0].variantKey);
  });

  it('plans the language-model target per arm without a questions block', () => {
    const plan = buildPlan(records, {
      ...options,
      target: 'llm',
      arms: ['alert_only', 'product'],
    });
    expect(plan.variants.map((v) => v.variantKey)).toEqual([
      'llm|arm=alert_only|esql=off|batch=1',
      'llm|arm=product|esql=off|batch=1',
    ]);
    expect(plan.requests.every((r) => r.questions === undefined)).toBe(true);
  });
});

describe('variant keys for question design', () => {
  const pool = [rec('a'), rec('b', { truth: 'benign' })];
  const keyOf = (overrides: Partial<PlanOptions>) =>
    buildPlan(pool, { ...options, ...overrides }).variants[0].variantKey;

  it('leaves the key of the default design unchanged, so earlier results stay resumable', () => {
    expect(keyOf({})).toBe('decision|fields=analysis|context=name|redact=off|batch=1');
    expect(keyOf({ definition: 'input', choiceOrder: 'attack_first', state: 'lines' })).toBe(
      keyOf({})
    );
  });

  it('gives every design change its own key', () => {
    const keys = [
      keyOf({}),
      keyOf({ definition: 'choices' }),
      keyOf({ definition: 'both' }),
      keyOf({ notEnoughEvidence: true }),
      keyOf({ choiceOrder: 'attack_last' }),
      keyOf({ state: 'json' }),
      keyOf({ extraQuestions: ['routine_admin'] }),
      keyOf({ extraQuestions: ['routine_admin', 'indicator_present'] }),
      keyOf({ verdictType: 'predicate' }),
      keyOf({ verdictType: 'score' }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('passes the design to the request and lists the extra questions to parse', () => {
    const plan = buildPlan(pool, {
      ...options,
      notEnoughEvidence: true,
      extraQuestions: ['routine_admin'],
    });
    const [request] = plan.requests;
    expect(Object.keys(request.questions ?? {})).toEqual(['alert_1', 'alert_1_routine_admin']);
    expect(request.extraQuestions).toEqual(['routine_admin']);
    expect(plan.split).toBe('test');
    expect(buildPlan(pool, { ...options, verdictType: 'score' }).requests[0].verdictType).toBe(
      'score'
    );
  });
});
