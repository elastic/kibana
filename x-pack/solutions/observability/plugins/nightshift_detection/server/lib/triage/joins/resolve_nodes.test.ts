/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { IDependencyMap } from '../../../../common/dependency_map';
import type { DetectionSignal } from '../../../../common/detection_signal';
import { resolveNodes } from './resolve_nodes';

const signalLinking = (
  groupHash: string,
  linked: string[],
  sourceId: string | null = 'src-1'
): DetectionSignal =>
  ({
    group_hash: groupHash,
    data: {
      ...(sourceId === null ? {} : { source_id: sourceId }),
      details: { linked_feature_ids: linked },
    },
  }) as unknown as DetectionSignal;

describe('resolveNodes', () => {
  const logger = loggingSystemMock.createLogger();

  const mapWith = (inTopology: (service: string) => boolean | undefined): IDependencyMap => ({
    edgesOf: jest.fn(async ({ service }) => ({
      edges: [],
      coverage: 'complete' as const,
      in_topology: inTopology(service),
    })),
    neighborhoodOf: jest.fn(),
  });

  it('drops the ids the topology says it lacks and keeps the ones it has or cannot tell', async () => {
    const dependencyMap = mapWith((service) =>
      service === 'db-config' ? false : service === 'cart' ? true : undefined
    );

    const nodes = await resolveNodes({
      signals: [signalLinking('a', ['db-config', 'cart', 'checkout'])],
      dependencyMap,
      logger,
    });

    expect(nodes.get('a')).toEqual(['cart', 'checkout']);
  });

  it('keeps an id whose lookup failed, and logs it', async () => {
    const dependencyMap: IDependencyMap = {
      edgesOf: async () => {
        throw new Error('map down');
      },
      neighborhoodOf: jest.fn(),
    };

    const nodes = await resolveNodes({
      signals: [signalLinking('a', ['cart'])],
      dependencyMap,
      logger,
    });

    expect(nodes.get('a')).toEqual(['cart']);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('map down'));
  });

  it('gives a signal with no source no node, without looking anything up', async () => {
    const dependencyMap = mapWith(() => true);

    const nodes = await resolveNodes({
      signals: [signalLinking('a', ['cart'], null)],
      dependencyMap,
      logger,
    });

    expect(nodes.get('a')).toEqual([]);
    expect(dependencyMap.edgesOf).not.toHaveBeenCalled();
  });
});
