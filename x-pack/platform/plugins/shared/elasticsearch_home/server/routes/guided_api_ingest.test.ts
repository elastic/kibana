/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ObjectType } from '@kbn/config-schema';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { GUIDED_API_INGEST_PATH } from '../../common/constants';
import { registerGuidedApiIngestRoute } from './guided_api_ingest';

describe('registerGuidedApiIngestRoute', () => {
  let router: ReturnType<typeof httpServiceMock.createRouter>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let esClient: ReturnType<typeof elasticsearchServiceMock.createScopedClusterClient>;

  beforeEach(() => {
    jest.clearAllMocks();
    router = httpServiceMock.createRouter();
    logger = loggingSystemMock.createLogger();
    esClient = elasticsearchServiceMock.createScopedClusterClient();
    esClient.asCurrentUser.bulk.mockResolvedValue({ errors: false } as never);

    registerGuidedApiIngestRoute(router, logger);
  });

  const getHandler = () => router.post.mock.calls[0][1];

  const createContext = () => {
    const core = coreMock.createRequestHandlerContext();
    core.elasticsearch.client = esClient;

    return coreMock.createCustomRequestHandlerContext({ core: Promise.resolve(core) });
  };

  it('registers the ingest route', () => {
    const [config] = router.post.mock.calls[0];
    expect(config.path).toBe(GUIDED_API_INGEST_PATH);
    expect(config.security?.authz).toBeDefined();
  });

  it('accepts the two example ids', () => {
    const [config] = router.post.mock.calls[0];
    const { body: bodySchema } = config.validate as { body: ObjectType };

    expect(bodySchema.validate({ example: 'generate' })).toEqual({ example: 'generate' });
    expect(bodySchema.validate({ example: 'store' })).toEqual({ example: 'store' });
    expect(() => bodySchema.validate({ example: 'upload' })).toThrow();
  });

  it('replaces the semantic index and loads its documents', async () => {
    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({ body: { example: 'generate' } });

    await getHandler()(createContext(), request, response);

    expect(esClient.asCurrentUser.indices.delete).toHaveBeenCalledWith(
      {
        index: 'my_semantic_vectors',
        ignore_unavailable: true,
      },
      expect.objectContaining({ requestTimeout: 120000 })
    );
    expect(esClient.asCurrentUser.indices.create).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'my_semantic_vectors',
        mappings: expect.objectContaining({
          properties: expect.objectContaining({
            semantic_content: { type: 'semantic_text' },
          }),
        }),
      }),
      expect.objectContaining({ requestTimeout: 120000 })
    );
    expect(esClient.asCurrentUser.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        operations: expect.arrayContaining([
          { index: { _index: 'my_semantic_vectors' } },
          expect.objectContaining({ content: expect.any(String) }),
        ]),
      }),
      expect.objectContaining({ requestTimeout: 120000 })
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { indexName: 'my_semantic_vectors' } });
  });

  it('reports the document error when bulk indexing reports item errors', async () => {
    esClient.asCurrentUser.bulk.mockResolvedValue({
      errors: true,
      items: [
        {
          index: {
            error: { type: 'illegal_argument_exception', reason: 'inference endpoint not found' },
          },
        },
      ],
    } as never);
    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({ body: { example: 'store' } });

    await getHandler()(createContext(), request, response);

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
    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({ body: { example: 'generate' } });

    await getHandler()(createContext(), request, response);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: { message: 'no default inference endpoint' },
    });
  });
});
