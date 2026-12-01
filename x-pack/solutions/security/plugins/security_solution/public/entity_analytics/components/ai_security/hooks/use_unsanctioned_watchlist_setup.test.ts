/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describeUnsanctionedSources } from './use_unsanctioned_watchlist_setup';

describe('describeUnsanctionedSources', () => {
  it('names the one source', () => {
    expect(
      describeUnsanctionedSources([{ name: 'Accounts outside example.com', enabled: true }])
    ).toBe('Watchlist source: Accounts outside example.com');
  });

  it('lists several sources and leaves out disabled or unnamed ones', () => {
    expect(
      describeUnsanctionedSources([
        { name: 'Accounts outside example.com' },
        { name: 'Old rule', enabled: false },
        { name: '  ' },
        { name: 'Unapproved tools', enabled: true },
      ])
    ).toBe('Watchlist sources: Accounts outside example.com, Unapproved tools');
  });

  it('returns nothing when there is no named, enabled source', () => {
    expect(describeUnsanctionedSources(undefined)).toBeUndefined();
    expect(describeUnsanctionedSources([{ name: 'Off', enabled: false }])).toBeUndefined();
  });
});
