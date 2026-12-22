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
import { getQueryLogSources } from '../lib/get_query_log_sources';
import { registerSourcesRoute } from './sources';
import { summaryQuerySchema } from './summary';

jest.mock('../lib/get_query_log_sources');

describe(`GET ${API_BASE_PATH}/sources`, () => {
  it('requires read access, validates only the shared scope and uses the current user', async () => {
    const router = httpServiceMock.createRouter();
    registerSourcesRoute({ router, logger: loggingSystemMock.createLogger() });
    const [[config, handler]] = router.get.mock.calls;
    expect(config).toMatchObject({
      path: `${API_BASE_PATH}/sources`,
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE] } },
      validate: { query: summaryQuerySchema },
    });
    const core = coreMock.createRequestHandlerContext();
    const context = coreMock.createCustomRequestHandlerContext({ core });
    const query = summaryQuerySchema.validate({
      range: '24h',
      to: 1700000000000,
      includeBackground: 'true',
    });
    expect(query.includeBackground).toBe(true);
    expect(() => summaryQuerySchema.validate({ ...query, problem: 'any' })).toThrow();
    expect(() => summaryQuerySchema.validate({ ...query, slowOnly: true })).toThrow();
    const request = httpServerMock.createKibanaRequest({ method: 'get', query });
    jest.mocked(getQueryLogSources).mockResolvedValueOnce([]);
    expect(await handler(context, request, kibanaResponseFactory)).toMatchObject({
      status: 200,
      payload: [],
    });
    expect(getQueryLogSources).toHaveBeenCalledWith(
      core.elasticsearch.client.asCurrentUser,
      query,
      expect.any(AbortSignal)
    );
  });
});
