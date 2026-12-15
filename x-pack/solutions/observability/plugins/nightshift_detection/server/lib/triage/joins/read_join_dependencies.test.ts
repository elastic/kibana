/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DependencyEdge,
  DependencyEdges,
  IDependencyMap,
} from '../../../../common/dependency_map';
import type { JoinEvent, JoinSignal } from '../../../../common/join_candidates';
import { readJoinDependencies } from './read_join_dependencies';

const SOURCE = 'source-1';

const edge = (source: string, target: string): DependencyEdge => ({
  source,
  target,
  kind: 'ki',
  corroborated: false,
  observed_at: 1,
});

const signal: JoinSignal = {
  source_id: SOURCE,
  entity: { type: 'service', name: 'checkout' },
  bucket_end: 1,
};

const member = (name: string, sourceId = SOURCE) => ({
  source_id: sourceId,
  entity: { type: 'service' as const, name },
  last_seen: 1,
});

const eventWith = (...members: ReturnType<typeof member>[]): JoinEvent => ({
  event_id: 'a',
  created_at: 1,
  members,
});

/** A map whose `edgesOf` answers from a table and records which services it was asked for. */
const fakeMap = (answers: Record<string, Partial<DependencyEdges>>) => {
  const asked: string[] = [];
  const map: IDependencyMap = {
    edgesOf: async ({ service }) => {
      asked.push(service);
      return { edges: [], coverage: 'complete', ...answers[service] };
    },
    neighborhoodOf: jest.fn(),
  };
  return { map, asked };
};

describe('readJoinDependencies', () => {
  it('reads every node of a signal about the source, and is in the topology if any node is', async () => {
    const { map, asked } = fakeMap({
      checkout: { edges: [edge('checkout', 'payment')], in_topology: true },
      'not-a-node': { in_topology: false },
    });

    const result = await readJoinDependencies({
      map,
      signal: {
        source_id: SOURCE,
        entity: { type: 'source', name: SOURCE },
        nodes: ['checkout', 'not-a-node'],
        bucket_end: 1,
      },
      openEvents: [],
    });

    expect([...asked].sort()).toEqual(['checkout', 'not-a-node', 'payment']);
    expect(result).toEqual(expect.objectContaining({ coverage: 'complete', in_topology: true }));
  });

  it('reads the signal, the same-source member services and the signal targets, once each', async () => {
    const { map, asked } = fakeMap({
      checkout: { edges: [edge('checkout', 'redis')], in_topology: true },
      search: { edges: [edge('search', 'redis'), edge('checkout', 'redis')] },
    });

    const result = await readJoinDependencies({
      map,
      signal,
      openEvents: [
        eventWith(member('search'), member('checkout'), member('elsewhere', 'source-2')),
        eventWith(member('search')),
      ],
    });

    expect([...asked].sort()).toEqual(['checkout', 'redis', 'search']);
    expect(result?.edges.map(({ source, target }) => `${source}>${target}`).sort()).toEqual([
      'checkout>redis',
      'search>redis',
    ]);
    expect(result).toMatchObject({ coverage: 'complete', in_topology: true });
  });

  it.each([
    ['a partial read', { coverage: 'partial', reason: 'stale' }, 'partial', 'stale'],
    ['an unavailable read', { coverage: 'unavailable' }, 'unavailable', undefined],
  ] as const)(
    'is not complete with %s of a member service',
    async (_label, read, coverage, reason) => {
      const { map } = fakeMap({ search: read });

      const result = await readJoinDependencies({
        map,
        signal,
        openEvents: [eventWith(member('search'))],
      });

      expect(result?.coverage).toBe(coverage);
      expect(result?.reason).toBe(reason);
    }
  );

  it('reports the reason of the weakest read, not of a milder one', async () => {
    const { map } = fakeMap({
      search: { coverage: 'partial', reason: 'stale' },
      cart: { coverage: 'unavailable' },
    });

    const result = await readJoinDependencies({
      map,
      signal,
      openEvents: [eventWith(member('search')), eventWith(member('cart'))],
    });

    expect(result?.coverage).toBe('unavailable');
    expect(result).not.toHaveProperty('reason');
  });

  it('reads nothing for a signal that is not about a service', async () => {
    const { map, asked } = fakeMap({});

    const result = await readJoinDependencies({
      map,
      signal: { ...signal, entity: { type: 'source', name: SOURCE } },
      openEvents: [eventWith(member('search'))],
    });

    expect(result).toBeUndefined();
    expect(asked).toEqual([]);
  });
});
