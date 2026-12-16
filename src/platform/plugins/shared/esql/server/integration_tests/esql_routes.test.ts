/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  LOOKUP_INDEX_RECREATE_ROUTE,
  JOIN_INDICES_AUTOCOMPLETE_ROUTE,
  TIMESERIES_INDICES_AUTOCOMPLETE_ROUTE,
  VIEWS_BULK_DELETE_ROUTE,
  VIEWS_ROUTE,
} from '@kbn/esql-types';
import { EsqlServiceTestbed } from './testbed';

const getViewRoute = (name: string) => `${VIEWS_ROUTE}/${encodeURIComponent(name)}`;

describe('ESQL routes', () => {
  const testbed = new EsqlServiceTestbed();

  beforeAll(async () => {
    await testbed.start();
    await testbed.setupLookupIndices();
    await testbed.setupTimeseriesIndices();
    await testbed.setupClosedLookupIndex();
  });

  afterAll(async () => {
    await testbed.stop();
  });

  it('can load ES|QL Autocomplete/Validation indices for JOIN command', async () => {
    const url = JOIN_INDICES_AUTOCOMPLETE_ROUTE;
    const result = await testbed.GET(url).send().expect(200);

    const item1 = result.body.indices.find((item: any) => item.name === 'lookup_index1');
    const item2 = result.body.indices.find((item: any) => item.name === 'lookup_index2');

    expect(item1).toMatchObject({
      name: 'lookup_index1',
      mode: 'Lookup',
      aliases: [],
    });

    item2.aliases.sort();

    expect(item2).toMatchObject({
      name: 'lookup_index2',
      mode: 'Lookup',
      aliases: ['lookup_index2_alias1', 'lookup_index2_alias2'],
    });
  });

  it('returns closed lookup indices with status: closed in JOIN indices response', async () => {
    const url = JOIN_INDICES_AUTOCOMPLETE_ROUTE;
    const result = await testbed.GET(url).send().expect(200);

    const closedItem = result.body.indices.find((item: any) => item.name === 'closed_lookup_index');

    expect(closedItem).toMatchObject({
      name: 'closed_lookup_index',
      mode: 'Lookup',
      isClosed: true,
    });
  });

  it('does not include closed lookup indices in sources endpoint', async () => {
    const url = '/internal/esql/autocomplete/sources/local';
    const result = await testbed.GET(url).send().expect(200);

    const closedItem = result.body.find((item: any) => item.name === 'closed_lookup_index');
    expect(closedItem).toBeUndefined();
  });

  it('can load ES|QL Autocomplete/Validation indices for TS command', async () => {
    const url = TIMESERIES_INDICES_AUTOCOMPLETE_ROUTE;
    const result = await testbed.GET(url).send().expect(200);

    const item1 = result.body.indices.find((item: any) => item.name === 'ts_index1');
    const item2 = result.body.indices.find((item: any) => item.name === 'ts_index2');

    expect(item1).toMatchObject({
      name: 'ts_index1',
      mode: 'Timeseries',
      aliases: [],
    });

    item2.aliases.sort();

    expect(item2).toMatchObject({
      name: 'ts_index2',
      mode: 'Timeseries',
      aliases: ['ts_index2_alias1', 'ts_index2_alias2'],
    });
  });

  it('can load the sources endpoints', async () => {
    const url = '/internal/esql/autocomplete/sources/local';
    const result = await testbed.GET(url).send().expect(200);

    expect(result.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'lookup_index1', type: 'Lookup' }),
        expect.objectContaining({ name: 'lookup_index2', type: 'Lookup' }),
        expect.objectContaining({ name: 'ts_index1', type: 'Timeseries' }),
        expect.objectContaining({ name: 'ts_index2', type: 'Timeseries' }),
      ])
    );
  });

  it('can load ES|QL views (GET /internal/esql/views)', async () => {
    const url = '/internal/esql/views';
    const result = await testbed.GET(url).send().expect(200);

    expect(result.body).toHaveProperty('views');
    expect(Array.isArray(result.body.views)).toBe(true);
    result.body.views.forEach((view: { name: string; query: string }) => {
      expect(view).toHaveProperty('name');
      expect(view).toHaveProperty('query');
      expect(typeof view.name).toBe('string');
      expect(typeof view.query).toBe('string');
    });
  });

  it('can strictly load ES|QL views for management (GET /internal/esql/views)', async () => {
    const url = '/internal/esql/views?strict=true';
    const result = await testbed.GET(url).send().expect(200);

    expect(result.body).toHaveProperty('views');
    expect(Array.isArray(result.body.views)).toBe(true);
    result.body.views.forEach((view: { name: string; query: string }) => {
      expect(view).toHaveProperty('name');
      expect(view).toHaveProperty('query');
      expect(typeof view.name).toBe('string');
      expect(typeof view.query).toBe('string');
    });
  });

  it('supports the ES|QL view CRUD lifecycle with descriptions', async () => {
    const viewName = 'kibana-esql-route-test';
    const viewRoute = getViewRoute(viewName);

    try {
      await testbed
        .PUT(viewRoute)
        .send({
          query: 'ROW value = 1',
          description: 'Integration test view',
        })
        .expect(200, { acknowledged: true });

      const createdView = await testbed.GET(viewRoute).send().expect(200);
      expect(createdView.body).toEqual({
        name: viewName,
        query: 'ROW value = 1',
        description: 'Integration test view',
      });

      await testbed
        .PUT(viewRoute)
        .send({
          query: 'ROW value = 2',
          description: 'Updated integration test view',
        })
        .expect(200, { acknowledged: true });

      const updatedView = await testbed.GET(viewRoute).send().expect(200);
      expect(updatedView.body).toEqual({
        name: viewName,
        query: 'ROW value = 2',
        description: 'Updated integration test view',
      });

      await testbed.DELETE(viewRoute).send().expect(200, { acknowledged: true });
      await testbed.GET(viewRoute).send().expect(404);
    } finally {
      await testbed
        .esClient()
        .esql.deleteView({ name: viewName })
        .catch(() => undefined);
    }
  });

  it('bulk deletes ES|QL views', async () => {
    const viewNames = ['kibana-esql-bulk-route-test-1', 'kibana-esql-bulk-route-test-2'];

    try {
      await Promise.all(
        viewNames.map((name) =>
          testbed.PUT(getViewRoute(name)).send({ query: 'ROW value = 1' }).expect(200)
        )
      );

      await testbed
        .POST(VIEWS_BULK_DELETE_ROUTE)
        .send({ names: viewNames })
        .expect(200, { acknowledged: true });

      await Promise.all(
        viewNames.map((name) => testbed.GET(getViewRoute(name)).send().expect(404))
      );
    } finally {
      await testbed
        .esClient()
        .esql.deleteView({ name: viewNames })
        .catch(() => undefined);
    }
  });

  it('can load ES|QL datasets (GET /internal/esql/datasets)', async () => {
    const url = '/internal/esql/datasets';
    const result = await testbed.GET(url).send().expect(200);

    expect(result.body).toHaveProperty('datasets');
    expect(Array.isArray(result.body.datasets)).toBe(true);
    result.body.datasets.forEach(
      (dataset: {
        name: string;
        data_source: string;
        resource: string;
        description?: string;
        settings?: Record<string, unknown>;
      }) => {
        expect(dataset).toHaveProperty('name');
        expect(dataset).toHaveProperty('data_source');
        expect(dataset).toHaveProperty('resource');
        expect(typeof dataset.name).toBe('string');
        expect(typeof dataset.data_source).toBe('string');
        expect(typeof dataset.resource).toBe('string');
        if (dataset.description !== undefined) {
          expect(typeof dataset.description).toBe('string');
        }
        if (dataset.settings !== undefined) {
          expect(typeof dataset.settings).toBe('object');
          expect(Array.isArray(dataset.settings)).toBe(false);
        }
      }
    );
  });

  it('can load the inference endpoints by type', async () => {
    const url = '/internal/esql/autocomplete/inference_endpoints/rerank';
    const result = await testbed.GET(url).send().expect(200);

    const rerankInferenceEndpoint = result.body.inferenceEndpoints[0];

    expect(rerankInferenceEndpoint).toMatchObject({
      inference_id: '.rerank-v1-elasticsearch',
      task_type: 'rerank',
    });
  });

  describe('get timefield route', () => {
    const url = '/internal/esql/get_timefield';

    it('should return the time field when specified in the query', async () => {
      const query = 'FROM lookup_index1 | WHERE my_time_field >= ?_tstart';
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe('my_time_field');
    });

    it('should return @timestamp when no time field in query but index has @timestamp', async () => {
      const indexName = 'test_timefield_index';
      const client = testbed.esClient();

      await client.indices.create({
        index: indexName,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            message: { type: 'text' },
          },
        },
      });

      const query = `FROM ${indexName}`;
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe('@timestamp');

      // Cleanup
      await client.indices.delete({ index: indexName });
    });

    it('should return undefined when no time field in query and index has no @timestamp', async () => {
      const query = 'FROM lookup_index1';
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe(undefined);
    });

    it('should return @timestamp for subqueries when all indices have @timestamp', async () => {
      // Create indices with @timestamp for subquery test
      const index1 = 'subquery_index1';
      const index2 = 'subquery_index2';
      const client = testbed.esClient();

      await client.indices.create({
        index: index1,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            field1: { type: 'keyword' },
          },
        },
      });

      await client.indices.create({
        index: index2,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            field2: { type: 'keyword' },
          },
        },
      });

      const query = `FROM ${index1}, (FROM ${index2})`;
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe('@timestamp');

      // Cleanup
      await client.indices.delete({ index: index1 });
      await client.indices.delete({ index: index2 });
    });

    it('should return undefined for subqueries when not all indices have @timestamp', async () => {
      const index1 = 'subquery_with_ts_index1';
      const index2 = 'subquery_no_ts_index2';
      const client = testbed.esClient();

      await client.indices.create({
        index: index1,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            field1: { type: 'keyword' },
          },
        },
      });

      await client.indices.create({
        index: index2,
        mappings: {
          properties: {
            created_at: { type: 'date' }, // Different time field
            field2: { type: 'keyword' },
          },
        },
      });

      const query = `FROM ${index1}, (FROM ${index2})`;
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe(undefined);

      // Cleanup
      await client.indices.delete({ index: index1 });
      await client.indices.delete({ index: index2 });
    });

    it('should return @timestamp for multiple indices without subqueries when all have @timestamp', async () => {
      const index1 = 'multi_ts_index1';
      const index2 = 'multi_ts_index2';
      const client = testbed.esClient();

      await client.indices.create({
        index: index1,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            field1: { type: 'keyword' },
          },
        },
      });

      await client.indices.create({
        index: index2,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            field2: { type: 'keyword' },
          },
        },
      });

      const query = `FROM ${index1}, ${index2}`;
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe('@timestamp');

      // Cleanup
      await client.indices.delete({ index: index1 });
      await client.indices.delete({ index: index2 });
    });

    it('should return @timestamp for multiple indices without subqueries when only some have @timestamp', async () => {
      const index1 = 'mixed_ts_index1';
      const index2 = 'mixed_no_ts_index2';
      const client = testbed.esClient();

      await client.indices.create({
        index: index1,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            field1: { type: 'keyword' },
          },
        },
      });

      await client.indices.create({
        index: index2,
        mappings: {
          properties: {
            created_at: { type: 'date' },
            field2: { type: 'keyword' },
          },
        },
      });

      const query = `FROM ${index1}, ${index2}`;
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe('@timestamp');

      // Cleanup
      await client.indices.delete({ index: index1 });
      await client.indices.delete({ index: index2 });
    });

    it('should return @timestamp when ES|QL source is a view that returns @timestamp', async () => {
      const indexName = 'test_timefield_view_index';
      const viewName = 'test-timefield-view';
      const client = testbed.esClient();

      await client.indices.create({
        index: indexName,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            message: { type: 'text' },
          },
        },
      });

      await client.transport.request({
        method: 'PUT',
        path: `/_query/view/${encodeURIComponent(viewName)}`,
        body: {
          query: `FROM ${indexName}`,
        },
      });

      const query = `FROM ${viewName}`;
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe('@timestamp');

      // Cleanup
      await client.transport.request({
        method: 'DELETE',
        path: `/_query/view/${encodeURIComponent(viewName)}`,
      });
      await client.indices.delete({ index: indexName });
    });

    it('should return undefined when ES|QL source is a view that does not return @timestamp', async () => {
      const indexName = 'test_no_timefield_view_index';
      const viewName = 'test-no-timefield-view';
      const client = testbed.esClient();

      await client.indices.create({
        index: indexName,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            message: { type: 'text' },
          },
        },
      });

      await client.transport.request({
        method: 'PUT',
        path: `/_query/view/${encodeURIComponent(viewName)}`,
        body: {
          query: `FROM ${indexName} | KEEP message`,
        },
      });

      const query = `FROM ${viewName}`;
      const result = await testbed.POST(url).send({ query }).expect(200);

      expect(result.body.timeField).toBe(undefined);

      // Cleanup
      await client.transport.request({
        method: 'DELETE',
        path: `/_query/view/${encodeURIComponent(viewName)}`,
      });
      await client.indices.delete({ index: indexName });
    });
  });

  describe('source info route', () => {
    const url = '/internal/esql/source_info';
    const logsIndex = 'test_source_info_logs';
    const otherIndex = 'test_source_info_other';

    beforeAll(async () => {
      const client = testbed.esClient();
      await client.indices.create({
        index: logsIndex,
        mappings: {
          properties: { '@timestamp': { type: 'date' }, status: { type: 'keyword' } },
        },
      });
      await client.indices.create({
        index: otherIndex,
        mappings: { properties: { status: { type: 'long' }, bytes: { type: 'long' } } },
      });
    });

    afterAll(async () => {
      await testbed.esClient().indices.delete({ index: [logsIndex, otherIndex] });
    });

    it('returns the columns of the query with their metadata', async () => {
      const result = await testbed
        .POST(url)
        .send({ query: `FROM ${logsIndex}` })
        .expect(200);

      expect(result.body).toEqual({
        columns: [
          {
            name: '@timestamp',
            esType: 'date',
            columnMeta: { role: 'time', field: '@timestamp', origin: 'mapped' },
          },
          {
            name: 'status',
            esType: 'keyword',
            columnMeta: { role: 'attribute', field: 'status', origin: 'mapped' },
          },
        ],
      });
    });

    it('returns the columns a pipeline computes', async () => {
      const result = await testbed
        .POST(url)
        .send({ query: `FROM ${logsIndex} | STATS total = COUNT(*) BY status` })
        .expect(200);

      expect(result.body.columns).toEqual([
        expect.objectContaining({ name: 'total', esType: 'long' }),
        expect.objectContaining({ name: 'status', esType: 'keyword' }),
      ]);
    });

    it('returns the original types of a field the indices map differently', async () => {
      const result = await testbed
        .POST(url)
        .send({ query: `FROM ${logsIndex}, ${otherIndex}` })
        .expect(200);

      expect(result.body.columns).toContainEqual(
        expect.objectContaining({
          name: 'status',
          esType: 'unsupported',
          originalTypes: ['keyword', 'long'],
        })
      );
    });

    it('returns every column of a source with more fields than the default row limit', async () => {
      const wideIndex = 'test_source_info_wide';
      const fieldCount = 1100;
      const client = testbed.esClient();
      await client.indices.create({
        index: wideIndex,
        settings: { 'index.mapping.total_fields.limit': 2000 },
        mappings: {
          properties: Object.fromEntries(
            Array.from({ length: fieldCount }, (_, index) => [
              `field_${index}`,
              { type: 'keyword' },
            ])
          ),
        },
      });

      try {
        const result = await testbed
          .POST(url)
          .send({ query: `FROM ${wideIndex}` })
          .expect(200);

        expect(result.body.columns).toHaveLength(fieldCount);
      } finally {
        await client.indices.delete({ index: wideIndex });
      }
    });

    it('returns the time field with the schema of a source', async () => {
      const result = await testbed
        .POST(url)
        .send({ query: `FROM ${logsIndex}`, includeTimeField: true })
        .expect(200);

      expect(result.body.timeField).toBe('@timestamp');
    });

    it('returns the time field of the sources when the pipeline drops the column', async () => {
      const result = await testbed
        .POST(url)
        .send({
          query: `FROM ${logsIndex} | STATS total = COUNT(*) BY status`,
          includeTimeField: true,
        })
        .expect(200);

      expect(result.body.columns.map(({ name }: { name: string }) => name)).toEqual([
        'total',
        'status',
      ]);
      expect(result.body.timeField).toBe('@timestamp');
    });

    it('returns null as the time field of a source without @timestamp', async () => {
      const result = await testbed
        .POST(url)
        .send({ query: `FROM ${otherIndex}`, includeTimeField: true })
        .expect(200);

      expect(result.body.timeField).toBeNull();
    });

    it('returns the time field next to the error of an invalid pipeline', async () => {
      const result = await testbed
        .POST(url)
        .send({ query: `FROM ${logsIndex} | WHERE`, includeTimeField: true })
        .expect(200);

      expect(result.body.columns).toEqual([]);
      expect(result.body.error.statusCode).toBe(400);
      expect(result.body.timeField).toBe('@timestamp');
    });

    it('returns the time field of the sources for a query that compares a field variable with the time range', async () => {
      const result = await testbed
        .POST(url)
        .send({
          query: `FROM ${logsIndex} | WHERE ?field >= ?_tstart`,
          esqlVariables: [{ key: 'field', value: '@timestamp', type: 'fields' }],
          timeRange: { from: 'now-15m', to: 'now' },
          includeTimeField: true,
        })
        .expect(200);

      expect(result.body.timeField).toBe('@timestamp');
    });

    const names = (columns: Array<{ name: string }>) => columns.map(({ name }) => name).sort();

    it('returns the fields of the dataset and its time field with the schema of a pipeline', async () => {
      const result = await testbed
        .POST(url)
        .send({
          query: `FROM ${logsIndex} | STATS total = COUNT(*) BY status`,
          includeDataset: true,
          includeTimeField: true,
        })
        .expect(200);

      expect(names(result.body.columns)).toEqual(['status', 'total']);
      expect(names(result.body.datasetColumns)).toEqual(['@timestamp', 'status']);
      expect(result.body.datasetColumns).toContainEqual({
        name: '@timestamp',
        esType: 'date',
        columnMeta: { role: 'time', field: '@timestamp', origin: 'mapped' },
      });
      expect(result.body.timeField).toBe('@timestamp');
    });

    it('returns null as the time field of a dataset without @timestamp', async () => {
      const result = await testbed
        .POST(url)
        .send({
          query: `FROM ${otherIndex} | LIMIT 10`,
          includeDataset: true,
          includeTimeField: true,
        })
        .expect(200);

      expect(names(result.body.datasetColumns)).toEqual(['bytes', 'status']);
      expect(result.body.timeField).toBeNull();
    });

    it('returns the fields of the dataset next to the error of an invalid pipeline', async () => {
      const result = await testbed
        .POST(url)
        .send({ query: `FROM ${logsIndex} | WHERE`, includeDataset: true, includeTimeField: true })
        .expect(200);

      expect(result.body.error.statusCode).toBe(400);
      expect(names(result.body.datasetColumns)).toEqual(['@timestamp', 'status']);
      expect(result.body.timeField).toBe('@timestamp');
    });

    it('leaves the dataset out for a source that does not exist', async () => {
      const result = await testbed
        .POST(url)
        .send({
          query: 'FROM test_source_info_missing | LIMIT 10',
          includeDataset: true,
          includeTimeField: true,
        })
        .expect(200);

      expect(result.body.error.statusCode).toBe(400);
      expect(result.body).not.toHaveProperty('datasetColumns');
      expect(result.body).not.toHaveProperty('timeField');
    });
  });

  describe('POST /internal/esql/lookup_index/{indexName}/recreate', () => {
    it('can recreate a lookup index', async () => {
      const indexName = 'test_lookup_index_recreate';
      const client = testbed.esClient();

      // Create an index with some data
      await client.indices.create({
        index: indexName,
        settings: {
          mode: 'lookup',
        },
      });

      await client.index({
        index: indexName,
        id: '1',
        document: { name: 'test' },
        refresh: 'wait_for',
      });

      // Verify the document exists
      let searchResult = await client.search({ index: indexName });
      expect(searchResult.hits.total).toMatchObject({ value: 1 });

      // Recreate the index
      const url = `${LOOKUP_INDEX_RECREATE_ROUTE}/${indexName}`;
      const result = await testbed.POST(url).send().expect(200);

      expect(result.body).toMatchObject({
        acknowledged: true,
        index: indexName,
      });

      // Verify the index was recreated and is empty
      await client.indices.refresh({ index: indexName });
      searchResult = await client.search({ index: indexName });
      expect(searchResult.hits.total).toMatchObject({ value: 0 });

      // Verify it still has lookup mode
      const indexSettings = await client.indices.getSettings({ index: indexName });
      expect(indexSettings[indexName].settings?.index?.mode).toBe('lookup');

      // Cleanup
      await client.indices.delete({ index: indexName });
    });
  });
});
