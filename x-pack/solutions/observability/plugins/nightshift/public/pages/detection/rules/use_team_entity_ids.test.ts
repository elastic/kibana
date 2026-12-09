/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { entityIdsForTeams } from './use_team_entity_ids';

const teams = [
  {
    slug: 'checkout',
    services: [
      { name: 'cart', status: 'accepted' },
      { name: 'pay', status: 'suggested', telemetry_names: ['Payments-API'] },
      { name: 'old', status: 'dismissed' },
    ],
  },
  { slug: 'search', services: [{ name: 'index', status: 'accepted' }] },
];
const entities = [
  { id: 'e1', name: 'Cart' },
  { id: 'e2', name: 'payments-api' },
  { id: 'e3', name: 'old' },
  { id: 'e4', name: 'index' },
];

describe('entityIdsForTeams', () => {
  it('matches a team services and telemetry names, ignoring case and dismissed services', () => {
    expect(entityIdsForTeams(['checkout'], teams, entities)).toEqual(['e1', 'e2']);
  });

  it('finds nothing for a team that owns no listed entity', () => {
    expect(entityIdsForTeams(['unknown'], teams, entities)).toEqual([]);
  });
});
