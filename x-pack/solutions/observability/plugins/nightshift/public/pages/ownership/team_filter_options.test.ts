/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildOwnershipTeamFilterOptions } from './team_filter_options';

const teams = [
  { slug: 'sre', name: 'SRE', status: 'accepted' as const },
  { slug: 'found', name: 'Found', status: 'suggested' as const },
  { slug: 'gone', name: 'Gone', status: 'dismissed' as const },
];

describe('buildOwnershipTeamFilterOptions', () => {
  it('lists every non-dismissed team with its state, and the pinned No team row', () => {
    expect(
      buildOwnershipTeamFilterOptions({
        teams,
        counts: new Map([['sre', 2]]),
        noTeam: { label: 'No team', count: 1 },
      })
    ).toEqual([
      { value: 'none', label: 'No team', count: 1, pinned: true },
      { value: 'sre', label: 'SRE', group: 'confirmed', count: 2 },
      { value: 'found', label: 'Found', group: 'suggested', count: 0 },
    ]);
  });

  it('drops teams only counts mention, but keeps a picked unknown team', () => {
    const options = buildOwnershipTeamFilterOptions({
      teams,
      counts: new Map([['ghost', 5]]),
      selected: ['old-link'],
    });
    expect(options.map(({ value }) => value)).toEqual(['sre', 'found', 'old-link']);
  });

  it('can list count-only teams for screens that have not moved to records', () => {
    const options = buildOwnershipTeamFilterOptions({ teams, countOnly: ['ghost'] });
    expect(options.map(({ value }) => value)).toContain('ghost');
  });
});
