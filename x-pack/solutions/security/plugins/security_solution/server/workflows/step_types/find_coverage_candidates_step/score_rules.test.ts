/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleResponse } from '../../../../common/api/detection_engine/model/rule_schema';
import { isEmpty, scoreRules, tokenize, toSearchTerms } from './score_rules';

const rule = (
  ruleId: string,
  name: string,
  description = '',
  techniques: string[] = []
): RuleResponse =>
  ({
    rule_id: ruleId,
    name,
    description,
    type: 'query',
    query: '',
    threat: techniques.map((id) => ({
      framework: 'MITRE ATT&CK',
      tactic: { id: 'TA0001', name: 'Tactic', reference: 'r' },
      technique: [{ id, name: id, reference: 'r' }],
    })),
  }) as unknown as RuleResponse;

const filler = Array.from({ length: 40 }, (_, i) =>
  rule(`filler-${i}`, `Generic rule ${i}`, 'Detects a shell spawned by a service.')
);

describe('tokenize', () => {
  it('keeps tool names and identifiers whole', () => {
    expect(tokenize('Set GLIBC_TUNABLES; run snap-confine and vssadmin.exe!')).toEqual(
      new Set(['set', 'glibc_tunables', 'run', 'snap-confine', 'and', 'vssadmin.exe'])
    );
  });
});

describe('toSearchTerms', () => {
  it('keeps bare technique ids and adds their parents', () => {
    const terms = toSearchTerms({
      techniques: ['T1490 Inhibit System Recovery', 'T1059.003', 'nope'],
    });
    expect([...terms.techniques]).toEqual(['T1490', 'T1059.003']);
    expect([...terms.related]).toEqual(['T1490', 'T1059.003', 'T1059']);
  });

  it('drops words that say nothing about the behavior', () => {
    const terms = toSearchTerms({ phrases: ['suspicious shadow copy deletion'], word: 'vssadmin' });
    expect(terms.words).toEqual(['shadow', 'copy', 'deletion', 'vssadmin']);
    expect(terms.distinct).toEqual(['vssadmin']);
  });

  it('is empty without ids or words', () => {
    expect(isEmpty(toSearchTerms({ phrases: ['the malicious process'], techniques: [] }))).toBe(
      true
    );
  });
});

describe('scoreRules', () => {
  it('ranks the rule that names the rare words above rules that share a common word', () => {
    const rules = [
      ...filler,
      rule('target', 'Volume Shadow Copy Deleted via VssAdmin', 'vssadmin deletes shadow copies.'),
    ];
    const ranked = scoreRules(rules, toSearchTerms({ phrases: ['shadow copy'], word: 'vssadmin' }));
    expect(ranked[0].rule.rule_id).toBe('target');
  });

  it('adds the technique, and less for a parent-only match', () => {
    const exact = rule('exact', 'A', '', ['T1059.003']);
    const parent = rule('parent', 'B', '', ['T1059']);
    const other = rule('other', 'C', '', ['T1003']);
    const ranked = scoreRules([other, parent, exact], toSearchTerms({ techniques: ['T1059.003'] }));
    expect(ranked.map(({ rule: r }) => r.rule_id)).toEqual(['exact', 'parent']);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
  });

  it('counts how rare a word is across the whole corpus', () => {
    const target = rule('target', 'Nsenter Container Escape');
    const terms = toSearchTerms({ word: 'nsenter' });
    const alone = scoreRules([target], terms, [target]);
    const inCorpus = scoreRules([target], terms, [target, ...filler]);
    expect(inCorpus[0].score).toBeGreaterThan(alone[0].score);
  });

  it('leaves out rules that match nothing', () => {
    expect(scoreRules(filler, toSearchTerms({ word: 'kubectl' }))).toEqual([]);
  });
});
