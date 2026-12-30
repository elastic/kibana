/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { buildDecisionRequest } from './decision_input';
import { buildPlan } from './plan';
import { nearestAttackShare, nearestPairRanking, priorLinesOf, priorsOf } from './prior_verdicts';
import { attackRecord } from './test_helpers';

const recordOf = (
  id: string,
  truth: CorpusRecord['truth'],
  overrides: Partial<CorpusRecord> = {}
): CorpusRecord =>
  attackRecord({
    id,
    scenarioId: `scenario-${id}`,
    truth,
    split: 'dev',
    alert: {
      'event.action': `action-${truth}`,
      'event.category': 'authentication',
      'user.name': `name-${id}`,
      'kibana.alert.risk_score': 47,
    },
    ...overrides,
  });

const pool = (): CorpusRecord[] => [
  ...Array.from({ length: 8 }, (_, at) => recordOf(`h${at}`, 'benign')),
  ...Array.from({ length: 8 }, (_, at) => recordOf(`a${at}`, 'attack')),
];

const target = recordOf('target', 'attack', { scenarioId: 'scenario-target' });

describe('prior verdicts', () => {
  it('never offers the alert itself, its scenario, its twin family or its variants', () => {
    const twin = recordOf('twin', 'benign', {
      scenarioId: 'scenario-twin',
      variant: { kind: 'lookalike', baseScenarioId: 'scenario-target', changedIndicators: [] },
    });
    const sibling = recordOf('sibling', 'benign', {
      scenarioId: 'scenario-sibling',
      variant: { kind: 'lookalike', baseScenarioId: 'scenario-target', changedIndicators: [] },
    });
    const sameScenario = recordOf('same', 'benign', { scenarioId: 'scenario-target' });
    const ids = priorsOf(target, [...pool(), target, twin, sibling, sameScenario], 'both').map(
      ({ id }) => id
    );
    ['target', 'twin', 'sibling', 'same'].forEach((id) => expect(ids).not.toContain(id));
    expect(ids).toHaveLength(6);
  });

  it('leaves out records that share the base scenario of a variant alert', () => {
    const variant = recordOf('variant', 'benign', {
      scenarioId: 'scenario-variant',
      variant: { kind: 'lookalike', baseScenarioId: 'scenario-base', changedIndicators: [] },
    });
    const sibling = recordOf('sibling', 'benign', {
      scenarioId: 'scenario-sibling',
      variant: { kind: 'lookalike', baseScenarioId: 'scenario-base', changedIndicators: [] },
    });
    const ids = priorsOf(variant, [sibling], 'both').map(({ id }) => id);
    expect(ids).not.toContain('sibling');
  });

  it('uses only dev records of the same rule', () => {
    const test = recordOf('t1', 'benign', { split: 'test' });
    const otherRule = recordOf('r1', 'benign', { rule: { ...target.rule, uuid: 'rule-other' } });
    const middle = recordOf('m1', 'expected_middle');
    const ids = priorsOf(target, [test, otherRule, middle], 'both').map(({ id }) => id);
    expect(ids).toEqual([]);
  });

  it('draws from other rules of the same kind only when pooled by kind', () => {
    const otherRule = { ...target.rule, uuid: 'rule-other' };
    const sameKind = recordOf('k1', 'benign', { rule: otherRule });
    const otherKind = recordOf('k2', 'benign', { rule: otherRule, kind: 'aws' });
    const corpus = [sameKind, otherKind];
    expect(priorsOf(target, corpus, 'routine_kind').map(({ id }) => id)).toEqual(['k1']);
    expect(priorsOf(target, corpus, 'routine')).toEqual([]);
    expect(priorsOf(target, [recordOf('d', 'benign', { split: 'test' })], 'both_kind')).toEqual([]);
  });

  it('shows only harmless verdicts for routine and a mix for both', () => {
    const routine = priorsOf(target, pool(), 'routine');
    expect(routine).toHaveLength(5);
    expect(routine.every(({ verdict }) => verdict === 'false_positive')).toBe(true);
    const both = priorsOf(target, pool(), 'both').map(({ verdict }) => verdict);
    expect(both.filter((v) => v === 'true_positive')).toHaveLength(3);
    expect(both.filter((v) => v === 'false_positive')).toHaveLength(3);
  });

  it('keeps the same lines for shuffled but never the true labels', () => {
    const both = priorsOf(target, pool(), 'both');
    const shuffled = priorsOf(target, pool(), 'shuffled');
    expect(shuffled.map(({ id }) => id)).toEqual(both.map(({ id }) => id));
    expect(shuffled.map(({ verdict }) => verdict).sort()).toEqual(
      both.map(({ verdict }) => verdict).sort()
    );
    expect(shuffled.map(({ verdict }) => verdict)).not.toEqual(both.map(({ verdict }) => verdict));
  });

  it('changes the labels of every alert in shuffled, not just most', () => {
    const rows = Array.from({ length: 40 }, (_, at) =>
      recordOf(`x${at}`, 'attack', { scenarioId: `scenario-x${at}` })
    );
    rows.forEach((row) => {
      const labelsOf = (setting: 'both' | 'shuffled') =>
        priorsOf(row, pool(), setting).map(({ verdict }) => verdict);
      expect(labelsOf('shuffled')).not.toEqual(labelsOf('both'));
    });
  });

  it('gives the same lines every time', () => {
    expect(priorLinesOf(target, pool(), 'both')).toEqual(priorLinesOf(target, pool(), 'both'));
  });

  it('does not group lines by label', () => {
    const orders = pool()
      .slice(0, 8)
      .map((row) =>
        priorsOf(row, pool(), 'both')
          .map(({ verdict }) => verdict[0])
          .join('')
      );
    expect(new Set(orders).size).toBeGreaterThan(1);
    expect(orders.some((order) => order !== 'ffftttt'.slice(0, 6) && order !== 'tttfff')).toBe(
      true
    );
  });

  it('shows no names, identifiers or kibana fields in the lines', () => {
    const text = priorLinesOf(target, pool(), 'both')
      .map(([, line]) => line)
      .join('\n');
    expect(text).toContain('event.action=');
    expect(text).not.toContain('user.name');
    expect(text).not.toContain('kibana.');
  });

  it('puts the prior lines after the alert fields in the request only when given', () => {
    const base = { fields: 'analysis', redact: false, context: 'name' } as const;
    expect(buildDecisionRequest([target], base).input).not.toContain('prior_verdict_');
    const priorLines = new Map([[target.id, priorLinesOf(target, pool(), 'both')]]);
    expect(buildDecisionRequest([target], { ...base, priorLines }).input).toContain(
      'prior_verdict_1'
    );
  });

  it('gives each priors setting its own variant key and the same call count', () => {
    const plan = buildPlan([...pool(), target], {
      target: 'decision',
      split: 'dev',
      includeMiddle: false,
      seed: 's',
      batchSize: 1,
      repeats: 1,
      fields: ['analysis'],
      contexts: ['name'],
      redact: [false],
      arms: ['alert_only'],
      esql: [false],
      priors: ['routine', 'both'],
    });
    expect(plan.variants.map((v) => v.variantKey)).toEqual([
      'decision|fields=analysis|context=name|redact=off|priors=routine|batch=1',
      'decision|fields=analysis|context=name|redact=off|priors=both|batch=1',
    ]);
    expect(plan.requests).toHaveLength(34);
  });

  it('scores an attack above its twin when its nearest records are attacks', () => {
    const shown = (action: string): Record<string, unknown> => ({
      'event.action': action,
      'event.category': 'authentication',
      'event.outcome': action,
    });
    const attack = recordOf('att', 'attack', { scenarioId: 'scenario-att', alert: shown('grant') });
    const twin = recordOf('tw', 'benign', {
      scenarioId: 'scenario-tw',
      alert: shown('login'),
      variant: { kind: 'lookalike', baseScenarioId: 'scenario-att', changedIndicators: [] },
    });
    const crowd = [
      ...Array.from({ length: 6 }, (_, at) =>
        recordOf(`ca${at}`, 'attack', { alert: shown('grant') })
      ),
      ...Array.from({ length: 6 }, (_, at) =>
        recordOf(`ch${at}`, 'benign', { alert: shown('login') })
      ),
    ];
    const corpus = [attack, twin, ...crowd];
    expect(nearestAttackShare(attack, corpus)).toBe(1);
    expect(nearestAttackShare(twin, corpus)).toBe(0);
    expect(nearestPairRanking(corpus, 'dev')).toEqual({ pairs: 1, accuracy: 1 });
  });
});
