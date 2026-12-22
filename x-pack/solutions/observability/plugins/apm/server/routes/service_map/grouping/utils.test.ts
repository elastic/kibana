/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceMapGroup } from '@kbn/apm-types';
import type { WeightedEdge } from './types';
import {
  assignGroups,
  compareNames,
  computeGroupingBalance,
  computeGroupingLocality,
  computeGroupingModularity,
  edgesBetween,
  groupSizes,
  verifyEdges,
} from './utils';

describe('compareNames', () => {
  it('orders by code unit, uppercase before lowercase', () => {
    expect(['b', 'a', 'B', 'a-b', 'a_b'].sort(compareNames)).toEqual(['B', 'a', 'a-b', 'a_b', 'b']);
  });
});

describe('assignGroups', () => {
  it('lists each group once, in the order its first service appears, and indexes every service', () => {
    const shared: ServiceMapGroup = { id: 'shared', kind: 'shared' };
    const notConnected: ServiceMapGroup = { id: 'notConnected', kind: 'notConnected' };
    const groupByService: Record<string, ServiceMapGroup> = {
      a: notConnected,
      b: shared,
      c: notConnected,
      d: { id: 'shared', kind: 'shared' },
    };

    expect(
      assignGroups({
        services: ['a', 'b', 'c', 'd'],
        groupOf: (service) => groupByService[service],
      })
    ).toEqual({ groups: [notConnected, shared], assignment: [0, 1, 0, 1] });
  });
});

describe('groupSizes', () => {
  it('counts the services in each group', () => {
    const groups = new Map([
      ['a', 0],
      ['b', 1],
      ['c', 0],
    ]);

    expect(groupSizes(groups)).toEqual(
      new Map([
        [0, 2],
        [1, 1],
      ])
    );
  });
});

describe('computeGroupingModularity', () => {
  const groups = new Map([
    ['a', 0],
    ['b', 0],
    ['c', 1],
    ['d', 1],
  ]);

  it('is the share of the weight inside groups, minus what chance gives', () => {
    const edges: WeightedEdge[] = [
      { source: 'a', target: 'b', weight: 1 },
      { source: 'c', target: 'd', weight: 1 },
      { source: 'b', target: 'c', weight: 1 },
    ];

    // 2 of 3 inside; each group touches half the weight: 2/3 - 2 × (3/6)²
    expect(computeGroupingModularity({ groups, edges })).toBeCloseTo(1 / 6, 10);
  });

  it('is 0 with every service in one group', () => {
    const edges: WeightedEdge[] = [
      { source: 'a', target: 'b', weight: 1 },
      { source: 'b', target: 'c', weight: 2 },
    ];

    expect(
      computeGroupingModularity({
        groups: new Map([
          ['a', 0],
          ['b', 0],
          ['c', 0],
        ]),
        edges,
      })
    ).toBe(0);
  });

  it('is negative when fewer calls stay inside groups than chance gives', () => {
    const edges: WeightedEdge[] = [{ source: 'b', target: 'c', weight: 1 }];

    // nothing inside; each group touches half the weight: 0 - 2 × (1/2)²
    expect(computeGroupingModularity({ groups, edges })).toBe(-0.5);
  });

  it('leaves out edges with a service missing from the groups', () => {
    const edges: WeightedEdge[] = [
      { source: 'a', target: 'b', weight: 1 },
      { source: 'c', target: 'd', weight: 1 },
      { source: 'a', target: 'elsewhere', weight: 10 },
    ];

    // 2 of 2 inside; each group touches half the weight: 1 - 2 × (2/4)²
    expect(computeGroupingModularity({ groups, edges })).toBe(0.5);
  });

  it('is 0 with no edges between grouped services', () => {
    expect(computeGroupingModularity({ groups, edges: [] })).toBe(0);
  });
});

describe('computeGroupingLocality', () => {
  const groups = new Map([
    ['a', 0],
    ['b', 0],
    ['c', 1],
    ['d', 1],
  ]);

  it('is the share of the weight, not of the edges, that stays inside a group', () => {
    const edges: WeightedEdge[] = [
      { source: 'a', target: 'b', weight: 3 },
      { source: 'c', target: 'd', weight: 1 },
      { source: 'b', target: 'c', weight: 4 },
    ];

    // 2 of 3 edges, but 4 of 8 by weight
    expect(computeGroupingLocality({ groups, edges })).toBe(0.5);
  });

  it('leaves out edges with a service missing from the groups', () => {
    const edges: WeightedEdge[] = [
      { source: 'a', target: 'b', weight: 1 },
      { source: 'b', target: 'elsewhere', weight: 10 },
    ];

    expect(computeGroupingLocality({ groups, edges })).toBe(1);
  });

  it('is 0 with no edges between grouped services', () => {
    expect(computeGroupingLocality({ groups, edges: [] })).toBe(0);
  });
});

describe('computeGroupingBalance', () => {
  it('is 1 when the groups are all the same size', () => {
    expect(computeGroupingBalance({ sizes: [3, 3, 3, 3], covered: 12 })).toBeCloseTo(1, 10);
  });

  it('drops when one group holds most services', () => {
    // shares 0.7, 0.1, 0.1, 0.1: entropy 0.9404 over ln 4
    expect(computeGroupingBalance({ sizes: [7, 1, 1, 1], covered: 10 })).toBeCloseTo(0.6784, 4);
  });

  it('is 0 with a single group', () => {
    expect(computeGroupingBalance({ sizes: [5], covered: 5 })).toBe(0);
  });
});

describe('edgesBetween', () => {
  it('keeps only the edges whose services are both among the given ones', () => {
    const edges: WeightedEdge[] = [
      { source: 'a', target: 'b', weight: 1 },
      { source: 'a', target: 'auth', weight: 1 },
      { source: 'b', target: 'c', weight: 1 },
    ];

    expect(edgesBetween({ edges, services: new Set(['a', 'b', 'c']) })).toEqual([
      { source: 'a', target: 'b', weight: 1 },
      { source: 'b', target: 'c', weight: 1 },
    ]);
  });
});

describe('verifyEdges', () => {
  const services = new Set(['a', 'b']);

  it('accepts clean edges', () => {
    expect(() =>
      verifyEdges({ edges: [{ source: 'a', target: 'b', weight: 0.5 }], services })
    ).not.toThrow();
  });

  it('throws on an edge to a service that is not being grouped', () => {
    expect(() =>
      verifyEdges({ edges: [{ source: 'a', target: 'elsewhere', weight: 1 }], services })
    ).toThrow("Edge a - elsewhere has a service that isn't being grouped");
  });

  it('throws on an edge from a service to itself', () => {
    expect(() =>
      verifyEdges({ edges: [{ source: 'a', target: 'a', weight: 1 }], services })
    ).toThrow('Edge a - a connects a service to itself');
  });

  it.each([0, -1, NaN])('throws on an edge with weight %s', (weight) => {
    expect(() => verifyEdges({ edges: [{ source: 'a', target: 'b', weight }], services })).toThrow(
      `Edge a - b has weight ${weight}, not a positive number`
    );
  });
});
