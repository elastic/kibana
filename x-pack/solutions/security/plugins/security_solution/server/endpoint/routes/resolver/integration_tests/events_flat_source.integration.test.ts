/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { IScopedClusterClient } from '@kbn/core/server';
import type { EsTestCluster } from '@kbn/test';
import { createTestEsCluster } from '@kbn/test';
import { ToolingLog } from '@kbn/tooling-log';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import { eventIDSafeVersion } from '../../../../../common/endpoint/models/event';
import { EventsQuery } from '../queries/events';
import { PaginationBuilder } from '../utils/pagination';

const TEST_INDEX = 'resolver-flat-source-events';
const NODE = 'node-1';
const PAGE_SIZE = 10;
const EVENT_COUNT = 25;
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);

const timeRange = {
  from: new Date(T0 - 60_000).toISOString(),
  to: new Date(T0 + 60 * 60_000).toISOString(),
};

describe('EventsQuery against a logsdb_columnar index', () => {
  let esServer: EsTestCluster;
  let rawClient: Client;
  const alertsClient = { find: jest.fn() } as unknown as AlertsClient;

  const createQuery = (cursor?: string) =>
    new EventsQuery({
      indexPatterns: TEST_INDEX,
      timeRange,
      pagination: PaginationBuilder.createBuilder(PAGE_SIZE, cursor),
    });

  const searchPage = async (cursor?: string) => {
    const client = { asCurrentUser: rawClient } as unknown as IScopedClusterClient;
    const events = await createQuery(cursor).search(
      client,
      { filter: JSON.stringify({ term: { 'process.entity_id': NODE } }) },
      alertsClient
    );
    return { events, nextEvent: PaginationBuilder.buildCursorRequestLimit(PAGE_SIZE, events) };
  };

  beforeAll(async () => {
    esServer = createTestEsCluster({
      log: new ToolingLog({ writeTo: process.stdout, level: 'info' }),
    });
    await esServer.start();
    rawClient = esServer.getClient();

    await rawClient.indices.create({
      index: TEST_INDEX,
      settings: { index: { mode: 'logsdb_columnar' } },
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          event: {
            properties: {
              id: { type: 'keyword' },
              kind: { type: 'keyword' },
              category: { type: 'keyword' },
            },
          },
          process: { properties: { entity_id: { type: 'keyword' } } },
        },
      },
    });
    // Nested documents. The logsdb_columnar index returns them with flat dotted keys in `_source`.
    const { errors } = await rawClient.bulk({
      refresh: 'wait_for',
      operations: Array.from({ length: EVENT_COUNT }, (_, i) => [
        { index: { _index: TEST_INDEX } },
        {
          '@timestamp': new Date(T0 + i * 1000).toISOString(),
          event: {
            id: `event-${String(i).padStart(2, '0')}`,
            kind: 'event',
            category: 'file',
          },
          process: { entity_id: NODE },
        },
      ]).flat(),
    });
    expect(errors).toBe(false);
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  it('gets a flat _source from Elasticsearch for the nested documents', async () => {
    const { hits } = await rawClient.search({ index: TEST_INDEX, size: 1 });

    expect(hits.hits[0]._source).toHaveProperty(['event.id']);
    expect(hits.hits[0]._source).not.toHaveProperty('event');
  });

  it('returns events with readable ids and a second page of different events', async () => {
    const first = await searchPage();

    expect(first.events).toHaveLength(PAGE_SIZE);
    first.events.forEach((event) => expect(eventIDSafeVersion(event)).toEqual(expect.any(String)));
    expect(first.nextEvent).not.toBeNull();

    const second = await searchPage(first.nextEvent as string);

    expect(second.events).toHaveLength(PAGE_SIZE);
    second.events.forEach((event) => expect(eventIDSafeVersion(event)).toEqual(expect.any(String)));
    const firstIds = first.events.map(eventIDSafeVersion);
    const secondIds = second.events.map(eventIDSafeVersion);
    expect(secondIds.filter((id) => firstIds.includes(id))).toEqual([]);
  });
});
