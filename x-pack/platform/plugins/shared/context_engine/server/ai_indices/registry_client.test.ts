/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { DiagnosticResult } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { AiIndexRecord, AiIndexRegistryClient } from './registry_client';
import { createAiIndexRegistryClient, toRecordProperties } from './registry_client';

const createResponseError = (statusCode: number) =>
  new errors.ResponseError({
    meta: {
      aborted: false,
      attempts: 1,
      connection: null,
      context: null,
      name: 'response_error',
      request: {} as unknown as DiagnosticResult['meta']['request'],
    },
    warnings: [],
    body: 'error',
    statusCode,
  });

const record: AiIndexRecord = {
  id: 'customer_support',
  space: 'default',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-07-08T12:10:30.000Z',
  date_modified: '2026-07-08T12:10:30.000Z',
};

describe('createAiIndexRegistryClient', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let client: AiIndexRegistryClient;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    client = createAiIndexRegistryClient(esClient);
  });

  it('gets a record by id and space', async () => {
    esClient.transport.request.mockResolvedValue(record);

    await expect(client.get('customer_support', 'default')).resolves.toEqual(record);
    expect(esClient.transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_context_engine/ai_index/customer_support',
      querystring: { space: 'default' },
    });
  });

  it('returns undefined when the record is not found', async () => {
    esClient.transport.request.mockRejectedValue(createResponseError(404));

    await expect(client.get('missing', 'default')).resolves.toBeUndefined();
  });

  it('puts the properties and returns the result', async () => {
    esClient.transport.request.mockResolvedValue({ result: 'updated' });
    const properties = toRecordProperties(record);

    await expect(client.put('customer_support', 'marketing', properties)).resolves.toBe('updated');
    expect(esClient.transport.request).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/_context_engine/ai_index/customer_support',
      querystring: { space: 'marketing' },
      body: properties,
    });
  });

  it('passes create when asked to fail on an existing record', async () => {
    esClient.transport.request.mockResolvedValue({ result: 'created' });

    await client.put('customer_support', 'default', toRecordProperties(record), { create: true });

    expect(esClient.transport.request).toHaveBeenCalledWith(
      expect.objectContaining({ querystring: { space: 'default', create: true } })
    );
  });

  it('lists the records in a space', async () => {
    esClient.transport.request.mockResolvedValue({ count: 1, results: [record] });

    await expect(client.list('default')).resolves.toEqual([record]);
    expect(esClient.transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_context_engine/ai_index',
      querystring: { space: 'default' },
    });
  });

  it('deletes a record', async () => {
    esClient.transport.request.mockResolvedValue({ acknowledged: true });

    await expect(client.delete('customer_support', 'default')).resolves.toBe(true);
    expect(esClient.transport.request).toHaveBeenCalledWith({
      method: 'DELETE',
      path: '/_context_engine/ai_index/customer_support',
      querystring: { space: 'default' },
    });
  });

  it('returns false when there was no record to delete', async () => {
    esClient.transport.request.mockRejectedValue(createResponseError(404));

    await expect(client.delete('missing', 'default')).resolves.toBe(false);
  });

  it('rethrows other errors', async () => {
    esClient.transport.request.mockRejectedValue(createResponseError(500));

    await expect(client.get('customer_support', 'default')).rejects.toThrow();
    await expect(client.delete('customer_support', 'default')).rejects.toThrow();
  });
});

describe('toRecordProperties', () => {
  it('drops the identity and the dates', () => {
    expect(toRecordProperties(record)).toEqual({
      managed: false,
      dest: record.dest,
      automations: [],
      sources: [],
      traces: [],
    });
  });
});
