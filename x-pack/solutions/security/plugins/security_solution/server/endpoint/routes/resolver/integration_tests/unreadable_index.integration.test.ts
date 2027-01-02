/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Client } from '@elastic/elasticsearch';
import type { IScopedClusterClient } from '@kbn/core/server';
import type { EsTestCluster } from '@kbn/test';
import { createTestEsCluster } from '@kbn/test';
import { ToolingLog } from '@kbn/tooling-log';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import { EventsQuery } from '../queries/events';
import { DescendantsQuery } from '../tree/queries/descendants';
import { LifecycleQuery } from '../tree/queries/lifecycle';
import { StatsQuery } from '../tree/queries/stats';
import { PaginationBuilder } from '../utils/pagination';

const READABLE_INDEX = 'resolver-readable-events';
const UNREADABLE_INDEX = 'resolver-unreadable-alerts';
const ROLE = 'resolver_without_alerts_access';
const USER = 'resolver-without-alerts-access';
const PASSWORD = 'changeme-resolver';
const PARENT = 'parent-1';
const CHILD = 'child-1';
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);

const schema = {
  id: 'process.entity_id',
  parent: 'process.parent.entity_id',
  name: 'process.name',
};
const timeRange = {
  from: new Date(T0 - 60_000).toISOString(),
  to: new Date(T0 + 60 * 60_000).toISOString(),
};
const indexPatterns = [READABLE_INDEX, UNREADABLE_INDEX];

describe('Resolver queries as a user who cannot read one of the requested concrete indices', () => {
  let esServer: EsTestCluster;
  let restrictedClient: Client;
  let scopedClient: IScopedClusterClient;

  beforeAll(async () => {
    esServer = createTestEsCluster({
      log: new ToolingLog({ writeTo: process.stdout, level: 'info' }),
    });
    await esServer.start();
    const adminClient = esServer.getClient();

    const mappings = {
      properties: {
        '@timestamp': { type: 'date' as const },
        event: {
          properties: {
            id: { type: 'keyword' as const },
            kind: { type: 'keyword' as const },
            category: { type: 'keyword' as const },
          },
        },
        process: {
          properties: {
            name: { type: 'keyword' as const },
            entity_id: { type: 'keyword' as const },
            parent: { properties: { entity_id: { type: 'keyword' as const } } },
          },
        },
      },
    };
    await adminClient.indices.create({ index: READABLE_INDEX, mappings });
    await adminClient.indices.create({ index: UNREADABLE_INDEX, mappings });

    const processEvent = (
      id: string,
      entityId: string,
      parentId?: string,
      category = 'process'
    ) => ({
      '@timestamp': new Date(T0).toISOString(),
      event: { id, kind: 'event', category: [category] },
      process: {
        name: `${entityId}.exe`,
        entity_id: entityId,
        ...(parentId ? { parent: { entity_id: parentId } } : {}),
      },
    });
    const { errors } = await adminClient.bulk({
      refresh: 'wait_for',
      operations: [
        { index: { _index: READABLE_INDEX } },
        processEvent('event-parent', PARENT),
        { index: { _index: READABLE_INDEX } },
        processEvent('event-child', CHILD, PARENT),
        { index: { _index: READABLE_INDEX } },
        processEvent('event-file', PARENT, undefined, 'file'),
        { index: { _index: UNREADABLE_INDEX } },
        processEvent('alert-parent', PARENT),
      ],
    });
    expect(errors).toBe(false);

    await adminClient.security.putRole({
      name: ROLE,
      indices: [{ names: [READABLE_INDEX], privileges: ['read'] }],
    });
    await adminClient.security.putUser({ username: USER, password: PASSWORD, roles: [ROLE] });

    const node = new URL(esServer.getHostUrls()[0]);
    node.username = '';
    node.password = '';
    restrictedClient = new Client({
      node: node.toString(),
      auth: { username: USER, password: PASSWORD },
    });
    scopedClient = { asCurrentUser: restrictedClient } as unknown as IScopedClusterClient;
  });

  afterAll(async () => {
    await restrictedClient?.close();
    await esServer?.stop();
  });

  it('is rejected by Elasticsearch when the unreadable index is named without ignore_unavailable', async () => {
    await expect(restrictedClient.search({ index: indexPatterns })).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('lets the lifecycle query skip the unreadable index and still find the process', async () => {
    const result = await new LifecycleQuery({
      schema,
      indexPatterns,
      timeRange,
      isInternalRequest: false,
    }).search(scopedClient, [PARENT]);

    expect(result.map((node) => node[schema.id])).toEqual([[PARENT]]);
  });

  it('lets the descendants query skip the unreadable index and still find the child', async () => {
    const result = await new DescendantsQuery({
      schema,
      indexPatterns,
      timeRange,
      isInternalRequest: false,
    }).search(scopedClient, [PARENT], 10);

    expect(result.map((node) => node[schema.id])).toEqual([[CHILD]]);
  });

  it('lets the stats query skip the unreadable index and still count the related events', async () => {
    const { eventStats } = await new StatsQuery({
      schema,
      indexPatterns,
      timeRange,
      isInternalRequest: false,
      agentId: undefined,
    }).search(scopedClient, [PARENT], undefined, false);

    expect(eventStats?.[PARENT]?.total).toBe(1);
  });

  it('lets the events query skip the unreadable index and still return the readable events', async () => {
    const events = await new EventsQuery({
      indexPatterns,
      timeRange,
      pagination: PaginationBuilder.createBuilder(10),
    }).search(scopedClient, { filter: JSON.stringify({ term: { [schema.id]: PARENT } }) }, {
      find: jest.fn(),
    } as unknown as AlertsClient);

    expect(events).toHaveLength(2);
    expect(new Set(events.map((event) => (event as { _index: string })._index))).toEqual(
      new Set([READABLE_INDEX])
    );
  });
});
