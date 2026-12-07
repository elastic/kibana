/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { buildServiceRows, clearSuggestions, filterServiceRows } from './build_service_rows';

const team = (slug: string, services: Array<[string, 'confirmed' | 'suggested']>): Team => ({
  slug,
  name: slug.toUpperCase(),
  status: 'confirmed',
  aliases: [],
  history: [],
  services: services.map(([name, status]) => ({ name, status })),
});

describe('buildServiceRows', () => {
  const rows = buildServiceRows({
    teams: [
      team('opex', [
        ['autoops', 'confirmed'],
        ['fleet-server', 'suggested'],
      ]),
      team('agent', [['Fleet-Server', 'suggested']]),
      team('platform', [['billing', 'suggested']]),
    ],
    investigationServices: [
      { service: 'shipping', count: 18 },
      { service: 'autoops', count: 2 },
    ],
  });
  const byKey = (key: string) => rows.find((entry) => entry.key === key)!;

  it('joins services from the records and from investigations, whatever the spelling', () => {
    expect(rows.map(({ key }) => key)).toEqual(['shipping', 'autoops', 'billing', 'fleet-server']);
    expect(byKey('autoops')).toMatchObject({ investigations: 2, state: 'confirmed' });
  });

  it('classifies each service', () => {
    expect(byKey('shipping').state).toBe('no_owner');
    expect(byKey('billing').state).toBe('suggested');
    expect(byKey('fleet-server').state).toBe('conflict');
    expect(byKey('fleet-server').owners.map(({ team: t }) => t)).toEqual(['opex', 'agent']);
  });

  it('puts the services with most investigations first, confirmed ones after unsettled ones', () => {
    expect(rows[0].service).toBe('shipping');
    expect(rows.indexOf(byKey('autoops'))).toBeLessThan(rows.indexOf(byKey('billing')));
  });

  it('filters by state and by a search of the service or team name', () => {
    expect(filterServiceRows(rows, 'conflict', '').map(({ key }) => key)).toEqual(['fleet-server']);
    expect(filterServiceRows(rows, 'all', 'plat').map(({ key }) => key)).toEqual(['billing']);
    expect(filterServiceRows(rows, 'all', 'ship').map(({ key }) => key)).toEqual(['shipping']);
  });

  it('offers only one-owner suggestions for accepting in bulk', () => {
    expect(clearSuggestions(rows).map(({ key }) => key)).toEqual(['billing']);
  });
});
