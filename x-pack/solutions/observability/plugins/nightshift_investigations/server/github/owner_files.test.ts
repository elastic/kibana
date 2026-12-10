/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ownerFromFile, parseOwnersFile } from './owner_files';

describe('parseOwnersFile', () => {
  it('names the team from team:, not from the service name beside it', () => {
    const ref = parseOwnersFile(
      ['name: fraud-detection', 'team: risk', 'slack: "#astroshop-risk"'].join('\n'),
      { repo: 'ai-sre-astroshop-fraud-detection' }
    );
    expect(ref).toMatchObject({ name: 'risk', slack: '#astroshop-risk' });
  });

  it('keeps a bare name as the service, never the team, when it is the repo or service name', () => {
    expect(
      parseOwnersFile('name: fraud-detection\nowner: "@elastic/risk"', { repo: 'x' })
    ).toMatchObject({ name: 'risk', slug: 'risk' });
    expect(parseOwnersFile('name: fraud-detection', { repo: 'fraud-detection' })).toBeUndefined();
    expect(parseOwnersFile('name: Risk', { repo: 'fraud-detection' })?.name).toBe('Risk');
  });

  it('reads nested owner objects, contacts and lists', () => {
    const ref = parseOwnersFile(
      [
        'service: payments-api',
        'owner:',
        '  team: Payments',
        '  slack: "#payments"',
        'contacts:',
        '  email: payments@example.com',
        '  pagerduty: PABC123',
      ].join('\n')
    );
    expect(ref).toEqual({
      name: 'Payments',
      slack: '#payments',
      email: 'payments@example.com',
      pagerduty: 'PABC123',
      service: 'payments-api',
    });
    expect(parseOwnersFile('owners:\n  - "@elastic/platform"\n  - "@elastic/sre"')).toMatchObject({
      name: 'platform',
      slug: 'platform',
    });
    expect(parseOwnersFile('teams:\n  - team: Billing')).toMatchObject({ name: 'Billing' });
  });
});

describe('ownerFromFile', () => {
  it('reads CODEOWNERS.md and the most-owning team when there is no * line', () => {
    const body =
      '# owners\n/api/ @elastic/risk\n/web/ @elastic/risk @elastic/web\n/docs/ @elastic/web';
    expect(ownerFromFile('CODEOWNERS.md', body)).toEqual({ name: 'risk', slug: 'risk' });
  });

  it('prefers the * line', () => {
    expect(ownerFromFile('CODEOWNERS', '/api/ @elastic/web\n* @elastic/risk')).toEqual({
      name: 'risk',
      slug: 'risk',
    });
  });
});
