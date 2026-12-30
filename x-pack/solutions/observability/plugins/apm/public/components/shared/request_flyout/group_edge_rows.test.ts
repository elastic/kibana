/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION,
  MAX_SERVICE_NAME_LENGTH,
} from '@kbn/apm-api-shared';
import type { ServiceGroupConnection } from '../../../../common/service_map';
import {
  buildGroupEdgeRequest,
  filterGroupEdgeRows,
  sortGroupEdgeRows,
  type GroupEdgeRow,
} from './group_edge_rows';

function connection(overrides: Partial<ServiceGroupConnection> = {}): ServiceGroupConnection {
  return {
    source: 'checkout',
    target: 'billing',
    sourceLabel: 'checkout',
    targetLabel: 'billing',
    sourceData: {
      id: 'checkout',
      'service.name': 'checkout',
      'agent.name': 'nodejs',
      'service.environment': 'production',
    },
    ...overrides,
  };
}

function row(overrides: Partial<GroupEdgeRow> = {}): GroupEdgeRow {
  const source = overrides.source ?? 'checkout';
  const target = overrides.target ?? 'billing';
  return {
    source,
    target,
    sourceLabel: source,
    targetLabel: target,
    calls: 0,
    throughput: 0,
    failureRate: null,
    connection: connection({ source, target, sourceLabel: source, targetLabel: target }),
    ...overrides,
  };
}

describe('group edge rows', () => {
  it('uses the member id when a resource group dropped sourceData', () => {
    const request = buildGroupEdgeRequest([
      connection({
        source: 'longcaller',
        target: 'resources',
        sourceLabel: 'longcaller',
        targetLabel: '4 resources',
        sourceData: undefined,
        isGrouped: true,
        groupedConnections: [
          { id: 'long-api-1', label: 'long-api-1' },
          { id: 'long-api-2', label: 'long-api-2' },
        ],
      }),
    ]);

    expect(request.connections).toEqual([
      {
        source: 'longcaller',
        target: 'resources',
        serviceName: 'longcaller',
        resources: ['long-api-1', 'long-api-2'],
      },
    ]);
  });

  it('skips a connection that has source data but no service name', () => {
    const request = buildGroupEdgeRequest([
      connection({
        source: '>orders',
        sourceData: {
          id: '>orders',
          'span.destination.service.resource': 'orders',
          'span.type': 'messaging',
          'span.subtype': 'kafka',
        },
      }),
    ]);

    expect(request.connections).toEqual([]);
  });

  it('stops before the request body passes 1MB', () => {
    const resource = 'r'.repeat(200);
    const connections = Array.from({ length: 80 }, (_, index) =>
      connection({
        source: `service-${index}`,
        target: 'downstream',
        resources: Array.from({ length: 100 }, () => `${resource}-${index}`),
      })
    );

    const request = buildGroupEdgeRequest(connections);
    const bytes = new TextEncoder().encode(
      JSON.stringify({ connections: request.connections })
    ).length;

    expect(bytes).toBeLessThanOrEqual(1024 * 1024);
    expect(request.connections.length).toBeGreaterThan(0);
    expect(request.omitted).toBe(connections.length - request.connections.length);
  });

  it('leaves out a connection whose node id is past the route limit', () => {
    const request = buildGroupEdgeRequest([
      connection({ target: 't'.repeat(MAX_SERVICE_NAME_LENGTH + 1) }),
      connection({ target: 'ledger' }),
    ]);

    expect(request.connections.map((item) => item.target)).toEqual(['ledger']);
    expect(request.resourcesTruncated).toBe(true);
  });

  it('trims resources to the route cap', () => {
    const request = buildGroupEdgeRequest([
      connection({
        resources: Array.from(
          { length: MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION + 3 },
          (_, index) => `resource-${index}`
        ),
      }),
    ]);

    expect(request.resourcesTruncated).toBe(true);
    expect(request.omitted).toBe(0);
    expect(request.connections[0].resources).toHaveLength(MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION);
  });

  it('sorts failing rows first and then the busiest', () => {
    const rows = [
      row({ source: 'cart', target: 'ledger', throughput: 10, failureRate: 0 }),
      row({ source: 'checkout', target: 'billing', throughput: 1, failureRate: 0.5 }),
      row({ source: 'checkout', target: 'quiet', throughput: 4, failureRate: null }),
      row({ source: 'front', target: 'auth', throughput: 8, failureRate: 0.5 }),
    ];

    expect(sortGroupEdgeRows(rows).map((item) => `${item.source} → ${item.target}`)).toEqual([
      'front → auth',
      'checkout → billing',
      'cart → ledger',
      'checkout → quiet',
    ]);
  });

  it('searches by service name and can keep only failing rows', () => {
    const rows = sortGroupEdgeRows([
      row({ source: 'cart', target: 'ledger', throughput: 10, failureRate: 0 }),
      row({ source: 'checkout', target: 'billing', throughput: 1, failureRate: 0.5 }),
    ]);

    expect(filterGroupEdgeRows(rows, { search: 'LEDGER', failingOnly: false })).toEqual([rows[1]]);
    expect(
      filterGroupEdgeRows(rows, { search: '', failingOnly: true }).map((item) => item.target)
    ).toEqual(['billing']);
  });
});
