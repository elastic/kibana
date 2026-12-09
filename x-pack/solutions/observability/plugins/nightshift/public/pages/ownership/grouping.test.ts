/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SERVICE_GROUPS,
  groupRows,
  parseGroupBy,
  readStoredGroupBy,
  storeGroupBy,
  valueCounts,
} from './grouping';

const names = {
  stateLabel: (state: string) => state,
  sourceName: (id: string) => id.toUpperCase(),
};

const row = (
  name: string,
  state: 'confirmed' | 'known' | 'suggested',
  owner?: { team: string; name: string; status: string },
  connectors: string[] = []
) => ({ name, state, owner, connectors });

const rows = [
  row('a', 'confirmed', { team: 'calm', name: 'Calm', status: 'accepted' }, ['pd']),
  row('b', 'confirmed', { team: 'calm', name: 'Calm', status: 'accepted' }, ['pd', 'gh']),
  row('c', 'known', { team: 'checkout', name: 'Checkout', status: 'suggested' }),
  row('d', 'suggested'),
  row('e', 'suggested'),
  row('f', 'suggested'),
];

describe('groupRows by source with Elasticsearch data', () => {
  it('lists Elasticsearch as a source of its own beside the connectors', () => {
    const withData = [
      { ...row('a', 'confirmed', undefined, ['pd']), sourceIds: ['elasticsearch', 'pd'] },
      { ...row('b', 'known'), sourceIds: ['elasticsearch'] },
      { ...row('c', 'suggested'), sourceIds: [] },
    ];
    const groups = groupRows(withData, 'source', {
      ...names,
      sourceName: (id) => (id === 'elasticsearch' ? 'Elasticsearch data' : id),
    });
    expect(groups.map(({ label, rows: inGroup }) => [label, inGroup.length])).toEqual([
      ['Elasticsearch data', 2],
      ['pd', 1],
      ['No source', 1],
    ]);
  });
});

describe('groupRows', () => {
  it('groups by team, biggest first, with No owner last and each group counting its states', () => {
    const groups = groupRows(rows, 'team', names);
    expect(groups.map(({ label, rows: inGroup }) => [label, inGroup.length])).toEqual([
      ['Calm', 2],
      ['Checkout', 1],
      ['No owner', 3],
    ]);
    expect(groups[0].states).toEqual({ confirmed: 2 });
    expect(groups[2].isNone).toBe(true);
    expect(groups[1].ownerConfirmed).toBe(false);
  });

  it('groups by connected source: a service in two sources is in both, the rest are No source', () => {
    const groups = groupRows(rows, 'source', names);
    expect(groups.map(({ label, rows: inGroup }) => [label, inGroup.length])).toEqual([
      ['PD', 2],
      ['GH', 1],
      ['No source', 4],
    ]);
    // b is in PD and GH: the groups hold 3 placements of 6 services; the total stays 6.
    expect(rows).toHaveLength(6);
  });

  it('groups by state, biggest first', () => {
    expect(groupRows(rows, 'state', names).map(({ value }) => value)).toEqual([
      'suggested',
      'confirmed',
      'known',
    ]);
  });

  it('makes no groups for None', () => {
    expect(groupRows(rows, 'none', names)).toEqual([]);
  });
});

describe('valueCounts', () => {
  it('counts the values each option would make, leaving out No owner and No source', () => {
    expect(valueCounts(rows, SERVICE_GROUPS, names)).toMatchObject({
      team: 2,
      source: 2,
      state: 3,
    });
  });
});

describe('group by in the URL and storage', () => {
  afterEach(() => window.localStorage.clear());

  it('parses only the options a list allows', () => {
    expect(parseGroupBy('team', SERVICE_GROUPS)).toBe('team');
    expect(parseGroupBy('state', ['none', 'source'])).toBeUndefined();
    expect(parseGroupBy(null, SERVICE_GROUPS)).toBeUndefined();
  });

  it('remembers the choice per list, and falls back to None', () => {
    expect(readStoredGroupBy('services', SERVICE_GROUPS)).toBe('none');
    storeGroupBy('services', 'team');
    expect(readStoredGroupBy('services', SERVICE_GROUPS)).toBe('team');
    expect(readStoredGroupBy('teams', ['none', 'source'])).toBe('none');
  });

  it('copes with storage that throws', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readStoredGroupBy('services', SERVICE_GROUPS)).toBe('none');
    spy.mockRestore();
  });
});

describe('groupRows by confidence', () => {
  it('lists High, Medium, Low in that order whatever the sizes', () => {
    const levelled = [
      { ...row('a', 'confirmed'), confidence: { level: 'low' as const } },
      { ...row('b', 'confirmed'), confidence: { level: 'low' as const } },
      { ...row('c', 'confirmed'), confidence: { level: 'high' as const } },
    ];
    const groups = groupRows(levelled, 'confidence', names);
    expect(groups.map(({ value, rows: inGroup }) => [value, inGroup.length])).toEqual([
      ['high', 1],
      ['low', 2],
    ]);
    expect(SERVICE_GROUPS).toContain('confidence');
  });
});
