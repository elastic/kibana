/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ElasticDocsClient } from './client';
import { elasticApiReferenceTool, elasticDocsGetDocumentTool } from './elastic_docs_tools';

const createClient = (overrides: Partial<ElasticDocsClient> = {}): ElasticDocsClient => ({
  isEnabled: () => true,
  search: jest.fn(),
  getPage: jest.fn(),
  searchOperations: jest.fn(),
  getOperation: jest.fn(),
  ...overrides,
});

const context = { logger: loggingSystemMock.createLogger() } as any;
const run = (tool: BuiltinToolDefinition<any>, params: Record<string, unknown>) =>
  tool.handler(tool.schema.parse(params), context) as Promise<{ results: any[] }>;

describe('tools that need the live docs', () => {
  const tools = [
    ['elasticDocsGetDocumentTool', elasticDocsGetDocumentTool],
    ['elasticApiReferenceTool', elasticApiReferenceTool],
  ] as const;

  it.each(tools)('%s is hidden when the remote is turned off', async (_name, create) => {
    const { availability } = create({ client: createClient({ isEnabled: () => false }) });
    expect(await availability!.handler({} as any)).toEqual({
      status: 'unavailable',
      reason: expect.stringContaining('elasticDocs.enabled'),
    });
  });

  it.each(tools)('%s is available when the remote is on', async (_name, create) => {
    const { availability } = create({ client: createClient() });
    expect(await availability!.handler({} as any)).toEqual({ status: 'available' });
  });
});

describe('elasticDocsGetDocumentTool', () => {
  it('returns the page with a reference', async () => {
    const client = createClient({
      getPage: jest.fn().mockResolvedValue({
        kind: 'ok',
        value: {
          url: 'https://www.elastic.co/docs/a',
          title: 'A',
          products: ['Kibana'],
          content: 'Body',
          truncated: false,
        },
      }),
    });

    const { results } = await run(elasticDocsGetDocumentTool({ client }), { url: '/docs/a' });

    expect(results[0].data.reference).toEqual({ url: 'https://www.elastic.co/docs/a', title: 'A' });
    expect(results[0].data.content.content).toBe('Body');
  });

  it.each([
    ['not_found', { kind: 'not_found' }, 'No documentation page was found'],
    ['invalid_input', { kind: 'invalid_input', reason: 'not a docs page' }, 'not a docs page'],
    ['unavailable', { kind: 'unavailable', reason: 'HTTP 503' }, 'could not be reached'],
  ])('reports %s as an error result', async (_name, outcome, message) => {
    const client = createClient({ getPage: jest.fn().mockResolvedValue(outcome) });

    const { results } = await run(elasticDocsGetDocumentTool({ client }), { url: '/docs/a' });

    expect(results[0].type).toBe(ToolResultType.error);
    expect(results[0].data.message).toContain(message);
  });
});

describe('elasticApiReferenceTool', () => {
  const operation = {
    api: 'elasticsearch',
    title: 'Get the cluster health status',
    url: '/docs/api/elasticsearch/operation/operation-cluster-health',
    operationId: 'cluster-health',
  };

  it('searches operations', async () => {
    const client = createClient({
      searchOperations: jest.fn().mockResolvedValue({
        kind: 'ok',
        value: { totalHits: 1, results: [{ operation, score: 2 }] },
      }),
    });

    const { results } = await run(elasticApiReferenceTool({ client }), {
      api: 'elasticsearch',
      query: 'cluster health',
    });

    expect(client.searchOperations).toHaveBeenCalledWith({
      api: 'elasticsearch',
      query: 'cluster health',
      endpoint: undefined,
      version: undefined,
      size: 5,
    });
    expect(results[0].data.content).toEqual({ ...operation, score: 2 });
  });

  it('reads one operation by id, ahead of any query', async () => {
    const client = createClient({
      getOperation: jest.fn().mockResolvedValue({
        kind: 'ok',
        value: { operation, versions: ['9'], fields: [] },
      }),
    });

    const { results } = await run(elasticApiReferenceTool({ client }), {
      api: 'elasticsearch',
      operationId: 'cluster-health',
      query: 'ignored',
    });

    expect(client.searchOperations).not.toHaveBeenCalled();
    expect(results[0].data.content.versions).toEqual(['9']);
  });

  it('asks for something to look up', async () => {
    const client = createClient();

    const { results } = await run(elasticApiReferenceTool({ client }), { api: 'kibana' });

    expect(results[0].type).toBe(ToolResultType.error);
    expect(client.searchOperations).not.toHaveBeenCalled();
  });
});

describe('input limits', () => {
  const client = createClient();
  const tooLong = (length: number) => 'x'.repeat(length + 1);

  it.each([
    [
      'elastic_docs_get_document url',
      elasticDocsGetDocumentTool({ client }),
      { url: tooLong(2048) },
    ],
    ['elastic_api_reference api', elasticApiReferenceTool({ client }), { api: tooLong(100) }],
    [
      'elastic_api_reference query',
      elasticApiReferenceTool({ client }),
      { api: 'a', query: tooLong(500) },
    ],
    [
      'elastic_api_reference endpoint',
      elasticApiReferenceTool({ client }),
      { api: 'a', endpoint: tooLong(500) },
    ],
    [
      'elastic_api_reference operationId',
      elasticApiReferenceTool({ client }),
      { api: 'a', operationId: tooLong(200) },
    ],
    [
      'elastic_api_reference version',
      elasticApiReferenceTool({ client }),
      { api: 'a', version: tooLong(20) },
    ],
  ])('rejects %s that is out of bounds', (_name, tool, params) => {
    expect(tool.schema.safeParse(params).success).toBe(false);
  });

  it('accepts input at the limit', () => {
    const tool = elasticApiReferenceTool({ client });
    expect(
      tool.schema.safeParse({ api: 'a', query: 'x'.repeat(500), operationId: 'x'.repeat(200) })
        .success
    ).toBe(true);
  });
});
