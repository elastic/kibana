/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { DependencyGraph } from '../../../common/dependency_map';
import type { DetectionSignal } from '../../../common/detection_signal';
import { readReplayedDependencies } from './read_replayed_dependencies';

const signalAbout = (
  entity: DetectionSignal['data']['entity'],
  sourceId: string | null = 'src-1',
  groupHash = `hash-${entity.type}-${entity.name}-${sourceId}`
): DetectionSignal =>
  ({
    group_hash: groupHash,
    data: { entity, ...(sourceId === null ? {} : { source_id: sourceId }) },
  }) as unknown as DetectionSignal;

const GRAPH: DependencyGraph = {
  root: 'checkout',
  edges: [
    {
      source: 'checkout',
      target: 'db',
      kind: 'ki',
      corroborated: false,
      observed_at: 1,
      direction: 'downstream',
    },
  ],
  coverage: 'complete',
};

describe('readReplayedDependencies', () => {
  const setup = () => {
    const neighborhoodOf = jest.fn(
      async (_params: { service: string; sourceId: string; depth: number }) => GRAPH
    );
    const dependencyMap = { edgesOf: jest.fn(), neighborhoodOf };
    const logger = loggingSystemMock.createLogger();
    return { dependencyMap, neighborhoodOf, logger };
  };

  it('reads the graph of a service entity, in its source, in the order of the signals', async () => {
    const { dependencyMap, neighborhoodOf, logger } = setup();
    const result = await readReplayedDependencies({
      signals: [
        signalAbout({ type: 'service', name: 'checkout' }, 'src-1'),
        signalAbout({ type: 'service', name: 'cart' }, 'src-2'),
      ],
      nodes: new Map(),
      dependencyMap,
      logger,
    });
    expect(result).toEqual([GRAPH, GRAPH]);
    expect(neighborhoodOf).toHaveBeenNthCalledWith(1, {
      service: 'checkout',
      sourceId: 'src-1',
      depth: 3,
    });
    expect(neighborhoodOf).toHaveBeenNthCalledWith(2, {
      service: 'cart',
      sourceId: 'src-2',
      depth: 3,
    });
  });

  it('reads one merged graph over the nodes of a source signal, once per edge', async () => {
    const { dependencyMap, neighborhoodOf, logger } = setup();
    neighborhoodOf.mockImplementation(async ({ service }) => ({
      ...GRAPH,
      root: service,
      // The shared edge is in both graphs.
      in_topology: true,
      coverage: service === 'cart' ? 'partial' : 'complete',
      ...(service === 'cart' ? { reason: 'stale' as const } : {}),
    }));
    const signal = signalAbout({ type: 'source', name: 'src-1' }, 'src-1', 'linking');

    const [graph] = await readReplayedDependencies({
      signals: [signal],
      nodes: new Map([['linking', ['checkout', 'cart', 'checkout']]]),
      dependencyMap,
      logger,
    });

    expect(neighborhoodOf).toHaveBeenCalledTimes(2);
    expect(graph).toEqual(
      expect.objectContaining({
        root: 'cart, checkout',
        edges: GRAPH.edges,
        coverage: 'partial',
        reason: 'stale',
        in_topology: true,
      })
    );
  });

  it('leaves in_topology unset on a merged graph when no read reports it', async () => {
    const { dependencyMap, logger } = setup();
    const [graph] = await readReplayedDependencies({
      signals: [signalAbout({ type: 'source', name: 'src-1' }, 'src-1', 'linking')],
      nodes: new Map([['linking', ['cart', 'checkout']]]),
      dependencyMap,
      logger,
    });
    expect(graph).not.toHaveProperty('in_topology');
  });

  it('gives no result for a signal that is not about a service or names no source', async () => {
    const { dependencyMap, neighborhoodOf, logger } = setup();
    const result = await readReplayedDependencies({
      signals: [
        signalAbout({ type: 'source', name: 'src-1' }),
        signalAbout({ type: 'service', name: 'checkout' }, null),
      ],
      nodes: new Map(),
      dependencyMap,
      logger,
    });
    expect(result).toEqual([undefined, undefined]);
    expect(neighborhoodOf).not.toHaveBeenCalled();
  });

  it('gives no result for a failed read, logs it, and keeps the others', async () => {
    const { dependencyMap, neighborhoodOf, logger } = setup();
    neighborhoodOf.mockRejectedValueOnce(new Error('boom'));
    const result = await readReplayedDependencies({
      signals: [
        signalAbout({ type: 'service', name: 'checkout' }),
        signalAbout({ type: 'service', name: 'cart' }),
      ],
      nodes: new Map(),
      dependencyMap,
      logger,
    });
    expect(result).toEqual([undefined, GRAPH]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  it('marks a merged graph partial when one node failed to read', async () => {
    const { dependencyMap, neighborhoodOf, logger } = setup();
    neighborhoodOf.mockRejectedValueOnce(new Error('boom'));
    const [graph] = await readReplayedDependencies({
      signals: [signalAbout({ type: 'source', name: 'src-1' }, 'src-1', 'linking')],
      nodes: new Map([['linking', ['cart', 'checkout']]]),
      dependencyMap,
      logger,
    });
    expect(graph).toEqual(expect.objectContaining({ root: 'checkout', coverage: 'partial' }));
  });
});
