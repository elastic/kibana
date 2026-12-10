/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildOwnershipServiceFilterOptions } from './service_filter_options';

describe('buildOwnershipServiceFilterOptions', () => {
  it('lists ownership services with state and optional counts, skips dismissed and no_record', () => {
    const options = buildOwnershipServiceFilterOptions(
      [
        { id: 'a', name: 'checkout', status: 'accepted' },
        { id: 'b', name: 'indexer', status: 'suggested' },
        {
          id: 'c',
          name: 'seen',
          status: 'suggested',
          seen_in_data: { last_seen: '2026-01-01', signals: [] },
        },
        { id: 'd', name: 'gone', status: 'dismissed' },
        { id: 'e', name: 'ghost', status: 'suggested', no_record: true },
      ],
      new Map([
        ['checkout', 5],
        ['seen', 1],
      ])
    );

    expect(options).toEqual([
      { value: 'checkout', label: 'checkout', group: 'confirmed', count: 5 },
      { value: 'indexer', label: 'indexer', group: 'suggested', count: 0 },
      { value: 'seen', label: 'seen', group: 'known', count: 1 },
    ]);
  });

  it('omits counts when none are given', () => {
    expect(
      buildOwnershipServiceFilterOptions([{ id: 'a', name: 'checkout', status: 'accepted' }])
    ).toEqual([{ value: 'checkout', label: 'checkout', group: 'confirmed' }]);
  });
});
