/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { GUIDED_API_SAMPLE_DATA } from '../../common/guided_api_sample_data';
import { registerGuidedApiIngestRoute } from './guided_api_ingest';

describe('registerGuidedApiIngestRoute', () => {
  const { indexName, mappings, documents } = GUIDED_API_SAMPLE_DATA.generate;
  const loadExampleDocuments = {
    index: indexName,
    refresh: 'wait_for',
    operations: [
      { index: { _id: 'Yellowstone National Park' } },
      documents[0].source,
      { index: { _id: 'Yosemite National Park' } },
      documents[1].source,
      { index: { _id: 'Rocky Mountain National Park' } },
      documents[2].source,
    ],
  };
  let router: ReturnType<typeof httpServiceMock.createRouter>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let esClient: ReturnType<typeof elasticsearchServiceMock.createScopedClusterClient>;

  const mockDocumentCount = (count: number) =>
    esClient.asCurrentUser.count.mockResolvedValue({
      count,
      _shards: { total: 1, successful: 1, failed: 0 },
    });

  const mockExistingIndex = (existingMappings: MappingTypeMapping = mappings) => {
    esClient.asCurrentUser.indices.exists.mockResolvedValue(true);
    esClient.asCurrentUser.indices.getMapping.mockResolvedValue({
      [indexName]: { mappings: existingMappings },
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    router = httpServiceMock.createRouter();
    logger = loggingSystemMock.createLogger();
    esClient = elasticsearchServiceMock.createScopedClusterClient();
    esClient.asCurrentUser.indices.exists.mockResolvedValue(false);
    mockDocumentCount(0);
    esClient.asCurrentUser.bulk.mockResolvedValue({ errors: false, took: 1, items: [] });

    registerGuidedApiIngestRoute(router, logger);
  });

  const runHandler = async () => {
    const core = coreMock.createRequestHandlerContext();
    core.elasticsearch.client = esClient;
    const context = coreMock.createCustomRequestHandlerContext({ core: Promise.resolve(core) });
    const response = httpServerMock.createResponseFactory();
    const [, handler] = router.post.mock.calls[0];

    await handler(context, httpServerMock.createKibanaRequest(), response);
    return response;
  };

  it('creates the example index and loads its documents under fixed IDs', async () => {
    const response = await runHandler();

    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
      expect.objectContaining({ index: indexName, mappings })
    );
    expect(esClient.asCurrentUser.bulk).toHaveBeenCalledWith(loadExampleDocuments);
    expect(response.ok).toHaveBeenCalledWith({ body: { indexName } });
  });

  it('leaves an index that already holds the documents untouched', async () => {
    mockExistingIndex();
    mockDocumentCount(documents.length);

    const response = await runHandler();

    expect(esClient.asCurrentUser.indices.create).not.toHaveBeenCalled();
    expect(esClient.asCurrentUser.bulk).not.toHaveBeenCalled();
    expect(response.ok).toHaveBeenCalledWith({ body: { indexName } });
  });

  it('loads the example documents into an existing index that holds fewer', async () => {
    mockExistingIndex();
    mockDocumentCount(documents.length - 1);

    const response = await runHandler();

    expect(esClient.asCurrentUser.indices.create).not.toHaveBeenCalled();
    expect(esClient.asCurrentUser.bulk).toHaveBeenCalledWith(loadExampleDocuments);
    expect(response.ok).toHaveBeenCalledWith({ body: { indexName } });
  });

  it.each<[string, MappingTypeMapping]>([
    ['has no semantic field', { properties: { content: { type: 'text' } } }],
    [
      'has a content field that is not text',
      {
        properties: {
          content: { type: 'keyword' },
          semantic_content: { type: 'semantic_text' },
        },
      },
    ],
  ])('rejects an existing index that %s', async (_description, existingMappings) => {
    mockExistingIndex(existingMappings);
    mockDocumentCount(documents.length);

    const response = await runHandler();

    expect(response.conflict).toHaveBeenCalledWith({
      body: {
        message: `An index named ${indexName} already exists with different mappings. Delete it, then run the example again.`,
      },
    });
    expect(esClient.asCurrentUser.bulk).not.toHaveBeenCalled();
    expect(response.ok).not.toHaveBeenCalled();
  });

  it('reports the document error when bulk indexing reports item errors', async () => {
    esClient.asCurrentUser.bulk.mockResolvedValue({
      errors: true,
      took: 1,
      items: [
        {
          index: {
            _index: indexName,
            status: 400,
            error: { type: 'illegal_argument_exception', reason: 'inference endpoint not found' },
          },
        },
      ],
    });

    const response = await runHandler();

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: { message: 'inference endpoint not found' },
    });
    expect(response.ok).not.toHaveBeenCalled();
  });

  it('returns the Elasticsearch error instead of a generic server error', async () => {
    esClient.asCurrentUser.indices.create.mockRejectedValue(
      Object.assign(new Error('no default inference endpoint'), { statusCode: 400 })
    );

    const response = await runHandler();

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: { message: 'no default inference endpoint' },
    });
  });
});
