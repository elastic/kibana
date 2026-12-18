/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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

  beforeEach(() => {
    jest.clearAllMocks();
    router = httpServiceMock.createRouter();
    logger = loggingSystemMock.createLogger();
    esClient = elasticsearchServiceMock.createScopedClusterClient();
    esClient.asCurrentUser.indices.exists.mockResolvedValue(false);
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

  it('replaces the example documents in an index that already exists', async () => {
    esClient.asCurrentUser.indices.exists.mockResolvedValue(true);

    const response = await runHandler();

    expect(esClient.asCurrentUser.indices.create).not.toHaveBeenCalled();
    expect(esClient.asCurrentUser.bulk).toHaveBeenCalledWith(loadExampleDocuments);
    expect(response.ok).toHaveBeenCalledWith({ body: { indexName } });
  });

  it('reports a document error with its own status', async () => {
    esClient.asCurrentUser.bulk.mockResolvedValue({
      errors: true,
      took: 1,
      items: [
        {
          index: {
            _index: indexName,
            status: 429,
            error: { type: 'status_exception', reason: 'inference request failed' },
          },
        },
      ],
    });

    const response = await runHandler();

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 429,
      body: { message: 'inference request failed' },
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

  it('reports an Elasticsearch 401 as a server error, so the browser client does not treat it as a session expiry', async () => {
    esClient.asCurrentUser.indices.create.mockRejectedValue(
      Object.assign(new Error('unable to authenticate'), { statusCode: 401 })
    );

    const response = await runHandler();

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 500,
      body: { message: 'unable to authenticate' },
    });
  });
});
