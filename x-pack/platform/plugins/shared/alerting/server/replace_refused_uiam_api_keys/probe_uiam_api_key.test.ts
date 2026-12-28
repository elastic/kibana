/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { probeUiamApiKey } from './probe_uiam_api_key';

const createResponseError = (statusCode: number, reason: string) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type: 'security_exception', reason } },
    headers: {},
    warnings: [],
    meta: {} as never,
  });

const UNAUTHORIZED_REASON = 'failed to authorize cloud API key for project [abc]';
const uiamApiKey = Buffer.from('uiam-id:essu_secret').toString('base64');

describe('probeUiamApiKey', () => {
  const setup = () => {
    const elasticsearch = elasticsearchServiceMock.createStart();
    const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    elasticsearch.client.asScoped.mockReturnValue(scopedClusterClient);
    const { authenticate } = scopedClusterClient.asCurrentUser.security;
    return { elasticsearch, authenticate };
  };
  const { signal } = new AbortController();

  it('authenticates with the secret of the key', async () => {
    const { elasticsearch, authenticate } = setup();

    const result = await probeUiamApiKey({ elasticsearch, uiamApiKey, signal });

    expect(result).toEqual({ outcome: 'authorized' });
    expect(elasticsearch.client.asScoped).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { authorization: 'ApiKey essu_secret' } })
    );
    expect(authenticate).toHaveBeenCalledTimes(1);
  });

  it('reports a key that has no role on the project as unauthorized', async () => {
    const { elasticsearch, authenticate } = setup();
    authenticate.mockRejectedValue(createResponseError(403, UNAUTHORIZED_REASON));

    const result = await probeUiamApiKey({ elasticsearch, uiamApiKey, signal });

    expect(result).toEqual({ outcome: 'unauthorized', message: expect.any(String) });
  });

  it('reports any other 403 as an error', async () => {
    const { elasticsearch, authenticate } = setup();
    authenticate.mockRejectedValue(createResponseError(403, 'action is unauthorized'));

    const result = await probeUiamApiKey({ elasticsearch, uiamApiKey, signal });

    expect(result).toEqual({ outcome: 'error', message: expect.any(String) });
  });

  it('reports an error that is not a response as an error', async () => {
    const { elasticsearch, authenticate } = setup();
    authenticate.mockRejectedValue(new Error('connection refused'));

    const result = await probeUiamApiKey({ elasticsearch, uiamApiKey, signal });

    expect(result).toEqual({ outcome: 'error', message: 'connection refused' });
  });

  it('does not test again a key that does not authenticate, by default', async () => {
    const { elasticsearch, authenticate } = setup();
    authenticate.mockRejectedValue(createResponseError(401, 'unable to authenticate'));

    const result = await probeUiamApiKey({ elasticsearch, uiamApiKey, signal });

    expect(result).toEqual({ outcome: 'unauthenticated', message: expect.any(String) });
    expect(authenticate).toHaveBeenCalledTimes(1);
  });

  it('tests again a key that does not authenticate, until it does', async () => {
    const { elasticsearch, authenticate } = setup();
    authenticate.mockRejectedValueOnce(createResponseError(401, 'unable to authenticate'));

    const result = await probeUiamApiKey({
      elasticsearch,
      uiamApiKey,
      signal,
      retriesWhenUnauthenticated: 2,
    });

    expect(result).toEqual({ outcome: 'authorized' });
    expect(authenticate).toHaveBeenCalledTimes(2);
  });

  it('gives up on a key that never authenticates', async () => {
    const { elasticsearch, authenticate } = setup();
    authenticate.mockRejectedValue(createResponseError(401, 'unable to authenticate'));

    const result = await probeUiamApiKey({
      elasticsearch,
      uiamApiKey,
      signal,
      retriesWhenUnauthenticated: 2,
    });

    expect(result).toEqual({ outcome: 'unauthenticated', message: expect.any(String) });
    expect(authenticate).toHaveBeenCalledTimes(3);
  });
});
