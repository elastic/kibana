/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { API_BASE_PATH, QUERY_LOGS_READ_PRIVILEGE } from '../../common/constants';
import { getQueryLogsStatus } from '../lib/get_query_logs_status';
import { registerStatusRoute } from './status';

jest.mock('../lib/get_query_logs_status', () => ({
  getQueryLogsStatus: jest.fn(),
}));

const mockedGetQueryLogsStatus = jest.mocked(getQueryLogsStatus);

describe(`GET ${API_BASE_PATH}/status`, () => {
  const setup = () => {
    const router = httpServiceMock.createRouter();
    const logger = loggingSystemMock.createLogger();

    registerStatusRoute({ router, logger });

    const [[config, handler]] = router.get.mock.calls;
    const coreContext = coreMock.createRequestHandlerContext();
    const context = coreMock.createCustomRequestHandlerContext({ core: coreContext });

    return { config, handler, context, coreContext, logger };
  };

  const createRequest = () =>
    httpServerMock.createKibanaRequest({
      method: 'get',
      path: `${API_BASE_PATH}/status`,
    });

  it('is internal and requires the Query logs API privilege', () => {
    const { config } = setup();

    expect(config).toMatchObject({
      options: { access: 'internal' },
      security: {
        authz: {
          requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE],
        },
      },
    });
  });

  it('returns the status unchanged', async () => {
    const { handler, context, coreContext } = setup();
    mockedGetQueryLogsStatus.mockResolvedValue({ state: 'notEnabled' });

    const response = await handler(context, createRequest(), kibanaResponseFactory);

    expect(mockedGetQueryLogsStatus).toHaveBeenCalledWith(
      coreContext.elasticsearch.client.asCurrentUser,
      expect.any(AbortSignal)
    );
    expect(response.status).toBe(200);
    expect(response.payload).toEqual({ state: 'notEnabled' });
  });

  it('forwards cancellation without logging a failure', async () => {
    const { handler, context, logger } = setup();
    const aborted$ = new Subject<void>();
    const request = createRequest();
    const requestWithEvents: typeof request = {
      ...request,
      events: { ...request.events, aborted$ },
    };
    mockedGetQueryLogsStatus.mockImplementationOnce(async (_client, signal) => {
      aborted$.next();
      signal.throwIfAborted();
      throw new Error('Expected cancellation');
    });

    expect(await handler(context, requestWithEvents, kibanaResponseFactory)).toMatchObject({
      status: 499,
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(aborted$.observed).toBe(false);
  });

  it('keeps error details out of the logs and response', async () => {
    const { handler, context, logger } = setup();
    mockedGetQueryLogsStatus.mockRejectedValueOnce(new Error('sensitive query'));

    const response = await handler(context, createRequest(), kibanaResponseFactory);

    const message = 'Failed to load query logs status';
    expect(logger.error.mock.calls).toEqual([[message]]);
    expect(response.status).toBe(500);
    expect(response.payload).toEqual({ message });
  });
});
