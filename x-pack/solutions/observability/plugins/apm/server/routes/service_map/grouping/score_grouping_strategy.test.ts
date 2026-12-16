/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ServiceGroupingMetrics,
  ServiceGroupingPartition,
  ServiceMapGroup,
} from '@kbn/apm-types';
import { SCORING_NO_GROUPS_METRICS, SCORING_NO_GROUPS_SCORE } from './constants';
import { scoreGroupingStrategy } from './score_grouping_strategy';
import type { WeightedEdge } from './types';
import { assignGroups } from './utils';

const namespace = (value: string): ServiceMapGroup => ({
  id: `service.namespace:${value}`,
  kind: 'attribute',
  attribute: 'service.namespace',
  value,
});
const noValue: ServiceMapGroup = { id: 'noValue', kind: 'noValue', attribute: 'service.namespace' };

/**
 * Teams of the given sizes, `t<team>-s<index>`, each in its own namespace. Each team's services
 * call the next one in a chain, so every call stays inside a team.
 */
function teams(sizes: readonly number[]): {
  groupOf: Map<string, ServiceMapGroup>;
  edges: WeightedEdge[];
} {
  const groupOf = new Map<string, ServiceMapGroup>();
  const edges: WeightedEdge[] = [];
  sizes.forEach((size, team) => {
    for (let index = 0; index < size; index++) {
      const service = `t${team}-s${index}`;
      groupOf.set(service, namespace(`t${team}`));
      if (index > 0) {
        edges.push({ source: `t${team}-s${index - 1}`, target: service, weight: 1 });
      }
    }
  });
  return { groupOf, edges };
}

/** `count` services in the given group, `<prefix><index>`, with no calls. */
function idle(
  count: number,
  group: ServiceMapGroup,
  prefix = 'idle'
): Array<[string, ServiceMapGroup]> {
  return Array.from({ length: count }, (_, index) => [`${prefix}${index}`, group]);
}

function score({
  groupOf,
  edges,
}: {
  groupOf: ReadonlyMap<string, ServiceMapGroup>;
  edges: readonly WeightedEdge[];
}) {
  const services = [...groupOf.keys()].sort();
  const partition: ServiceGroupingPartition = {
    source: 'service.namespace',
    ...assignGroups({ services, groupOf: (service) => groupOf.get(service) ?? noValue }),
  };
  return scoreGroupingStrategy({ partition, services, edges });
}

const expectedScore = (
  { locality, modularity, balance, coverage }: ServiceGroupingMetrics,
  groupCountPenalty: number
) => 0.45 * locality + 0.3 * modularity + 0.25 * balance + 0.2 * coverage - 0.1 * groupCountPenalty;

describe('scoreGroupingStrategy', () => {
  it('reports every measure, passes and scores the weighted sum', () => {
    const { passes, score: total, metrics } = score(teams([2, 2, 2, 2, 2, 2, 2]));

    expect(metrics).toEqual({
      coverage: 1,
      locality: 1,
      // 7 groups each holding 1 of the 7 calls: 1 - 7 × (2 / 14)²
      modularity: expect.closeTo(6 / 7, 10),
      balance: expect.closeTo(1, 10),
      groupCount: 7,
      largestGroupShare: 2 / 14,
      singletonShare: 0,
    });
    expect(passes).toBe(true);
    expect(total).toBeCloseTo(expectedScore(metrics, 0), 10);
  });

  it("leaves catch-alls' services uncovered and out of the group measures", () => {
    const { groupOf, edges } = teams([2, 2, 2, 2, 2, 2, 2]);
    groupOf.set('nv-a', noValue);
    groupOf.set('nv-b', { id: 'notConnected', kind: 'notConnected' });
    groupOf.set('nv-c', { id: 'noSavedGroup', kind: 'noSavedGroup' });

    const { metrics } = score({ groupOf, edges });

    expect(metrics).toEqual(
      expect.objectContaining({
        coverage: 14 / 17,
        groupCount: 7,
        largestGroupShare: 2 / 17,
        singletonShare: 0,
      })
    );
  });

  it('counts calls from a group into a catch-all as leaving the group', () => {
    const withoutCatchAllCalls = teams([2, 2, 2, 2, 2, 2, 2]);
    const { groupOf, edges } = teams([2, 2, 2, 2, 2, 2, 2]);
    groupOf.set('nv-a', noValue);
    groupOf.set('nv-b', { id: 'notConnected', kind: 'notConnected' });
    groupOf.set('nv-c', { id: 'noSavedGroup', kind: 'noSavedGroup' });
    edges.push(
      { source: 't0-s0', target: 'nv-a', weight: 5 },
      { source: 't1-s0', target: 'nv-b', weight: 5 },
      { source: 't2-s0', target: 'nv-c', weight: 5 }
    );

    const { metrics } = score({ groupOf, edges });

    // 7 calls inside the teams, 15 of weight leaving them into catch-alls
    expect(metrics.locality).toBe(7 / 22);
    expect(metrics.modularity).toBeLessThan(score(withoutCatchAllCalls).metrics.modularity);
  });

  it('leaves out calls between catch-all services', () => {
    const withoutCatchAllCalls = teams([2, 2, 2, 2, 2, 2, 2]);
    withoutCatchAllCalls.groupOf.set('nv-a', noValue);
    withoutCatchAllCalls.groupOf.set('nv-b', { id: 'notConnected', kind: 'notConnected' });
    const { groupOf, edges } = teams([2, 2, 2, 2, 2, 2, 2]);
    groupOf.set('nv-a', noValue);
    groupOf.set('nv-b', { id: 'notConnected', kind: 'notConnected' });
    edges.push({ source: 'nv-a', target: 'nv-b', weight: 5 });

    expect(score({ groupOf, edges }).metrics).toEqual(score(withoutCatchAllCalls).metrics);
  });

  it('counts the shared group as a group, its calls included', () => {
    const { groupOf, edges } = teams([3, 3, 3, 3, 3, 3]);
    groupOf.set('hub', { id: 'shared', kind: 'shared' });
    edges.push(
      { source: 't0-s0', target: 'hub', weight: 1 },
      { source: 't1-s0', target: 'hub', weight: 1 }
    );

    const { metrics } = score({ groupOf, edges });

    expect(metrics).toEqual(
      expect.objectContaining({
        coverage: 1,
        // 12 calls inside the teams, 2 into the shared group
        locality: 12 / 14,
        groupCount: 7,
        singletonShare: 1 / 19,
      })
    );
  });

  it("divides the largest group by the map's services and the singletons by the covered ones", () => {
    const { groupOf, edges } = teams([4, 2, 2, 1, 1]);
    idle(10, noValue).forEach(([service, group]) => groupOf.set(service, group));

    const { metrics } = score({ groupOf, edges });

    expect(metrics.coverage).toBe(0.5);
    expect(metrics.largestGroupShare).toBe(4 / 20);
    expect(metrics.singletonShare).toBe(2 / 10);
  });

  it('takes a share off the score for every doubling below 7 groups', () => {
    const { score: total, metrics } = score(teams([2, 2, 2, 2, 2]));

    expect(total).toBeCloseTo(expectedScore(metrics, Math.log2(7 / 5)), 10);
  });

  it('takes a share off the score for every doubling above 50 groups', () => {
    const { score: total, metrics } = score(teams(Array.from({ length: 51 }, () => 2)));

    expect(total).toBeCloseTo(expectedScore(metrics, Math.log2(51 / 50)), 10);
  });

  it("lowers the score with coverage, the score's other measures unchanged", () => {
    const full = score(teams([2, 2, 2, 2, 2, 2, 2]));
    const partial = teams([2, 2, 2, 2, 2, 2, 2]);
    idle(6, noValue).forEach(([service, group]) => partial.groupOf.set(service, group));
    const { score: partialScore, metrics } = score(partial);

    expect(metrics).toEqual({ ...full.metrics, coverage: 0.7, largestGroupShare: 2 / 20 });
    expect(full.score - partialScore).toBeCloseTo(0.2 * 0.3, 10);
  });

  it('fails a grouping with no calls between covered services', () => {
    const groupOf = new Map(idle(10, namespace('a')));
    idle(10, namespace('b'), 'other').forEach(([service, group]) => groupOf.set(service, group));

    const { passes, metrics } = score({ groupOf, edges: [] });

    expect(passes).toBe(false);
    expect(metrics).toEqual(expect.objectContaining({ locality: 0, modularity: 0 }));
  });

  it('fails with the no-groups score and measures when every service is in a catch-all', () => {
    const groupOf = new Map(idle(5, { id: 'notConnected', kind: 'notConnected' }));
    const edges = [{ source: 'idle0', target: 'idle1', weight: 1 }];

    const { passes, score: total, metrics } = score({ groupOf, edges });

    expect(passes).toBe(false);
    expect(metrics).toEqual(SCORING_NO_GROUPS_METRICS);
    expect(total).toBe(SCORING_NO_GROUPS_SCORE);
  });

  it('throws on a call to a service that is not on the map', () => {
    const { groupOf, edges } = teams([2, 2, 2, 2, 2]);
    edges.push({ source: 't0-s0', target: 'elsewhere', weight: 1 });

    expect(() => score({ groupOf, edges })).toThrow(/isn't being grouped/);
  });

  describe('passes', () => {
    it('needs at least 60% of the services covered', () => {
      const atThreshold = teams([3, 3, 3, 3, 3]);
      idle(10, noValue).forEach(([service, group]) => atThreshold.groupOf.set(service, group));
      const below = teams([3, 3, 3, 3, 3]);
      idle(11, noValue).forEach(([service, group]) => below.groupOf.set(service, group));

      expect(score(atThreshold)).toEqual(
        expect.objectContaining({
          passes: true,
          metrics: expect.objectContaining({ coverage: 0.6 }),
        })
      );
      expect(score(below).passes).toBe(false);
    });

    it('needs at least 5 groups', () => {
      expect(score(teams([2, 2, 2, 2, 2])).passes).toBe(true);
      expect(score(teams([3, 3, 3, 3])).passes).toBe(false);
    });

    it('allows at most 67 groups', () => {
      expect(score(teams(Array.from({ length: 67 }, () => 2))).passes).toBe(true);
      expect(score(teams(Array.from({ length: 68 }, () => 2))).passes).toBe(false);
    });

    it("allows a largest group of at most 40% of the map's services", () => {
      expect(score(teams([8, 3, 3, 3, 3])).passes).toBe(true);
      expect(score(teams([9, 3, 3, 3, 3])).passes).toBe(false);

      // 10 of the 22 covered services, but 40% of the map with the catch-all's 3
      const withCatchAll = teams([10, 3, 3, 3, 3]);
      idle(3, noValue).forEach(([service, group]) => withCatchAll.groupOf.set(service, group));
      expect(score(withCatchAll).passes).toBe(true);
    });

    it('allows at most 30% of the covered services alone in a group', () => {
      expect(score(teams([1, 1, 1, 1, 1, 1, 7, 7])).passes).toBe(true);
      expect(score(teams([1, 1, 1, 1, 1, 1, 1, 7, 6])).passes).toBe(false);
    });

    it('needs at least half the calls inside groups', () => {
      const atThreshold = teams([2, 2, 2, 2, 2]);
      atThreshold.edges.push({ source: 't0-s0', target: 't1-s0', weight: 5 });
      const below = teams([2, 2, 2, 2, 2]);
      below.edges.push({ source: 't0-s0', target: 't1-s0', weight: 6 });

      expect(score(atThreshold)).toEqual(
        expect.objectContaining({
          passes: true,
          metrics: expect.objectContaining({ locality: 0.5 }),
        })
      );
      expect(score(below).passes).toBe(false);
    });
  });
});
