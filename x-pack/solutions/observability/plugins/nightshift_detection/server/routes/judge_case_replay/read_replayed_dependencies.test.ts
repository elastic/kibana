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
  sourceId: string | null = 'src-1'
): DetectionSignal =>
  ({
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
    // `unknown-id` is a feature id that is no topology node.
    const edgesOf = jest.fn(async ({ service }: { service: string; sourceId: string }) => ({
      edges: [],
      coverage: 'complete' as const,
      in_topology: service !== 'unknown-id',
    }));
    const dependencyMap = { edgesOf, neighborhoodOf };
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

  it('reads one merged graph over the topology nodes a source signal links, once per edge', async () => {
    const { dependencyMap, neighborhoodOf, logger } = setup();
    neighborhoodOf.mockImplementation(async ({ service }) => ({
      ...GRAPH,
      root: service,
      // The shared edge is in both graphs.
      in_topology: true,
      coverage: service === 'cart' ? 'partial' : 'complete',
      ...(service === 'cart' ? { reason: 'stale' as const } : {}),
    }));
    const signal = {
      data: {
        entity: { type: 'source', name: 'src-1' },
        source_id: 'src-1',
        details: { linked_feature_ids: ['checkout', 'cart', 'checkout', 'unknown-id'] },
      },
    } as unknown as DetectionSignal;

    const [graph] = await readReplayedDependencies({ signals: [signal], dependencyMap, logger });

    // The id the topology lacks is not read, so the view agrees with join scoring.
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

  it('gives no result for a signal that is not about a service or names no source', async () => {
    const { dependencyMap, neighborhoodOf, logger } = setup();
    const result = await readReplayedDependencies({
      signals: [
        signalAbout({ type: 'source', name: 'src-1' }),
        signalAbout({ type: 'service', name: 'checkout' }, null),
      ],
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
      dependencyMap,
      logger,
    });
    expect(result).toEqual([undefined, GRAPH]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
