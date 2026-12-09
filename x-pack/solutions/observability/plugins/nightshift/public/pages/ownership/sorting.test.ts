/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceRow, TeamRow } from './ownership_model';
import {
  SERVICE_SORT_KEYS,
  TEAM_SORT_KEYS,
  formatSort,
  parseSort,
  readStoredSort,
  sortRows,
  storeSort,
  type SortSpec,
} from './sorting';

const team = (name: string, extra: Partial<TeamRow> = {}) =>
  ({ name, state: 'confirmed', serviceCount: 0, toReview: 0, ...extra }) as TeamRow;
const service = (name: string, extra: Partial<ServiceRow> = {}) =>
  ({ name, state: 'confirmed', telemetry: [], toReview: 0, ...extra }) as ServiceRow;

const names = (rows: Array<{ name: string }>) => rows.map(({ name }) => name);
const asc = (field: string): SortSpec => ({ field, direction: 'asc' });
const desc = (field: string): SortSpec => ({ field, direction: 'desc' });

describe('sortRows', () => {
  const teams = [
    team('beta', { state: 'suggested', serviceCount: 3, toReview: 2 }),
    team('Alpha', { serviceCount: 3 }),
    team('gamma', { serviceCount: 1, toReview: 5 }),
  ];

  it('sorts team names case-insensitively, both ways', () => {
    expect(names(sortRows(teams, asc('name'), TEAM_SORT_KEYS))).toEqual(['Alpha', 'beta', 'gamma']);
    expect(names(sortRows(teams, desc('name'), TEAM_SORT_KEYS))).toEqual([
      'gamma',
      'beta',
      'Alpha',
    ]);
  });

  it('State puts Confirmed before Suggested, ties by name', () => {
    expect(names(sortRows(teams, asc('state'), TEAM_SORT_KEYS))).toEqual([
      'Alpha',
      'gamma',
      'beta',
    ]);
    expect(names(sortRows(teams, desc('state'), TEAM_SORT_KEYS))).toEqual([
      'beta',
      'Alpha',
      'gamma',
    ]);
  });

  it('Services sorts by number with ties by name ascending either way', () => {
    expect(names(sortRows(teams, desc('serviceCount'), TEAM_SORT_KEYS))).toEqual([
      'Alpha',
      'beta',
      'gamma',
    ]);
    expect(names(sortRows(teams, asc('serviceCount'), TEAM_SORT_KEYS))).toEqual([
      'gamma',
      'Alpha',
      'beta',
    ]);
  });

  it('To review puts nothing to review last in both directions', () => {
    expect(names(sortRows(teams, asc('toReview'), TEAM_SORT_KEYS))).toEqual([
      'beta',
      'gamma',
      'Alpha',
    ]);
    expect(names(sortRows(teams, desc('toReview'), TEAM_SORT_KEYS))).toEqual([
      'gamma',
      'beta',
      'Alpha',
    ]);
  });

  it('services: No owner last, seen in most recent first, state order, telemetry', () => {
    const rows = [
      service('a', { owner: { team: 'z', name: 'Zed', status: 'accepted' }, seenAt: '2026-12-01' }),
      service('b', { state: 'known', seenAt: '2026-12-07', telemetry: ['logs'] }),
      service('c', {
        state: 'suggested',
        owner: { team: 'k', name: 'kappa', status: 'suggested' },
      }),
    ];
    expect(names(sortRows(rows, asc('owner'), SERVICE_SORT_KEYS))).toEqual(['c', 'a', 'b']);
    expect(names(sortRows(rows, desc('owner'), SERVICE_SORT_KEYS))).toEqual(['a', 'c', 'b']);
    expect(names(sortRows(rows, asc('signals'), SERVICE_SORT_KEYS))).toEqual(['b', 'a', 'c']);
    expect(names(sortRows(rows, desc('signals'), SERVICE_SORT_KEYS))).toEqual(['a', 'b', 'c']);
    expect(names(sortRows(rows, asc('state'), SERVICE_SORT_KEYS))).toEqual(['a', 'b', 'c']);
    // Has telemetry first; none goes last whichever way.
    expect(names(sortRows(rows, asc('telemetry'), SERVICE_SORT_KEYS))).toEqual(['b', 'a', 'c']);
    expect(names(sortRows(rows, desc('telemetry'), SERVICE_SORT_KEYS))).toEqual(['b', 'a', 'c']);
  });
});

describe('sort in the URL and storage', () => {
  it('round-trips and rejects unknown fields', () => {
    expect(parseSort('serviceCount:desc', Object.keys(TEAM_SORT_KEYS))).toEqual(
      desc('serviceCount')
    );
    expect(formatSort(desc('serviceCount'))).toBe('serviceCount:desc');
    expect(parseSort('kind:asc', Object.keys(SERVICE_SORT_KEYS))).toBeUndefined();
    expect(parseSort('name:sideways', ['name'])).toBeUndefined();
  });

  it('remembers per list, and survives storage that throws', () => {
    storeSort('teams', desc('state'));
    expect(readStoredSort('teams', ['state'])).toEqual(desc('state'));
    expect(readStoredSort('services', ['state'])).toBeUndefined();
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readStoredSort('teams', ['state'])).toBeUndefined();
    spy.mockRestore();
  });
});

describe('sort by confidence', () => {
  const level = (name: string, value: 'high' | 'medium' | 'low') =>
    team(name, { confidence: { level: value, reasons: [] } });
  it('puts High first ascending, Low first descending', () => {
    const rows = [level('c', 'low'), level('a', 'high'), level('b', 'medium')];
    expect(names(sortRows(rows, asc('confidence'), TEAM_SORT_KEYS))).toEqual(['a', 'b', 'c']);
    expect(names(sortRows(rows, desc('confidence'), TEAM_SORT_KEYS))).toEqual(['c', 'b', 'a']);
  });
});
