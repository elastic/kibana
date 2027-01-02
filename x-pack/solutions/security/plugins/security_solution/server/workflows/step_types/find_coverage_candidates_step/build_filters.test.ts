/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  installableByIds,
  installableFilter,
  installedByIds,
  installedFilter,
} from './build_filters';
import { toSearchTerms } from './score_rules';

const terms = toSearchTerms({
  techniques: ['T1021.002'],
  phrases: ['group policies'],
  word: 'SMB',
});

describe('installedFilter', () => {
  it('matches a search word anywhere a rule names it, in the cases rule text uses', () => {
    expect(installedFilter(terms).split(' OR alert.attributes.')).toEqual([
      'alert.attributes.name: (*group* OR *polic* OR *smb*)',
      'params.description: (*group* OR *GROUP* OR *Group* OR *polic* OR *POLIC* OR *Polic* OR *smb* OR *SMB* OR *Smb*)',
      'params.query: (*group* OR *GROUP* OR *Group* OR *polic* OR *POLIC* OR *Polic* OR *smb* OR *SMB* OR *Smb*)',
      'params.index: (*group* OR *polic* OR *smb*)',
      'params.relatedIntegrations.package: (*group* OR *polic* OR *smb*)',
      'params.threat.technique.id: ("T1021")',
      'params.threat.technique.subtechnique.id: ("T1021.002")',
    ]);
  });

  it('keeps the part of a short stem that the original word contains', () => {
    expect(installedFilter(toSearchTerms({ word: 'copies' }))).toContain(
      'alert.attributes.name: (*cop*)'
    );
  });

  it('puts an ATLAS technique in the technique clause', () => {
    expect(installedFilter(toSearchTerms({ techniques: ['AML.T0051.000'] }))).toBe(
      'alert.attributes.params.threat.technique.id: ("AML.T0051") OR ' +
        'alert.attributes.params.threat.technique.subtechnique.id: ("AML.T0051.000")'
    );
  });

  it('leaves out the word clauses for a gap with only a technique', () => {
    expect(installedFilter(toSearchTerms({ techniques: ['T1059'] }))).toBe(
      'alert.attributes.params.threat.technique.id: ("T1059")'
    );
  });
});

describe('installableFilter', () => {
  it('matches text case-insensitively and skips the query, which is not searchable', () => {
    const filter = installableFilter(terms);
    expect(filter).toContain('security-rule.description: (*group* OR *polic* OR *smb*)');
    expect(filter).toContain(
      'security-rule.related_integrations.package: (*group* OR *polic* OR *smb*)'
    );
    expect(filter).toContain('security-rule.threat.technique.subtechnique.id: ("T1021.002")');
    expect(filter).not.toContain('query');
  });
});

describe('by ids', () => {
  it('quotes each rule id', () => {
    expect(installedByIds(['a', 'b"c'])).toBe('alert.attributes.params.ruleId: ("a" OR "b\\"c")');
    expect(installableByIds(['a'])).toBe('security-rule.rule_id: ("a")');
  });
});
