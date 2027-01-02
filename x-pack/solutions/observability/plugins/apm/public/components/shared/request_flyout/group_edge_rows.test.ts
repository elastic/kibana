/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_GROUP_EDGE_CONNECTIONS,
  MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION,
  MAX_RESOURCE_LENGTH,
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
    resources: ['billing:8080'],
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
        resources: undefined,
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

  it('fills the request body up to 1MB, counting multi-byte characters', () => {
    const connections = Array.from({ length: 80 }, (_, index) =>
      connection({
        source: `service-${index}`,
        resources: Array.from({ length: 100 }, (__, i) => `${'é'.repeat(100)}-${index}-${i}`),
      })
    );
    const bytesOf = (requested: unknown[]) =>
      new TextEncoder().encode(JSON.stringify({ connections: requested })).length;

    const { connections: requested, positions } = buildGroupEdgeRequest(connections);

    expect(requested.length).toBeGreaterThan(0);
    expect(requested.length).toBeLessThan(connections.length);
    expect(bytesOf(requested)).toBeLessThanOrEqual(1024 * 1024);
    // The next connection is about the size of the last one, and would not have fit.
    expect(bytesOf([...requested, requested[requested.length - 1]])).toBeGreaterThan(1024 * 1024);
    expect(positions).toHaveLength(requested.length);
  });

  it('requests every caller of a resource group whose node id lists all of them', () => {
    const callers = Array.from({ length: 101 }, (_, index) => `${'c'.repeat(100)}${index}`);
    const target = `resourceGroup{${callers.join('|')}}`;

    const request = buildGroupEdgeRequest(
      callers.map((source) => connection({ source, target, sourceData: undefined }))
    );

    expect(request.connections).toHaveLength(callers.length);
    expect(request.resourcesTruncated).toBe(false);
    expect(JSON.stringify(request.connections)).not.toContain('resourceGroup');
  });

  it('leaves out a resource the route would reject and keeps the rest of the connection', () => {
    const request = buildGroupEdgeRequest([
      connection({ resources: ['r'.repeat(MAX_RESOURCE_LENGTH + 1), '', 'billing:8080'] }),
    ]);

    expect(request.connections).toEqual([{ serviceName: 'checkout', resources: ['billing:8080'] }]);
    expect(request.resourcesTruncated).toBe(true);
  });

  it('keeps the positions of the requested connections when others cannot be measured', () => {
    const request = buildGroupEdgeRequest([
      connection({ resources: [] }),
      connection({ resources: ['ledger:8080'] }),
      connection({ resources: ['r'.repeat(MAX_RESOURCE_LENGTH + 1)] }),
      connection({ resources: ['auth:8080'] }),
    ]);

    expect(request.connections.map(({ resources }) => resources)).toEqual([
      ['ledger:8080'],
      ['auth:8080'],
    ]);
    expect(request.positions).toEqual([1, 3]);
    // The connections left out have no totals to be incomplete.
    expect(request.resourcesTruncated).toBe(false);
  });

  it('fills the connection cap with connections that can be measured', () => {
    const request = buildGroupEdgeRequest([
      connection({ resources: [] }),
      ...Array.from({ length: MAX_GROUP_EDGE_CONNECTIONS + 1 }, () => connection()),
    ]);

    expect(request.connections).toHaveLength(MAX_GROUP_EDGE_CONNECTIONS);
    expect(request.positions[0]).toBe(1);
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
