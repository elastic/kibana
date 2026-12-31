/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { API_BASE_PATH, QUERY_LOGS_READ_PRIVILEGE } from '../../common/constants';
import { getQueryLogDetails } from '../lib/get_query_log_details';
import { encodeQueryLogId } from '../lib/query_log_id';
import { queryDetailsParams, registerQueryDetailsRoute } from './query_details';

jest.mock('../lib/get_query_log_details');

describe(`GET ${API_BASE_PATH}/queries/{id}`, () => {
  const key = { index: '.ds-logs-elasticsearch.querylog-default-2026.12.21-000001', id: 'doc/1' };
  const setup = (id = encodeQueryLogId(key)) => {
    const router = httpServiceMock.createRouter();
    const logger = loggingSystemMock.createLogger();
    registerQueryDetailsRoute({ router, logger });
    const [[config, handler]] = router.get.mock.calls;
    const core = coreMock.createRequestHandlerContext();
    const context = coreMock.createCustomRequestHandlerContext({ core });
    const request = httpServerMock.createKibanaRequest({ method: 'get', params: { id } });
    return { config, core, logger, run: () => handler(context, request, kibanaResponseFactory) };
  };
  beforeEach(() => jest.clearAllMocks());

  it('requires the read privilege and uses the current user', async () => {
    const { config, core, run } = setup();
    expect(config).toMatchObject({
      path: `${API_BASE_PATH}/queries/{id}`,
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE] } },
    });
    jest.mocked(getQueryLogDetails).mockResolvedValueOnce({ query: 'logged query' });
    expect(await run()).toMatchObject({
      status: 200,
      payload: { query: 'logged query' },
    });
    expect(getQueryLogDetails).toHaveBeenCalledWith(
      core.elasticsearch.client.asCurrentUser,
      key,
      expect.any(AbortSignal)
    );
  });

  it.each(['', 'a/b', 'a+b', 'abc=', 'x'.repeat(4609)])(
    'rejects invalid token syntax or length (#%#)',
    (id) => {
      expect(() => queryDetailsParams.validate({ id })).toThrow();
    }
  );

  it.each([
    'invalid',
    Buffer.from('[1,2]').toString('base64url'),
    Buffer.from('["a","b","c"]').toString('base64url'),
    encodeQueryLogId({ ...key, index: '' }),
    encodeQueryLogId({ ...key, id: '' }),
    encodeQueryLogId({ ...key, id: 'x'.repeat(513) }),
    encodeQueryLogId({ ...key, index: 'x'.repeat(256) }),
  ])('rejects malformed document keys before searching (#%#)', async (token) => {
    expect((await setup(token).run()).status).toBe(400);
    expect(getQueryLogDetails).not.toHaveBeenCalled();
  });

  it('returns 404 without logging an error for expired documents', async () => {
    const { logger, run } = setup();
    jest.mocked(getQueryLogDetails).mockResolvedValueOnce(undefined);
    expect((await run()).status).toBe(404);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('keeps unexpected errors out of the response and logs', async () => {
    const { logger, run } = setup();
    jest.mocked(getQueryLogDetails).mockRejectedValueOnce(new Error('private data'));
    const message = 'Failed to load query log details';
    expect(await run()).toMatchObject({ status: 500, payload: { message } });
    expect(logger.error.mock.calls).toEqual([[message]]);
  });
});
