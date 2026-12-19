/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { resolveInstalledProductDocInferenceId } from '@kbn/product-doc-common';
import type { ElasticDocsClient, ElasticDocsResult } from './elastic_docs/client';
import { productDocumentationTool } from './product_documentation';

jest.mock('@kbn/product-doc-common', () => ({
  ...jest.requireActual('@kbn/product-doc-common'),
  resolveInstalledProductDocInferenceId: jest.fn(),
}));

const resolveInferenceId = resolveInstalledProductDocInferenceId as jest.Mock;

const onlineHit = { url: 'https://www.elastic.co/docs/a', title: 'A', summary: 'summary of A' };
const onlineOk: ElasticDocsResult<any> = {
  kind: 'ok',
  value: { totalResults: 1, hits: [onlineHit] },
};

describe('productDocumentationTool', () => {
  let retrieveDocumentation: jest.Mock;
  let search: jest.Mock;

  const createClient = (enabled = true): ElasticDocsClient => ({
    isEnabled: () => enabled,
    search,
    getPage: jest.fn(),
    searchOperations: jest.fn(),
    getOperation: jest.fn(),
  });

  const create = (client?: ElasticDocsClient): BuiltinToolDefinition<any> => {
    const coreSetup = coreMock.createSetup();
    coreSetup.getStartServices.mockResolvedValue([
      coreMock.createStart(),
      { llmTasks: { retrieveDocumentation, retrieveDocumentationAvailable: jest.fn() } },
      {},
    ] as any);
    return productDocumentationTool(coreSetup as any, client);
  };

  const run = (tool: BuiltinToolDefinition<any>, params: Record<string, unknown>) =>
    tool.handler(tool.schema.parse(params), {
      modelProvider: { getDefaultModel: async () => ({ connector: { connectorId: 'connector' } }) },
      logger: loggingSystemMock.createLogger(),
      request: httpServerMock.createKibanaRequest(),
    } as any) as Promise<{ results: any[] }>;

  beforeEach(() => {
    retrieveDocumentation = jest.fn().mockResolvedValue({
      success: true,
      documents: [{ url: 'https://local/a', title: 'Local A', content: 'text', summarized: false }],
    });
    search = jest.fn().mockResolvedValue(onlineOk);
    resolveInferenceId.mockReset().mockResolvedValue('.elser');
  });

  it('answers from the online docs first and does not touch the local docs', async () => {
    const { results } = await run(create(createClient()), { query: 'a' });

    expect(search).toHaveBeenCalledWith({ query: 'a', size: 3 });
    expect(results).toEqual([
      {
        type: ToolResultType.other,
        data: {
          reference: { url: onlineHit.url, title: 'A' },
          partial: true,
          source: 'elastic.co',
          content: { title: 'A', url: onlineHit.url, content: 'summary of A', summarized: true },
        },
      },
    ]);
    expect(retrieveDocumentation).not.toHaveBeenCalled();
  });

  it('puts the product in the query for the online docs and keeps it as the local filter', async () => {
    await run(create(createClient()), { query: 'ilm', product: 'elasticsearch', max: 5 });
    expect(search).toHaveBeenCalledWith({ query: 'ilm elasticsearch', size: 5 });

    search.mockResolvedValue({ kind: 'unavailable', reason: 'HTTP 503' });
    await run(create(createClient()), { query: 'ilm', product: 'elasticsearch' });
    expect(retrieveDocumentation).toHaveBeenCalledWith(
      expect.objectContaining({ searchTerm: 'ilm', products: ['elasticsearch'] })
    );
  });

  it('falls back to the local docs when the online docs cannot be reached', async () => {
    search.mockResolvedValue({ kind: 'unavailable', reason: 'HTTP 503' });

    const { results } = await run(create(createClient()), { query: 'a' });

    expect(results[0].data).toEqual(
      expect.objectContaining({ source: 'local', partial: false, reference: expect.anything() })
    );
  });

  it('says the online docs were tried when neither source can answer', async () => {
    search.mockResolvedValue({ kind: 'unavailable', reason: 'HTTP 503' });
    resolveInferenceId.mockResolvedValue(undefined);

    const { results } = await run(create(createClient()), { query: 'a' });

    expect(results[0].type).toBe(ToolResultType.error);
    expect(results[0].data.message).toContain('online Elastic documentation could not be reached');
    expect(results[0].data.message).toContain('GenAI Settings');
  });

  it.each([
    ['the deployment turns the online docs off', () => createClient(false)],
    ['no online client is configured', () => undefined],
  ])('uses only the local docs when %s', async (_name, makeClient) => {
    const { results } = await run(create(makeClient()), { query: 'a' });

    expect(search).not.toHaveBeenCalled();
    expect(results[0].data.source).toBe('local');
  });

  it('gives the install hint, without the offline note, when only the local docs are possible', async () => {
    resolveInferenceId.mockResolvedValue(undefined);

    const { results } = await run(create(undefined), { query: 'a' });

    expect(results[0].data.message).toContain('GenAI Settings');
    expect(results[0].data.message).not.toContain('could not be reached');
  });

  it('reports an empty online search without falling back', async () => {
    search.mockResolvedValue({ kind: 'ok', value: { totalResults: 0, hits: [] } });

    const { results } = await run(create(createClient()), { query: 'zzz' });

    expect(results[0].type).toBe(ToolResultType.error);
    expect(retrieveDocumentation).not.toHaveBeenCalled();
  });
});
