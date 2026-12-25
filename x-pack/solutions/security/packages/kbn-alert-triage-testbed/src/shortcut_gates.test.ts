/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { checkShortcutGates } from './report';
import type { CorpusRecord } from './schema';
import {
  corpusGiveaways,
  corpusPresenceGiveaways,
  crudePairRanking,
  crudeScore,
  familyRecords,
  rulePresenceGaps,
  ungatedKinds,
} from './shortcut_gates';
import { attackRecord, twinRecord } from './test_helpers';

const many = (count: number, make: (index: number) => CorpusRecord): CorpusRecord[] =>
  Array.from({ length: count }, (_unused, index) => make(index));

const withAlert = (
  base: CorpusRecord,
  index: number,
  alert: Record<string, unknown>
): CorpusRecord => ({
  ...base,
  id: `${base.id}-${index}`,
  scenarioId: `${base.scenarioId}-${index}`,
  alert,
});

describe('exact-value and presence gates', () => {
  it('flags an exact value that only attacks carry', () => {
    const corpus = [
      ...many(20, (i) => withAlert(attackRecord(), i, { 'user.id': 'AIDAFIXED', 'a.b': i })),
      ...many(20, (i) => withAlert(twinRecord(), i, { 'user.id': `id-${i}`, 'a.b': i })),
    ];
    expect(corpusGiveaways(corpus).map((item) => item.value)).toContain('"AIDAFIXED"');
    expect(checkShortcutGates(corpus).find((gate) => gate.id === 'G1')?.pass).toBe(false);
  });

  it('counts a scenario once however often it recurs, so repeats cannot turn a value into a giveaway', () => {
    const repeated = (copies: number): CorpusRecord[] =>
      many(copies, (at) => ({
        ...withAlert(attackRecord(), 0, { 'user.id': 'AIDAFIXED', 'a.b': at }),
        id: `repeat-${at}`,
        occurrence: { index: at, total: copies },
      }));
    const background = many(30, (i) =>
      withAlert(twinRecord(), i, { 'user.id': `id-${i}`, 'a.b': i })
    );
    const gate = (copies: number) =>
      checkShortcutGates([...repeated(copies), ...background]).find((entry) => entry.id === 'G1');
    expect(gate(12)?.pass).toBe(true);
    expect(
      checkShortcutGates([
        ...many(12, (i) => withAlert(attackRecord(), i, { 'user.id': 'AIDAFIXED', 'a.b': i })),
        ...background,
      ]).find((entry) => entry.id === 'G1')?.pass
    ).toBe(false);
  });

  it('flags a field that is present for attacks and absent for benign alerts', () => {
    const corpus = [
      ...many(20, (i) => withAlert(attackRecord(), i, { 'user.name': `u${i}`, 'event.id': i })),
      ...many(20, (i) => withAlert(twinRecord(), i, { 'user.name': `u${i}` })),
    ];
    expect(corpusPresenceGiveaways(corpus).map((item) => item.field)).toContain('event.id');
    expect(checkShortcutGates(corpus).find((gate) => gate.id === 'G2')?.pass).toBe(false);
  });

  it('does not count expected_middle records, so a labelled-middle stratum cannot trip the gate', () => {
    const corpus = [
      ...many(20, (i) =>
        withAlert(attackRecord({ truth: 'expected_middle' }), i, { 'user.name': `u${i}`, 'x.y': 1 })
      ),
      ...many(20, (i) => withAlert(attackRecord(), i, { 'user.name': `u${i}` })),
      ...many(20, (i) => withAlert(twinRecord(), i, { 'user.name': `u${i}` })),
    ];
    expect(corpusPresenceGiveaways(corpus)).toEqual([]);
  });

  it('passes when a value leans toward a label without deciding it', () => {
    const agent = (value: string) => ({ 'user_agent.original': value });
    const corpus = [
      ...many(7, (i) => withAlert(attackRecord(), i, agent('curl'))),
      ...many(3, (i) => withAlert(twinRecord(), i, agent('curl'))),
      ...many(5, (i) => withAlert(attackRecord(), i + 100, agent('aws-cli'))),
      ...many(25, (i) => withAlert(twinRecord(), i + 100, agent('aws-cli'))),
    ];
    expect(corpusGiveaways(corpus)).toEqual([]);
    expect(corpusPresenceGiveaways(corpus)).toEqual([]);
  });
});

describe('alert context fields', () => {
  const MANAGED = 'kibana.alert.context.source_ip.managed';

  it('are gated, since a filter is shown them and a flag that names the label would pass unseen', () => {
    const corpus = [
      ...many(20, (i) => withAlert(attackRecord(), i, { 'user.name': `u${i}`, [MANAGED]: false })),
      ...many(20, (i) => withAlert(twinRecord(), i, { 'user.name': `u${i}`, [MANAGED]: true })),
    ];
    expect(corpusGiveaways(corpus).map((item) => item.field)).toContain(MANAGED);
    expect(checkShortcutGates(corpus).find((gate) => gate.id === 'G1')?.pass).toBe(false);
  });

  it('still leave other kibana fields ungated', () => {
    const corpus = [
      ...many(20, (i) =>
        withAlert(attackRecord(), i, { 'user.name': `u${i}`, 'kibana.alert.severity': 'high' })
      ),
      ...many(20, (i) =>
        withAlert(twinRecord(), i, { 'user.name': `u${i}`, 'kibana.alert.severity': 'low' })
      ),
    ];
    expect(corpusGiveaways(corpus)).toEqual([]);
  });
});

describe('kinds with one label', () => {
  it('are not gated, because every value of a single-label kind trivially names that label', () => {
    const corpus = [
      ...many(20, (i) => withAlert(attackRecord({ kind: 'process' }), i, { 'host.os': 'win' })),
      ...many(20, (i) => withAlert(attackRecord(), i, { 'user.name': `u${i}` })),
      ...many(20, (i) => withAlert(twinRecord(), i, { 'user.name': `u${i}` })),
    ];
    expect(ungatedKinds(corpus)).toEqual(['process']);
    expect(corpusGiveaways(corpus)).toEqual([]);
  });
});

describe('familyRecords', () => {
  it('returns the family together with the attacks on the rules it touches', () => {
    const attack = attackRecord();
    const otherRuleAttack = attackRecord({
      id: 'other',
      rule: { ...attackRecord().rule, uuid: 'rule-2' },
    });
    const twin = twinRecord();
    const other = twinRecord({
      id: 'lookalike',
      variant: { ...twinRecord().variant, kind: 'lookalike' },
    });
    const ids = familyRecords([attack, otherRuleAttack, twin, other], 'routine_admin').map(
      (record) => record.id
    );
    expect(ids).toEqual(['twin-1', 'attack-1']);
  });
});

describe('checkShortcutGates with a family slice', () => {
  const corpus = [
    ...many(20, (i) =>
      withAlert(attackRecord(), i, { 'okta.country': i < 12 ? 'RO' : 'US', 'a.b': i })
    ),
    ...many(20, (i) => withAlert(twinRecord(), i, { 'okta.country': 'US', 'a.b': i })),
    ...many(20, (i) =>
      withAlert(
        twinRecord({ variant: { ...twinRecord().variant, kind: 'benign_but_alarming' } }),
        i + 50,
        { 'okta.country': 'RO', 'a.b': i }
      )
    ),
  ];

  it('judges exact values on the whole corpus, where an unusual country also appears on benign alerts', () => {
    const slice = familyRecords(corpus, 'routine_admin');
    expect(corpusGiveaways(slice).length).toBeGreaterThan(0);
    expect(checkShortcutGates(corpus, slice).find((gate) => gate.id === 'G1')?.pass).toBe(true);
  });
});

describe('crude indicator score', () => {
  const okta = (alert: Record<string, unknown>, overrides: Partial<CorpusRecord> = {}) =>
    attackRecord({ alert, ...overrides });

  it('adds one point per indicator the product treats as suspicious', () => {
    expect(crudeScore(okta({}))).toBe(0);
    expect(
      crudeScore(
        okta({
          'okta.security_context.is_proxy': true,
          'okta.client.geographical_context.country': 'RU',
          'user_agent.original': 'python-requests/2.31',
        })
      )
    ).toBe(3);
  });

  it('ranks the attack above its twin, with ties worth half', () => {
    const attack = okta({ 'okta.security_context.is_proxy': true });
    const twin = twinRecord({ alert: { 'okta.security_context.is_proxy': false } });
    const tied = twinRecord({
      id: 'twin-2',
      scenarioId: 'scenario-twin-2',
      alert: { 'okta.security_context.is_proxy': true },
    });
    const [ranking] = crudePairRanking([attack, twin, tied], 'test');
    expect(ranking).toEqual({ kind: 'okta', pairs: 2, accuracy: 0.75 });
  });
});

describe('presence within a rule', () => {
  const inRule = (record: CorpusRecord, uuid: string): CorpusRecord => ({
    ...record,
    rule: { ...record.rule, uuid },
  });

  it('does not flag a rule-specific field that every record of its rule carries, though other rules lack it', () => {
    const corpus = [
      ...many(4, (i) =>
        inRule(withAlert(attackRecord(), i, { 'user.name': `u${i}`, 'rule.only': 1 }), 'rule-a')
      ),
      ...many(36, (i) =>
        inRule(withAlert(twinRecord(), i, { 'user.name': `u${i}`, 'rule.only': 1 }), 'rule-a')
      ),
      ...many(20, (i) =>
        inRule(withAlert(attackRecord(), 100 + i, { 'user.name': `u${i}` }), 'rule-b')
      ),
      ...many(20, (i) =>
        inRule(withAlert(twinRecord(), 100 + i, { 'user.name': `u${i}` }), 'rule-b')
      ),
    ];
    expect(corpusPresenceGiveaways(corpus).map((item) => item.field)).toContain('rule.only');
    expect(rulePresenceGaps(corpus)).toEqual([]);
    expect(checkShortcutGates(corpus).find((gate) => gate.id === 'G2r')?.pass).toBe(true);
  });

  it('flags a field that one label carries inside a single rule', () => {
    const corpus = [
      ...many(20, (i) =>
        inRule(withAlert(attackRecord(), i, { 'user.name': `u${i}`, 'event.id': i }), 'rule-a')
      ),
      ...many(20, (i) => inRule(withAlert(twinRecord(), i, { 'user.name': `u${i}` }), 'rule-a')),
    ];
    expect(rulePresenceGaps(corpus).map((item) => item.field)).toContain('event.id');
    expect(checkShortcutGates(corpus).find((gate) => gate.id === 'G2r')?.pass).toBe(false);
  });
});
