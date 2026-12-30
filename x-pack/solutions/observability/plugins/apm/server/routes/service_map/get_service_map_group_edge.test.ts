/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import { MAX_GROUP_EDGE_PAGES, getServiceMapGroupEdge } from './get_service_map_group_edge';
import { MAX_GROUP_EDGE_RESOURCES } from './group_edge_stats';

const START = new Date('2021-01-01T00:00:00.000Z').getTime();
const END = new Date('2021-01-01T00:10:00.000Z').getTime();

function page(service: string, length: number) {
  const buckets = Array.from({ length }, (_, index) => ({
    key: { service, resource: `resource-${index}` },
    calls: { value: 1 },
    successful: { count: { value: 1 } },
    known: { count: { value: 1 } },
  }));
  return { aggregations: { pairs: { buckets, after_key: buckets[buckets.length - 1]?.key } } };
}

function getStats(search: jest.Mock, serviceNames: string[]) {
  return getServiceMapGroupEdge({
    apmEventClient: { search } as unknown as APMEventClient,
    start: START,
    end: END,
    environment: 'production',
    connections: serviceNames.map((serviceName) => ({ serviceName, resources: ['resource-0'] })),
  });
}

describe('getServiceMapGroupEdge', () => {
  it('reads the next page from the last key of a full one', async () => {
    const search = jest
      .fn()
      .mockResolvedValueOnce(page('cart', MAX_GROUP_EDGE_RESOURCES))
      .mockResolvedValueOnce(page('checkout', 1));

    const result = await getStats(search, ['cart', 'checkout', 'idle']);

    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[0][1].aggs.pairs.composite.after).toBeUndefined();
    expect(search.mock.calls[1][1].aggs.pairs.composite.after).toEqual({
      service: 'cart',
      resource: `resource-${MAX_GROUP_EDGE_RESOURCES - 1}`,
    });
    expect(result.partial).toBe(false);
    expect(result.stats.map(({ calls }) => calls)).toEqual([1, 1, 0]);
  });

  it('stops at the page limit and leaves out the services it did not finish', async () => {
    const search = jest.fn().mockResolvedValue(page('cart', MAX_GROUP_EDGE_RESOURCES));

    const result = await getStats(search, ['auth', 'cart', 'checkout']);

    expect(search).toHaveBeenCalledTimes(MAX_GROUP_EDGE_PAGES);
    expect(result).toMatchObject({ partial: true, totalConnections: 3, coveredConnections: 1 });
    expect(result.stats.map(({ index }) => index)).toEqual([0]);
  });
});
