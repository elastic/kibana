/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDefaultOwnerTeams } from './codeowners';

describe('parseDefaultOwnerTeams', () => {
  it('takes the teams on the default line and ignores path-specific owners', () => {
    expect(
      parseDefaultOwnerTeams(
        [
          '### Changes to roles are reviewed by security',
          'internal/roles.go @elastic/es-security',
          '/internal/kibana @elastic/kibana-core',
          '*  @elastic/serverless-core @elastic/platform # trailing note',
        ].join('\n')
      )
    ).toEqual([
      { org: 'elastic', slug: 'serverless-core' },
      { org: 'elastic', slug: 'platform' },
    ]);
  });

  it('ignores people and e-mail addresses so no name reaches the wiki', () => {
    expect(parseDefaultOwnerTeams('* @jane-doe jane@example.com @elastic/obs-team\n')).toEqual([
      { org: 'elastic', slug: 'obs-team' },
    ]);
  });

  it('reads `/*` as a default line too, and repeats once', () => {
    expect(parseDefaultOwnerTeams('/* @elastic/a\n* @elastic/a @elastic/b\n')).toEqual([
      { org: 'elastic', slug: 'a' },
      { org: 'elastic', slug: 'b' },
    ]);
  });

  it('returns nothing when no line owns everything', () => {
    expect(parseDefaultOwnerTeams('docs/ @elastic/docs\n')).toEqual([]);
    expect(parseDefaultOwnerTeams('')).toEqual([]);
  });
});
