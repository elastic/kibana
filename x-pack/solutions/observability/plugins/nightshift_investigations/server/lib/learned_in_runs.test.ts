/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LearnedInChange } from '../../common/learned_in';
import { collectLearnedInRuns } from './learned_in_runs';

const change = (
  id: string,
  at: string,
  what: 'created' | 'updated' = 'created',
  label = id
): LearnedInChange => ({
  kind: id.startsWith('scan') ? 'scan' : 'investigation',
  id,
  label,
  at,
  change: what,
});

describe('collectLearnedInRuns', () => {
  const pages = [
    {
      learned_in_changes: [
        change('scan-1', '2026-12-01T00:00:00Z', 'created', 'GitHub scan · 1 Dec'),
      ],
    },
    {
      learned_in_changes: [
        change('scan-1', '2026-12-01T00:00:00Z', 'updated', 'GitHub scan · 1 Dec'),
        change('conv-1', '2026-12-05T00:00:00Z', 'updated', 'Checkout is slow'),
      ],
    },
    {},
  ];
  const teams = [
    {
      learned_in_changes: [
        change('scan-2', '2026-12-08T00:00:00Z', 'created', 'Rootly scan · 8 Dec'),
      ],
    },
  ];
  const services = [
    {
      learned_in_changes: [
        change('scan-1', '2026-12-01T00:00:00Z', 'created', 'GitHub scan · 1 Dec'),
      ],
    },
    {
      learned_in_changes: [
        change('conv-1', '2026-12-06T00:00:00Z', 'created', 'Checkout is slow (renamed)'),
      ],
    },
  ];

  it('lists each run once with its counts, most recent first', () => {
    const { runs, total } = collectLearnedInRuns({ pages, teams, services });

    expect(total).toBe(3);
    expect(runs.map(({ id }) => id)).toEqual(['scan-2', 'conv-1', 'scan-1']);
    expect(runs[2]).toMatchObject({
      kind: 'scan',
      // Day-only stored labels are refreshed from `at` so same-day scans stay distinct.
      label: 'GitHub scan · 1 Dec, 00:00:00',
      count: 3,
      counts: { wiki: 2, teams: 0, services: 1 },
      created: 2,
    });
    expect(runs[0]).toMatchObject({
      id: 'scan-2',
      label: 'Rootly scan · 8 Dec, 00:00:00',
    });
    // A conversation shows its latest write and the label it had then.
    expect(runs[1]).toMatchObject({
      at: '2026-12-06T00:00:00Z',
      label: 'Checkout is slow (renamed)',
      count: 2,
    });
  });

  it('searches the labels, any case, and caps the list', () => {
    expect(
      collectLearnedInRuns({ pages, teams, services, query: 'SCAN' }).runs.map(({ id }) => id)
    ).toEqual(['scan-2', 'scan-1']);
    expect(collectLearnedInRuns({ pages, teams, services, limit: 1 })).toMatchObject({
      runs: [{ id: 'scan-2' }],
      total: 3,
    });
  });
});
