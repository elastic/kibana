/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GroupEdgeCallBucket, GroupEdgeConnectionInput } from './group_edge_stats';
import {
  MAX_GROUP_EDGE_RESOURCES,
  buildGroupEdgeStats,
  selectGroupEdgeConnections,
} from './group_edge_stats';

const START = new Date('2021-01-01T00:00:00.000Z').getTime();
const END = new Date('2021-01-01T00:10:00.000Z').getTime();
const MINUTES = 10;

function connection(serviceName: string, resources: string[]): GroupEdgeConnectionInput {
  return { serviceName, resources };
}

function bucket(
  serviceName: string,
  resource: string,
  calls: number,
  successfulCalls: number,
  knownOutcomeCalls = calls
): GroupEdgeCallBucket {
  return { serviceName, resource, calls, successfulCalls, knownOutcomeCalls };
}

describe('group edge stats', () => {
  it('stops once the distinct resource cap is full and marks the selection partial', () => {
    const perConnection = 100;
    const fitting = MAX_GROUP_EDGE_RESOURCES / perConnection;
    const connections = Array.from({ length: fitting + 1 }, (_, index) =>
      connection(
        `service-${index}`,
        Array.from({ length: perConnection }, (__, resource) => `s${index}-r${resource}`)
      )
    );

    const selected = selectGroupEdgeConnections(connections);

    expect(selected.partial).toBe(true);
    expect(selected.connections).toHaveLength(fitting);
    expect(selected.totalConnections).toBe(connections.length);
  });

  it('attributes each pair by its service and resources, and the summary matches the rows', () => {
    const connections = [
      connection('checkout', ['billing:8080']),
      connection('checkout', ['ledger:8080']),
    ];
    const selected = selectGroupEdgeConnections(connections);
    const result = buildGroupEdgeStats({
      connections: selected.connections,
      buckets: [
        bucket('checkout', 'billing:8080', 80, 80),
        bucket('checkout', 'ledger:8080', 20, 5),
        bucket('someone-else', 'billing:8080', 1000, 1000),
      ],
      start: START,
      end: END,
      totalConnections: selected.totalConnections,
      partial: selected.partial,
    });

    expect(result.stats).toEqual([
      {
        index: 0,
        calls: 80,
        throughput: 80 / MINUTES,
        failureRate: 0,
      },
      {
        index: 1,
        calls: 20,
        throughput: 20 / MINUTES,
        failureRate: 0.75,
      },
    ]);
    expect(result.summary).toEqual({
      calls: 100,
      throughput: 100 / MINUTES,
      failureRate: 0.15,
    });
  });

  it('leaves a connection with no known outcome out of the failure rate', () => {
    const connections = [
      connection('checkout', ['billing:8080']),
      connection('cart', ['idle:8080']),
    ];
    const result = buildGroupEdgeStats({
      connections,
      buckets: [bucket('checkout', 'billing:8080', 10, 8)],
      start: START,
      end: END,
      totalConnections: connections.length,
      partial: false,
    });

    expect(result.stats[1]).toMatchObject({ calls: 0, failureRate: null });
    expect(result.summary.calls).toBe(10);
    expect(result.summary.failureRate).toBe(0.2);
  });

  it('leaves out the connections of the services that were not fully read', () => {
    // UTF-8 puts the emoji last. JS compares UTF-16 units, and would put it before the other one.
    const connections = [
      connection('\u{1F600}', ['c']),
      connection('cart', ['a']),
      connection('checkout', ['a']),
      connection('\uFF5E', ['c']),
    ];

    const readUpTo = (firstUnreadService: string) =>
      buildGroupEdgeStats({
        connections,
        buckets: [bucket('cart', 'a', 10, 10), bucket('checkout', 'a', 5, 5)],
        start: START,
        end: END,
        totalConnections: connections.length,
        partial: false,
        firstUnreadService,
      });

    const result = readUpTo('checkout');
    expect(result.stats.map(({ index }) => index)).toEqual([1]);
    expect(result.summary.calls).toBe(10);
    expect(result).toMatchObject({ partial: true, coveredConnections: 1, totalConnections: 4 });

    expect(readUpTo('\u{1F600}').stats.map(({ index }) => index)).toEqual([1, 2, 3]);
  });

  it('stops once the pairs would fill one page', () => {
    const resources = Array.from({ length: 101 }, (_, index) => `resource-${index}`);
    const fitting = Math.floor(MAX_GROUP_EDGE_RESOURCES / resources.length);
    const connections = Array.from({ length: fitting + 6 }, (_, index) =>
      connection(`service-${index}`, resources)
    );

    const selected = selectGroupEdgeConnections(connections);

    expect(selected.partial).toBe(true);
    expect(selected.connections).toHaveLength(fitting);
    expect(selected.totalConnections).toBe(connections.length);
  });
});
