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

function connection(
  source: string,
  target: string,
  resources: string[],
  serviceName = source
): GroupEdgeConnectionInput {
  return { source, target, serviceName, resources };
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
        `target-${index}`,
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
      connection('checkout', 'billing', ['billing:8080']),
      connection('checkout', 'ledger', ['ledger:8080']),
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
        source: 'checkout',
        target: 'billing',
        calls: 80,
        throughput: 80 / MINUTES,
        failureRate: 0,
      },
      {
        source: 'checkout',
        target: 'ledger',
        calls: 20,
        throughput: 20 / MINUTES,
        failureRate: 0.75,
      },
    ]);
    expect(result.summary).toEqual({
      calls: 100,
      sourceCount: 1,
      targetCount: 2,
      throughput: 100 / MINUTES,
      failureRate: 0.15,
    });
  });

  it('leaves a connection with no known outcome out of the failure rate', () => {
    const connections = [
      connection('checkout', 'billing', ['billing:8080']),
      connection('cart', 'idle', ['idle:8080']),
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
    expect(result.summary.sourceCount).toBe(2);
    expect(result.summary.targetCount).toBe(2);
  });
});
