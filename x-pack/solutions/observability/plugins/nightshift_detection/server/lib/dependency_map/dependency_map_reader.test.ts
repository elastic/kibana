/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { TopologySnapshotProperties } from '@kbn/significant-events-schema';
import type { DependencyEdgeDraft } from '../../../common/dependency_map';
import { MINUTE_MS } from '../../../common/time';
import { DEPENDENCY_MAP_SETTINGS } from './constants';
import { DependencyMapCache } from './dependency_map_cache';
import { DependencyMapReader } from './dependency_map_reader';

const START = Date.parse('2026-01-01T12:00:00.000Z');

/**
 * The topology of a source in which each pair `[x, y]` says `x` depends on `y`, plus the service
 * nodes in `lonely`, which no dependency touches.
 */
const snapshot = (
  pairs: Array<[string, string]> = [['web', 'db']],
  truncated = false,
  lonely: string[] = []
): TopologySnapshotProperties => {
  const names = [...new Set([...pairs.flat(), ...lonely])];
  return {
    built_at: '2026-01-01T12:00:00.000Z',
    source_ids: ['src-1'],
    nodes: names.map((name) => ({
      node_id: name,
      node_type: 'entity' as const,
      subtype: 'service',
      name,
      provenance: [],
    })),
    edges: pairs.map(([source, target]) => ({
      edge_id: `${source}-${target}`,
      variants: [
        {
          source_ref: source,
          target_ref: target,
          source_node_id: source,
          target_node_id: target,
          source_resolution: 'slug' as const,
          target_resolution: 'slug' as const,
          provenance: [],
        },
      ],
    })),
    node_count: names.length,
    edge_count: pairs.length,
    truncated,
  };
};

/** An edge as the reader returns it, stamped with the time of the read that saw it. */
const stamped = (source: string, target: string, observedAt = START) => {
  const draft: DependencyEdgeDraft = { source, target, kind: 'ki', corroborated: false };
  return { ...draft, observed_at: observedAt };
};

const setup = (listed: string[] = ['src-1']) => {
  let nowMs = START;
  const cache = new DependencyMapCache();
  const record = jest.fn();
  const list = jest.fn(async () => listed.map((id) => ({ id, view_name: `view-${id}` })));
  const activityFlush = jest.fn().mockResolvedValue(undefined);
  const topologyGet = jest.fn(async (_sourceIds: string[]) => snapshot());
  const logger = loggingSystemMock.createLogger();
  const reader = new DependencyMapReader({
    spaceId: 'default',
    cache,
    sources: { list } as never,
    topology: { get: topologyGet },
    activityLog: { record, flush: activityFlush },
    logger,
    now: () => nowMs,
  });
  return {
    reader,
    cache,
    logger,
    list,
    record,
    activityFlush,
    topologyGet,
    advanceMinutes: (minutes: number) => {
      nowMs += minutes * MINUTE_MS;
    },
  };
};

type Context = ReturnType<typeof setup>;

/** Lets background work settle. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('DependencyMapReader', () => {
  it('waits for the first read and answers with the service edges and complete coverage', async () => {
    const { reader, record } = setup();
    expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
      edges: [stamped('web', 'db')],
      coverage: 'complete',
      in_topology: true,
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ step: 'join', action: 'dependency_map', count: 1 })
    );
  });

  it('reads the topology of the one source', async () => {
    const { reader, topologyGet } = setup();
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    expect(topologyGet).toHaveBeenCalledWith(['src-1']);
  });

  it('flushes the activity log after a refresh, and names the edges and coverage', async () => {
    const { reader, record, activityFlush } = setup();
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('1 edge(s), complete') })
    );
    expect(activityFlush).toHaveBeenCalledTimes(1);
  });

  describe('in_topology', () => {
    it('tells a service the topology holds with no edge from a name it does not have', async () => {
      const { reader, topologyGet } = setup();
      topologyGet.mockResolvedValue(snapshot([['web', 'db']], false, ['ledger']));
      expect(await reader.edgesOf({ service: 'ledger', sourceId: 'src-1' })).toEqual({
        edges: [],
        coverage: 'complete',
        in_topology: true,
      });
      expect(await reader.edgesOf({ service: 'inventory', sourceId: 'src-1' })).toEqual({
        edges: [],
        coverage: 'complete',
        in_topology: false,
      });
    });

    it('says the same for the root of a neighborhood, whatever the depth', async () => {
      const { reader, topologyGet } = setup();
      topologyGet.mockResolvedValue(snapshot([['web', 'db']], false, ['ledger']));
      expect(
        await reader.neighborhoodOf({ service: 'ledger', sourceId: 'src-1', depth: 3 })
      ).toEqual({ root: 'ledger', edges: [], coverage: 'complete', in_topology: true });
      // Depth 0 returns no edge, and the root is still in the topology.
      expect(await reader.neighborhoodOf({ service: 'web', sourceId: 'src-1', depth: 0 })).toEqual({
        root: 'web',
        edges: [],
        coverage: 'complete',
        in_topology: true,
      });
    });

    it('is left out for a map with no service node, where every name would be absent', async () => {
      const { reader, topologyGet } = setup();
      topologyGet.mockResolvedValue({ ...snapshot([['web', 'db']]), nodes: [] });
      expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
        edges: [],
        coverage: 'partial',
        reason: 'no_topology',
      });
    });

    it('is left out when no map was read', async () => {
      const { reader } = setup(['src-1']);
      expect(await reader.edgesOf({ service: 'web', sourceId: 'src-2' })).toEqual({
        edges: [],
        coverage: 'unavailable',
      });
    });

    it('keeps its own nodes on a stale map', async () => {
      const { reader, topologyGet, advanceMinutes } = setup();
      topologyGet.mockResolvedValueOnce(snapshot([['web', 'db']], false, ['ledger']));
      await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      topologyGet.mockRejectedValue(new Error('no topology'));
      advanceMinutes(DEPENDENCY_MAP_SETTINGS.refresh_minutes);
      await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      await flush();
      expect(await reader.edgesOf({ service: 'ledger', sourceId: 'src-1' })).toEqual({
        edges: [],
        coverage: 'partial',
        reason: 'stale',
        in_topology: true,
      });
    });
  });

  it('answers the edges of either end of a dependency', async () => {
    const { reader } = setup();
    expect((await reader.edgesOf({ service: 'db', sourceId: 'src-1' })).edges).toEqual([
      stamped('web', 'db'),
    ]);
  });

  describe('neighborhoodOf', () => {
    const chain = snapshot([
      ['web', 'api'],
      ['api', 'db'],
      ['cart', 'api'],
    ]);
    const tagged = (direction: 'downstream' | 'upstream', source: string, target: string) => ({
      ...stamped(source, target),
      direction,
    });

    it('answers the root, what it depends on and what depends on it, each up to the depth', async () => {
      const { reader, topologyGet } = setup();
      topologyGet.mockResolvedValue(chain);
      expect(await reader.neighborhoodOf({ service: 'api', sourceId: 'src-1', depth: 1 })).toEqual({
        root: 'api',
        edges: [
          tagged('downstream', 'api', 'db'),
          tagged('upstream', 'web', 'api'),
          tagged('upstream', 'cart', 'api'),
        ],
        coverage: 'complete',
        in_topology: true,
      });
      expect(
        (await reader.neighborhoodOf({ service: 'web', sourceId: 'src-1', depth: 2 })).edges
      ).toEqual([tagged('downstream', 'web', 'api'), tagged('downstream', 'api', 'db')]);
    });

    it('keeps the coverage and reason of the map, and reads it once for both calls', async () => {
      const { reader, topologyGet } = setup();
      topologyGet.mockResolvedValue({ ...chain, truncated: true });
      expect(await reader.neighborhoodOf({ service: 'db', sourceId: 'src-1', depth: 1 })).toEqual({
        root: 'db',
        edges: [tagged('upstream', 'api', 'db')],
        coverage: 'partial',
        reason: 'truncated',
        in_topology: true,
      });
      await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      expect(topologyGet).toHaveBeenCalledTimes(1);
    });

    it('follows at most max_graph_depth hops, whatever the depth asked', async () => {
      const { reader, topologyGet } = setup();
      const hops = DEPENDENCY_MAP_SETTINGS.max_graph_depth;
      topologyGet.mockResolvedValue(
        snapshot(
          Array.from({ length: hops + 3 }, (_, i): [string, string] => [`s${i}`, `s${i + 1}`])
        )
      );
      // Infinity means as deep as allowed; NaN is no depth at all.
      for (const depth of [1000, Number.POSITIVE_INFINITY]) {
        const { edges } = await reader.neighborhoodOf({ service: 's0', sourceId: 'src-1', depth });
        expect(edges).toHaveLength(hops);
      }
      expect(
        (await reader.neighborhoodOf({ service: 's0', sourceId: 'src-1', depth: Number.NaN })).edges
      ).toEqual([]);
      expect(
        (await reader.neighborhoodOf({ service: 's0', sourceId: 'src-1', depth: -2 })).edges
      ).toEqual([]);
      expect(
        (await reader.neighborhoodOf({ service: 's0', sourceId: 'src-1', depth: 1.9 })).edges
      ).toHaveLength(1);
    });

    it('returns at most max_graph_edges, nearest first, and counts the rest', async () => {
      const { reader, topologyGet } = setup();
      const limit = DEPENDENCY_MAP_SETTINGS.max_graph_edges;
      topologyGet.mockResolvedValue(
        snapshot(Array.from({ length: limit + 7 }, (_, i): [string, string] => ['hub', `n${i}`]))
      );
      const graph = await reader.neighborhoodOf({ service: 'hub', sourceId: 'src-1', depth: 2 });
      expect(graph.edges).toHaveLength(limit);
      expect(graph.edges[0]).toMatchObject({ source: 'hub', target: 'n0' });
      expect(graph.omitted_edges).toBe(7);
    });

    it('leaves omitted_edges out when nothing was cut', async () => {
      const { reader } = setup();
      expect(
        await reader.neighborhoodOf({ service: 'web', sourceId: 'src-1', depth: 1 })
      ).not.toHaveProperty('omitted_edges');
    });

    it('keeps the root and no edge when no map was read', async () => {
      const { reader } = setup(['src-1']);
      expect(await reader.neighborhoodOf({ service: 'web', sourceId: 'src-2', depth: 3 })).toEqual({
        root: 'web',
        edges: [],
        coverage: 'unavailable',
      });
    });
  });

  it('serves a fresh map without reading again', async () => {
    const { reader, advanceMinutes, topologyGet } = setup();
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    advanceMinutes(DEPENDENCY_MAP_SETTINGS.refresh_minutes - 1);
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    expect(topologyGet).toHaveBeenCalledTimes(1);
  });

  it('shares one read between concurrent callers', async () => {
    const { reader, topologyGet } = setup();
    await Promise.all([
      reader.edgesOf({ service: 'web', sourceId: 'src-1' }),
      reader.edgesOf({ service: 'db', sourceId: 'src-1' }),
    ]);
    expect(topologyGet).toHaveBeenCalledTimes(1);
  });

  it('serves a stale map at once and reads again in the background', async () => {
    const { reader, advanceMinutes, topologyGet } = setup();
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    topologyGet.mockResolvedValue(snapshot([['web', 'cache']]));
    advanceMinutes(DEPENDENCY_MAP_SETTINGS.refresh_minutes);

    const stale = await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    // The stale map keeps the time of the read that saw its edges.
    expect(stale.edges).toEqual([stamped('web', 'db', START)]);

    await flush();
    const refreshed = await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    expect(refreshed.edges).toEqual([
      stamped('web', 'cache', START + DEPENDENCY_MAP_SETTINGS.refresh_minutes * MINUTE_MS),
    ]);
  });

  it('is unavailable when the topology cannot be read, and does not retry before the retry time', async () => {
    const { reader, topologyGet, advanceMinutes } = setup();
    topologyGet.mockRejectedValue(new Error('no topology'));

    expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
      edges: [],
      coverage: 'unavailable',
    });
    advanceMinutes(DEPENDENCY_MAP_SETTINGS.retry_after_minutes - 1);
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    expect(topologyGet).toHaveBeenCalledTimes(1);

    advanceMinutes(1);
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    expect(topologyGet).toHaveBeenCalledTimes(2);
  });

  it('reads partial coverage, with the edges, and a note when the topology was cut', async () => {
    const { reader, topologyGet, record } = setup();
    topologyGet.mockResolvedValue(snapshot([['web', 'db']], true));
    expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
      edges: [stamped('web', 'db')],
      coverage: 'partial',
      reason: 'truncated',
      in_topology: true,
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        notes: [expect.stringContaining('source src-1: the service topology was cut')],
      })
    );
  });

  it('matches the service name exactly, case included', async () => {
    const { reader } = setup();
    expect(await reader.edgesOf({ service: 'Web', sourceId: 'src-1' })).toEqual({
      edges: [],
      coverage: 'complete',
      in_topology: false,
    });
  });

  it('keeps serving a partial first read when the next refresh fails', async () => {
    const { reader, topologyGet, advanceMinutes } = setup();
    topologyGet.mockResolvedValueOnce(snapshot([['web', 'db']], true));
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });

    topologyGet.mockRejectedValue(new Error('no topology'));
    advanceMinutes(DEPENDENCY_MAP_SETTINGS.retry_after_minutes);
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    await flush();

    // No complete map ever existed, so the partial one stays as it was read.
    expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
      edges: [stamped('web', 'db', START)],
      coverage: 'partial',
      reason: 'truncated',
      in_topology: true,
    });
  });

  describe('a refresh that is not complete', () => {
    /** A complete read, then `refresh_minutes` later a refresh that `lose` has broken. */
    const refreshAfterComplete = async (lose: (context: Context) => void) => {
      const context = setup();
      await context.reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      lose(context);
      context.advanceMinutes(DEPENDENCY_MAP_SETTINGS.refresh_minutes);
      await context.reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      await flush();
      return context;
    };
    const loseTopology = ({ topologyGet }: Context) =>
      topologyGet.mockRejectedValue(new Error('no topology'));

    it('keeps the last complete map, marked partial, when the topology is cut', async () => {
      const { reader } = await refreshAfterComplete(({ topologyGet }) =>
        topologyGet.mockResolvedValue(snapshot([['web', 'cache']], true))
      );
      // The cut read has other edges; the complete map stays, with the time of its read.
      expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
        edges: [stamped('web', 'db')],
        coverage: 'partial',
        reason: 'stale',
        in_topology: true,
      });
    });

    it('keeps the last complete map, marked partial, when the topology cannot be read', async () => {
      const { reader } = await refreshAfterComplete(loseTopology);
      expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
        edges: [stamped('web', 'db')],
        coverage: 'partial',
        reason: 'stale',
        in_topology: true,
      });
    });

    it('stops serving the map once it is older than max_stale_minutes', async () => {
      const { reader, advanceMinutes } = await refreshAfterComplete(loseTopology);
      advanceMinutes(DEPENDENCY_MAP_SETTINGS.max_stale_minutes);
      await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      await flush();

      expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
        edges: [],
        coverage: 'unavailable',
      });
    });

    it('waits longer for each refresh in a row that is not complete, up to the refresh time', async () => {
      const context = setup();
      const { reader, advanceMinutes, topologyGet } = context;
      loseTopology(context);
      const retryAt = async (minutes: number) => {
        advanceMinutes(minutes);
        await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
        await flush();
        return topologyGet.mock.calls.length;
      };
      const base = DEPENDENCY_MAP_SETTINGS.retry_after_minutes;

      await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      expect(topologyGet).toHaveBeenCalledTimes(1);
      expect(await retryAt(base)).toBe(2);
      // The second wait is twice as long.
      expect(await retryAt(base)).toBe(2);
      expect(await retryAt(base)).toBe(3);
      // The ceiling is the refresh time: a wait never passes it.
      await retryAt(DEPENDENCY_MAP_SETTINGS.refresh_minutes);
      await retryAt(DEPENDENCY_MAP_SETTINGS.refresh_minutes);
      expect(await retryAt(DEPENDENCY_MAP_SETTINGS.refresh_minutes)).toBe(6);
    });
  });

  it("is unavailable for a source that is not enabled, and drops the space's unlisted entries", async () => {
    const { reader, cache, topologyGet, record } = setup(['src-1']);
    cache.set('default', 'gone', { freshUntil: 0 });
    cache.set('other', 'gone', { freshUntil: 0 });
    expect(await reader.edgesOf({ service: 'web', sourceId: 'src-2' })).toEqual({
      edges: [],
      coverage: 'unavailable',
    });
    expect(cache.get('default', 'gone')).toBeUndefined();
    expect(cache.get('other', 'gone')).toBeDefined();
    expect(topologyGet).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('no map') })
    );
  });

  it('does not count a source that is not enabled as a failure, and looks again after the retry time', async () => {
    const { reader, cache, list, advanceMinutes } = setup(['src-1']);
    await reader.edgesOf({ service: 'web', sourceId: 'src-2' });
    expect(cache.get('default', 'src-2')?.failures ?? 0).toBe(0);

    advanceMinutes(DEPENDENCY_MAP_SETTINGS.retry_after_minutes - 1);
    await reader.edgesOf({ service: 'web', sourceId: 'src-2' });
    expect(list).toHaveBeenCalledTimes(1);

    advanceMinutes(1);
    await reader.edgesOf({ service: 'web', sourceId: 'src-2' });
    await flush();
    expect(list).toHaveBeenCalledTimes(2);
    expect(cache.get('default', 'src-2')?.failures ?? 0).toBe(0);
  });

  it('records a source that stays disabled once, not at every look', async () => {
    const { reader, record, list, advanceMinutes } = setup(['src-1']);
    await reader.edgesOf({ service: 'web', sourceId: 'src-2' });
    advanceMinutes(DEPENDENCY_MAP_SETTINGS.retry_after_minutes);
    await reader.edgesOf({ service: 'web', sourceId: 'src-2' });
    await flush();
    expect(list).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('keeps the marker of a disabled source when another source refreshes, so its note is not repeated', async () => {
    const { reader, record } = setup(['src-1']);
    await reader.edgesOf({ service: 'web', sourceId: 'src-2' });
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    await reader.edgesOf({ service: 'web', sourceId: 'src-2' });
    await flush();
    const unlistedNotes = record.mock.calls.filter(([entry]) =>
      entry.notes?.some((note: string) => note.includes('not an enabled source'))
    );
    expect(unlistedNotes).toHaveLength(1);
  });

  it('drops the marker of a disabled source once it has expired, when another source refreshes', async () => {
    const { reader, cache, advanceMinutes } = setup(['src-1']);
    await reader.edgesOf({ service: 'web', sourceId: 'src-2' });
    expect(cache.get('default', 'src-2')?.unlisted).toBe(true);

    advanceMinutes(DEPENDENCY_MAP_SETTINGS.refresh_minutes);
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    await flush();
    expect(cache.get('default', 'src-2')).toBeUndefined();
  });

  it('keeps the backoff a refresh stamped when storing it then failed', async () => {
    const { reader, cache, logger } = setup();
    const set = cache.set.bind(cache);
    let failed = false;
    jest.spyOn(cache, 'set').mockImplementation((spaceId, sourceId, entry) => {
      set(spaceId, sourceId, entry);
      if (!failed && entry.freshUntil > 0 && !entry.refreshing) {
        failed = true;
        throw new Error('store failed');
      }
    });
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    await flush();

    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('could not be stored'));
    // Not retried at once: the stamped wait is kept and only `refreshing` is cleared.
    expect(cache.get('default', 'src-1')?.freshUntil).toBeGreaterThan(0);
    expect(cache.get('default', 'src-1')?.refreshing).toBeUndefined();
  });

  it('keeps an entry whose refresh is in flight when another source refreshes', async () => {
    const { reader, cache } = setup(['src-1']);
    const refreshing = new Promise<void>(() => {});
    cache.set('default', 'busy', { freshUntil: 0, refreshing });
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    expect(cache.get('default', 'busy')?.refreshing).toBe(refreshing);
  });

  it('logs a refresh that failed, with the source id', async () => {
    const { reader, topologyGet, logger } = setup();
    topologyGet.mockRejectedValue(new Error('no topology'));
    await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('src-1'));
  });

  describe('a topology the edges cannot be read from', () => {
    const withoutSubtypes = (): TopologySnapshotProperties => {
      const { nodes, ...rest } = snapshot();
      return { ...rest, nodes: nodes.map(({ subtype, ...node }) => node) };
    };

    it('is partial, with a note, when no node has the service subtype', async () => {
      const { reader, topologyGet, record } = setup();
      topologyGet.mockResolvedValue(withoutSubtypes());
      expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
        edges: [],
        coverage: 'partial',
        reason: 'no_service_nodes',
      });
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          notes: [expect.stringContaining('no node of the subtype service')],
        })
      );
    });

    it('stays complete, with a count of what was skipped, when only some ends are not services', async () => {
      const { reader, topologyGet, record } = setup();
      const { nodes, ...rest } = snapshot([
        ['web', 'db'],
        ['web', 'api'],
      ]);
      topologyGet.mockResolvedValue({
        ...rest,
        nodes: nodes.map((node) =>
          node.node_id === 'db' ? { ...node, subtype: 'database' } : node
        ),
      });
      expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
        edges: [stamped('web', 'api')],
        coverage: 'complete',
        in_topology: true,
      });
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          notes: [
            'source src-1: dependencies skipped because an end is unmatched or not a service: 1',
          ],
        })
      );
    });

    it('is partial, with a note, when the topology has no node at all', async () => {
      const { reader, topologyGet, record } = setup();
      topologyGet.mockResolvedValue(snapshot([]));
      expect(await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).toEqual({
        edges: [],
        coverage: 'partial',
        reason: 'no_topology',
      });
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          notes: ['source src-1: the topology has no node yet, so no edge is known'],
        })
      );
    });

    describe('services with no edge', () => {
      const noteOf = (call: unknown[]) => (call[0] as { notes?: string[] }).notes ?? [];

      it('are listed once, sorted, with the total, and the map stays complete', async () => {
        const { reader, topologyGet, record } = setup();
        topologyGet.mockResolvedValue(snapshot([['web', 'db']], false, ['payment', 'ledger']));
        expect((await reader.edgesOf({ service: 'web', sourceId: 'src-1' })).coverage).toBe(
          'complete'
        );
        expect(noteOf(record.mock.calls[0])).toEqual([
          'source src-1: services with no edge in the KI topology: 2 of 4 (ledger, payment)',
        ]);
      });

      it('are capped at max_note_services, with how many more there are', async () => {
        const { reader, topologyGet, record } = setup();
        const limit = DEPENDENCY_MAP_SETTINGS.max_note_services;
        const lonely = Array.from(
          { length: limit + 3 },
          (_, i) => `s${String(i).padStart(2, '0')}`
        );
        topologyGet.mockResolvedValue(snapshot([['web', 'db']], false, lonely));
        await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
        const [note] = noteOf(record.mock.calls[0]);
        expect(note).toContain(`${limit + 3} of ${limit + 5}`);
        expect(note).toContain(', +3 more)');
        expect(note).toContain(lonely[limit - 1]);
        expect(note).not.toContain(lonely[limit]);
      });

      it('are not repeated while the same, and are noted again when they change', async () => {
        const { reader, topologyGet, record, advanceMinutes } = setup();
        const refresh = async () => {
          advanceMinutes(DEPENDENCY_MAP_SETTINGS.refresh_minutes);
          await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
          await flush();
        };
        topologyGet.mockResolvedValue(snapshot([['web', 'db']], false, ['ledger']));
        await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
        await refresh();
        expect(record.mock.calls.map(noteOf)).toEqual([
          ['source src-1: services with no edge in the KI topology: 1 of 3 (ledger)'],
          [],
        ]);

        topologyGet.mockResolvedValue(snapshot([['web', 'db']], false, ['ledger', 'payment']));
        await refresh();
        await refresh();
        expect(noteOf(record.mock.calls[2])).toEqual([
          'source src-1: services with no edge in the KI topology: 2 of 4 (ledger, payment)',
        ]);
        expect(noteOf(record.mock.calls[3])).toEqual([]);
      });

      it('are not noted when every service has an edge, or the map has no service node', async () => {
        const { reader, topologyGet, record } = setup();
        await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
        expect(noteOf(record.mock.calls[0])).toEqual([]);

        const other = setup();
        other.topologyGet.mockResolvedValue({ ...snapshot([['web', 'db']]), nodes: [] });
        await other.reader.edgesOf({ service: 'web', sourceId: 'src-1' });
        expect(noteOf(other.record.mock.calls[0]).join()).not.toContain('services with no edge');
        expect(topologyGet).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('deadline', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('stops a refresh that outlives its deadline, whatever the caller does', async () => {
      const { reader, topologyGet, record, cache } = setup();
      topologyGet.mockImplementation(() => new Promise(() => {}));
      const pending = reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      // The caller gives up after the first-read wait; only the deadline ends the refresh.
      await jest.advanceTimersByTimeAsync(DEPENDENCY_MAP_SETTINGS.first_read_wait_seconds * 1000);
      expect(await pending).toEqual({ edges: [], coverage: 'unavailable' });
      expect(cache.get('default', 'src-1')?.refreshing).toBeDefined();
      expect(record).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(DEPENDENCY_MAP_SETTINGS.refresh_deadline_seconds * 1000);
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          notes: [expect.stringContaining('the refresh stopped (the refresh deadline passed)')],
        })
      );
      expect(cache.get('default', 'src-1')?.failures).toBe(1);
      expect(cache.get('default', 'src-1')?.refreshing).toBeUndefined();
    });

    it('answers unavailable after the first-read wait, and serves the map once the read lands', async () => {
      const { reader, topologyGet } = setup();
      let land: (snapshot: TopologySnapshotProperties) => void = () => {};
      topologyGet.mockImplementationOnce(
        () => new Promise<TopologySnapshotProperties>((resolve) => (land = resolve))
      );
      const pending = reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      await jest.advanceTimersByTimeAsync(DEPENDENCY_MAP_SETTINGS.first_read_wait_seconds * 1000);
      expect(await pending).toEqual({ edges: [], coverage: 'unavailable' });

      land(snapshot());
      await jest.advanceTimersByTimeAsync(0);
      const { edges, coverage } = await reader.edgesOf({ service: 'web', sourceId: 'src-1' });
      expect(coverage).toBe('complete');
      expect(edges).toHaveLength(1);
      expect(topologyGet).toHaveBeenCalledTimes(1);
    });
  });
});
