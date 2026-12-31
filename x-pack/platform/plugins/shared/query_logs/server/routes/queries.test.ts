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
import { API_BASE_PATH, QUERY_LOGS_READ_PRIVILEGE, QUERY_TYPES } from '../../common/constants';
import { getRecentQueries } from '../lib/get_recent_queries';
import { queriesSchema, registerQueriesRoute } from './queries';

jest.mock('../lib/get_recent_queries');

describe(`GET ${API_BASE_PATH}/queries`, () => {
  const scope = { range: '24h', to: 1700000000000 };
  const setup = () => {
    const router = httpServiceMock.createRouter();
    const logger = loggingSystemMock.createLogger();
    registerQueriesRoute({ router, logger });
    const [[config, handler]] = router.get.mock.calls;
    const core = coreMock.createRequestHandlerContext();
    const context = coreMock.createCustomRequestHandlerContext({ core });
    const query = queriesSchema.validate(scope);
    const request = httpServerMock.createKibanaRequest({ method: 'get', query });
    const aborted$ = new Subject<void>();
    const requestWithEvents: typeof request = {
      ...request,
      events: { ...request.events, aborted$ },
    };
    return {
      config,
      core,
      logger,
      aborted$,
      run: () => handler(context, requestWithEvents, kibanaResponseFactory),
    };
  };

  it('requires read access and defaults to newest first as the current user', async () => {
    const { config, core, run, aborted$ } = setup();
    expect(config).toMatchObject({
      path: `${API_BASE_PATH}/queries`,
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE] } },
    });
    jest.mocked(getRecentQueries).mockResolvedValueOnce([]);
    expect(await run()).toMatchObject({ status: 200, payload: [] });
    expect(getRecentQueries).toHaveBeenCalledWith(
      core.elasticsearch.client.asCurrentUser,
      { ...scope, includeBackground: false, sortField: 'timestamp', sortDirection: 'desc' },
      expect.any(AbortSignal)
    );
    expect(aborted$.observed).toBe(false);
  });

  it.each(QUERY_TYPES)('accepts %s with boolean filters', (queryType) => {
    expect(
      queriesSchema.validate({ ...scope, queryType, slowOnly: 'true', includeBackground: 'true' })
    ).toMatchObject({ queryType, slowOnly: true, includeBackground: true });
  });

  it.each(['any', 'failed', 'timedOut', 'partial'])('accepts the %s problem filter', (problem) => {
    expect(queriesSchema.validate({ ...scope, problem }).problem).toBe(problem);
  });

  it('accepts one source together with its kind', () => {
    expect(
      queriesSchema.validate({
        ...scope,
        source: 'reports',
        sourceKind: 'apiKey',
        sourceOwner: 'Alice',
      })
    ).toMatchObject({
      source: 'reports',
      sourceKind: 'apiKey',
      sourceOwner: 'Alice',
    });
  });

  it.each([
    { range: '30d' },
    { to: 0 },
    { clusterUuid: 'x'.repeat(257) },
    { sortField: '_score' },
    { sortDirection: 'up' },
    { queryType: '*' },
    { problemsOnly: true },
    { problem: 'all' },
    { includeBackground: 'bad' },
    { slowOnly: 'bad' },
    { size: 26 },
    { source: 'reports' },
    { sourceKind: 'user' },
    { source: '', sourceKind: 'user' },
    { source: 'x'.repeat(257), sourceKind: 'apiKey' },
    { source: 'reports', sourceKind: 'group' },
    { sourceOwner: 'Alice' },
    { source: 'Alice', sourceKind: 'user', sourceOwner: 'Alice' },
    { source: 'reports', sourceKind: 'apiKey', sourceOwner: '' },
    { source: 'reports', sourceKind: 'apiKey', sourceOwner: 'x'.repeat(257) },
  ])('rejects invalid input %j', (invalid) => {
    expect(() => queriesSchema.validate({ ...scope, ...invalid })).toThrow();
  });

  it('cancels abandoned requests without logging failures', async () => {
    const { run, aborted$, logger } = setup();
    jest.mocked(getRecentQueries).mockImplementationOnce(async (_client, _query, signal) => {
      aborted$.next();
      signal.throwIfAborted();
      return [];
    });
    expect(await run()).toMatchObject({ status: 499 });
    expect(logger.error).not.toHaveBeenCalled();
    expect(aborted$.observed).toBe(false);
  });

  it('keeps error details out of logs and responses', async () => {
    const { run, logger } = setup();
    jest.mocked(getRecentQueries).mockRejectedValueOnce(new Error('sensitive query'));
    const message = 'Failed to load recent queries';
    const response = await run();
    expect(response.status).toBe(500);
    expect(response.payload).toEqual({ message });
    expect(logger.error.mock.calls).toEqual([[message]]);
  });
});
