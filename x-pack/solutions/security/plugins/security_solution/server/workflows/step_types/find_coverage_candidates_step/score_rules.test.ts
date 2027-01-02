/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleResponse } from '../../../../common/api/detection_engine/model/rule_schema';
import { isEmpty, scoreRules, stem, tokenize, toSearchTerms } from './score_rules';

const rule = (
  ruleId: string,
  name: string,
  description = '',
  techniques: string[] = [],
  query = ''
): RuleResponse =>
  ({
    rule_id: ruleId,
    name,
    description,
    type: 'query',
    query,
    threat: techniques.map((id) => ({
      framework: 'MITRE ATT&CK',
      tactic: { id: 'TA0001', name: 'Tactic', reference: 'r' },
      technique: [{ id, name: id, reference: 'r' }],
    })),
  }) as unknown as RuleResponse;

const filler = Array.from({ length: 40 }, (_, i) =>
  rule(`filler-${i}`, `Generic rule ${i}`, 'Detects a shell spawned by a service.')
);

describe('stem', () => {
  it.each([
    [['delete', 'deleted', 'deletes', 'deletion'], 'delet'],
    [['share', 'shares', 'shared'], 'shar'],
    [['create', 'creating', 'creation'], 'creat'],
    [['escalate', 'escalation'], 'escalat'],
    [['policy', 'policies'], 'policy'],
    [['run', 'running'], 'run'],
  ])('reduces %j to %s', (forms, expected) => {
    expect(forms.map(stem)).toEqual(forms.map(() => expected));
  });

  it('leaves short words, identifiers and words ending in ss, us or is alone', () => {
    expect(['dns', 'access', 'status', 'analysis', 'vssadmin.exe', 'T1059'].map(stem)).toEqual([
      'dns',
      'access',
      'status',
      'analysis',
      'vssadmin.exe',
      'T1059',
    ]);
  });
});

describe('tokenize', () => {
  it('keeps tool names and identifiers whole, and adds their pieces', () => {
    expect(tokenize('Set GLIBC_TUNABLES; run snap-confine and vssadmin.exe!')).toEqual(
      new Set([
        'set',
        'glibc_tunables',
        'glibc',
        'tunabl',
        'run',
        'snap-confine',
        'snap',
        'confin',
        'and',
        'vssadmin.exe',
        'vssadmin',
        'exe',
      ])
    );
  });

  it('splits camelCase words', () => {
    expect(tokenize('event.action == "CreateAccessKey"')).toEqual(
      new Set(['event', 'act', 'event.action', 'creat', 'access', 'key', 'createaccesskey'])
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

  it('takes the parent of an ATLAS sub-technique, and keeps an ATLAS technique whole', () => {
    expect([...toSearchTerms({ techniques: ['AML.T0051.000', 'AML.T0043'] }).related]).toEqual([
      'AML.T0051.000',
      'AML.T0051',
      'AML.T0043',
    ]);
  });

  it('drops words that say nothing about the behavior, and stems the rest', () => {
    const terms = toSearchTerms({
      phrases: ['suspicious shadow copy deletion', 'new access key'],
      word: 'vssadmin',
    });
    expect(terms.words).toEqual(['shadow', 'copy', 'delet', 'access', 'key', 'vssadmin']);
    expect(terms.phrases).toEqual([
      ['shadow', 'copy', 'delet'],
      ['access', 'key'],
    ]);
    expect(terms.distinct).toEqual(['vssadmin']);
  });

  it('keeps only phrases with two or more words', () => {
    expect(toSearchTerms({ phrases: ['suspicious vssadmin', 'shadow copy'] }).phrases).toEqual([
      ['shadow', 'copy'],
    ]);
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

  it('matches other forms of a word', () => {
    const target = rule('target', 'Lateral Movement via Admin Shares');
    const [match] = scoreRules([...filler, target], toSearchTerms({ phrases: ['shared admin'] }));
    expect(match.rule.rule_id).toBe('target');
  });

  it('counts a word in the query, at less weight than in the description', () => {
    const inQuery = rule('query', 'A', '', [], 'event.action: "CreateAccessKey"');
    const inDescription = rule('description', 'B', 'Creates an access key.');
    const ranked = scoreRules(
      [...filler, inQuery, inDescription],
      toSearchTerms({ phrases: ['access key'] })
    );
    expect(ranked.map(({ rule: r }) => r.rule_id)).toEqual(['description', 'query']);
  });

  it('counts a product named only in the index patterns or integrations', () => {
    const byIndex = { ...rule('index', 'Suspicious Login'), index: ['logs-okta.system-*'] };
    const byIntegration = {
      ...rule('integration', 'Suspicious Login'),
      related_integrations: [{ package: 'okta', version: '^3.0.0' }],
    } as RuleResponse;
    const ranked = scoreRules(
      [...filler, byIndex, byIntegration] as RuleResponse[],
      toSearchTerms({ word: 'Okta' })
    );
    expect(ranked.map(({ rule: r }) => r.rule_id).sort()).toEqual(['index', 'integration']);
  });

  it('keeps a match on a word nearly every rule shares', () => {
    const rules = [rule('a', 'SMB Share'), rule('b', 'SMB Session'), rule('c', 'DNS')];
    const ranked = scoreRules(rules, toSearchTerms({ phrases: ['SMB'] }));
    expect(ranked.map(({ rule: r }) => r.rule_id).sort()).toEqual(['a', 'b']);
  });

  it('adds a bonus when a rule holds every word of a phrase', () => {
    const target = rule('target', 'Admin Share Access');
    const rules = [...filler, target];
    const [together] = scoreRules(rules, toSearchTerms({ phrases: ['admin share'] }));
    const [apart] = scoreRules(rules, toSearchTerms({ phrases: ['admin', 'share'] }));
    expect(together.score - apart.score).toBeCloseTo(2);
  });

  it('leaves out rules that match nothing', () => {
    expect(scoreRules(filler, toSearchTerms({ word: 'kubectl' }))).toEqual([]);
  });
});
