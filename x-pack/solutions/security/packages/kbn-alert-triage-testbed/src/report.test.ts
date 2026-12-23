/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { checkTestCriteria, leakBound, shortcutBaselines } from './report';
import type { CorpusRecord } from './schema';
import { attackRecord, twinRecord } from './test_helpers';

describe('leakBound', () => {
  it('is 3 divided by the number of distinct scenarios', () => {
    expect(leakBound(150)).toBeCloseTo(0.02);
    expect(leakBound(100)).toBeCloseTo(0.03);
    expect(leakBound(0)).toBeUndefined();
  });
});

describe('checkTestCriteria', () => {
  const byId = (results: ReturnType<typeof checkTestCriteria>) =>
    Object.fromEntries(results.map((r) => [r.id, r.pass]));

  it('reports a small corpus as missing the scale criteria', () => {
    const results = byId(checkTestCriteria([attackRecord(), twinRecord()], true));
    expect(results['1']).toBe(false);
    expect(results['2a']).toBe(false);
    expect(results['2b']).toBe(false);
    expect(results['5']).toBe(true);
  });

  it('counts only the test split', () => {
    const results = checkTestCriteria([attackRecord({ split: 'dev' })], true);
    expect(results.find((r) => r.id === '1')?.actual).toBe('attack 0, benign 0');
  });

  it('fails the provenance floor when a label is mostly model-drafted', () => {
    const drafted = [attackRecord({ provenance: 'llm-drafted' }), twinRecord()];
    const result = checkTestCriteria(drafted, true).find((r) => r.id === '4')!;
    expect(result.pass).toBe(false);
  });

  it('fails the validation criterion when validation had errors', () => {
    expect(byId(checkTestCriteria([attackRecord()], false))['5']).toBe(false);
  });
});

describe('shortcutBaselines', () => {
  const at = (hour: string, truth: 'attack' | 'benign', n: number): CorpusRecord[] =>
    Array.from({ length: n }, (_, index) =>
      attackRecord({
        id: `${hour}-${truth}-${index}`,
        truth,
        split: 'test',
        alert: { '@timestamp': `2026-12-03T${hour}:00:00.000Z`, 'user.name': `u${index}` },
      })
    );

  it('scores a field that decides the label near 100% and one that does not near the floor', () => {
    const records = [...at('03', 'attack', 10), ...at('14', 'benign', 10)];
    const byField = Object.fromEntries(
      shortcutBaselines(records).map((entry) => [entry.field, entry.accuracy])
    );
    expect(byField['hour of @timestamp']).toBe(1);
    expect(byField['user name']).toBeLessThanOrEqual(0.5);
  });

  it('does not let copies of an earlier occurrence vote in the leave-one-out guess', () => {
    const copies = (hour: string, truth: 'attack' | 'benign'): CorpusRecord[] =>
      at(hour, truth, 6).map((record, index) => ({
        ...record,
        alert: { ...record.alert, 'user.name': 'same' },
        occurrence: { index, total: 7 },
      }));
    const records = [
      ...copies('03', 'attack'),
      ...at('03', 'attack', 1).map((record) => ({
        ...record,
        alert: { ...record.alert, 'user.name': 'same' },
      })),
      ...at('14', 'benign', 4),
    ];
    const byField = Object.fromEntries(
      shortcutBaselines(records).map((entry) => [entry.field, entry.accuracy])
    );
    expect(byField['user name']).toBeCloseTo(0.8);
  });

  it('catches a label that is given away by which fields exist, not by their values', () => {
    const bare = (n: number): CorpusRecord[] =>
      Array.from({ length: n }, (_, index) =>
        attackRecord({
          id: `bare-${index}`,
          truth: 'attack',
          split: 'test',
          alert: {
            '@timestamp': `2026-12-03T${10 + (index % 5)}:00:00.000Z`,
            'rule.name': 'r',
            'rule.id': 'x',
          },
        })
      );
    const full = at('11', 'benign', 10);
    const byField = Object.fromEntries(
      shortcutBaselines([...bare(10), ...full]).map((entry) => [entry.field, entry.accuracy])
    );
    expect(byField['which actor fields are present']).toBe(1);
    expect(byField['number of alert fields']).toBe(1);
    expect(byField['set of alert field names']).toBe(1);
  });

  it('does not count a record against its own label, so a unique value earns nothing', () => {
    const records = [...at('03', 'attack', 1), ...at('14', 'benign', 1)];
    const hour = shortcutBaselines(records).find((entry) => entry.field === 'hour of @timestamp');
    expect(hour?.accuracy).toBeLessThanOrEqual(0.5);
  });

  it('ignores the dev split', () => {
    const records = [...at('03', 'attack', 4), ...at('14', 'benign', 4)].map((record) => ({
      ...record,
      split: 'dev' as const,
    }));
    expect(shortcutBaselines(records).every((entry) => entry.values === 0)).toBe(true);
  });
});
