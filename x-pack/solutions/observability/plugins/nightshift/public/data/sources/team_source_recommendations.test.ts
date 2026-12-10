/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NightshiftSource } from '@kbn/nightshift-shared';
import { teamSourceRecommendations } from './team_source_recommendations';

const stamp = '2026-12-01T00:00:00.000Z';
const logs = {
  last_seen: stamp,
  signals: [
    { type: 'logs', last_seen: stamp, datasets: [{ dataset: 'checkout', last_seen: stamp }] },
  ],
};
const traces = {
  last_seen: stamp,
  signals: [{ type: 'traces', last_seen: stamp, datasets: [{ dataset: 'apm', last_seen: stamp }] }],
};

const teams = [
  {
    slug: 'payments',
    name: 'Payments',
    services: [
      { name: 'checkout', status: 'confirmed' },
      { name: 'cart', status: 'suggested' },
      { name: 'gone', status: 'dismissed' },
    ],
  },
  { slug: 'search', name: 'Search', services: [{ name: 'indexer', status: 'confirmed' }] },
];
const services = [
  { name: 'checkout', status: 'confirmed', seen_in_data: logs },
  { name: 'cart', status: 'suggested', seen_in_data: logs },
  { name: 'gone', status: 'dismissed', seen_in_data: logs },
  { name: 'indexer', status: 'confirmed', seen_in_data: traces },
  { name: 'orphan', status: 'suggested', seen_in_data: logs },
];

describe('teamSourceRecommendations', () => {
  it('is one recommendation per team covering all its services logs, plus one for the unowned', () => {
    const recommendations = teamSourceRecommendations(teams, services, []);
    expect(recommendations.map(({ id }) => id)).toEqual(['team-payments', 'team-unowned']);
    expect(recommendations[0]).toEqual(
      expect.objectContaining({
        team: 'Payments',
        services: ['checkout', 'cart'],
        esql: 'FROM logs-* | WHERE service.name IN ("checkout", "cart")',
      })
    );
    expect(recommendations[1].services).toEqual(['orphan']);
    expect(recommendations[1]).not.toHaveProperty('team');
  });

  it('leaves out a team whose logs a source already reads', () => {
    const existing = [
      { id: 's', title: 'All logs', esql: 'FROM logs-*', enabled: true },
    ] as NightshiftSource[];
    expect(teamSourceRecommendations(teams, services, existing)).toEqual([]);
  });
});
