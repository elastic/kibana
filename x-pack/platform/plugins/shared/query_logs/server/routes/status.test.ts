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
      coreContext.elasticsearch.client.asCurrentUser
    );
    expect(response.status).toBe(200);
    expect(response.payload).toEqual({ state: 'notEnabled' });
  });

  it('logs a failure and returns a generic error', async () => {
    const { handler, context, logger } = setup();
    mockedGetQueryLogsStatus.mockRejectedValue(new Error('cluster unavailable'));

    const response = await handler(context, createRequest(), kibanaResponseFactory);

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to load query logs status')
    );
    expect(response.status).toBe(500);
    expect(response.payload).toEqual({ message: 'Failed to load query logs status' });
  });
});
