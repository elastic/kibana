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
import { getQueryLogsSummary } from '../lib/get_query_logs_summary';
import { registerSummaryRoute, summaryQuerySchema } from './summary';

jest.mock('../lib/get_query_logs_summary');

describe(`GET ${API_BASE_PATH}/summary`, () => {
  const query = { range: '24h', to: 1700000000000, clusterUuid: 'cluster' } as const;
  const setup = () => {
    const router = httpServiceMock.createRouter();
    const logger = loggingSystemMock.createLogger();
    registerSummaryRoute({ router, logger });
    const [[config, handler]] = router.get.mock.calls;
    const core = coreMock.createRequestHandlerContext();
    const context = coreMock.createCustomRequestHandlerContext({ core });
    const request = httpServerMock.createKibanaRequest({
      method: 'get',
      query: summaryQuerySchema.validate({ ...query, includeBackground: 'true' }),
    });
    const aborted$ = new Subject<void>();
    const requestWithEvents: typeof request = {
      ...request,
      events: { ...request.events, aborted$ },
    };
    return {
      config,
      logger,
      core,
      aborted$,
      run: () => handler(context, requestWithEvents, kibanaResponseFactory),
    };
  };

  it('requires read access and runs as the current user', async () => {
    const { config, core, run } = setup();
    expect(config).toMatchObject({
      path: `${API_BASE_PATH}/summary`,
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [QUERY_LOGS_READ_PRIVILEGE] } },
    });
    const summary = {
      from: query.to - 86400000,
      to: query.to,
      intervalMs: 900000,
      clusters: [],
      total: 0,
      problems: 0,
      failed: 0,
      timedOut: 0,
      partial: 0,
      hidden: 0,
      hiddenProblems: 0,
      slow: 0,
      median: null,
      p95: null,
      buckets: [],
    };
    jest.mocked(getQueryLogsSummary).mockResolvedValueOnce(summary);
    expect(await run()).toMatchObject({ status: 200, payload: summary });
    expect(getQueryLogsSummary).toHaveBeenCalledWith(
      core.elasticsearch.client.asCurrentUser,
      { ...query, includeBackground: true },
      expect.any(AbortSignal)
    );
  });

  it('forwards cancellation without logging a search failure', async () => {
    const { run, logger, aborted$ } = setup();
    jest.mocked(getQueryLogsSummary).mockImplementationOnce(async (_client, _query, signal) => {
      aborted$.next();
      signal.throwIfAborted();
      throw new Error('Expected cancellation');
    });
    expect(await run()).toMatchObject({ status: 499 });
    expect(logger.error).not.toHaveBeenCalled();
    expect(aborted$.observed).toBe(false);
  });

  it('parses epoch milliseconds and allows all clusters', () => {
    expect(summaryQuerySchema.validate({ range: '1h', to: '123' })).toEqual({
      range: '1h',
      to: 123,
      includeBackground: false,
    });
  });

  it.each([
    { range: '2h' },
    { to: 0 },
    { to: -1 },
    { to: 1.5 },
    { to: undefined },
    { to: Number.MAX_SAFE_INTEGER },
    { clusterUuid: '' },
    { clusterUuid: 'x'.repeat(257) },
    { includeBackground: 'kibana_system' },
  ])('rejects invalid query parameters %j', (invalid) => {
    expect(() => summaryQuerySchema.validate({ ...query, ...invalid })).toThrow();
  });

  it('keeps error details out of the logs and response', async () => {
    const { logger, run } = setup();
    jest.mocked(getQueryLogsSummary).mockRejectedValueOnce(new Error('sensitive query'));
    const message = 'Failed to load query logs summary';
    const response = await run();
    expect(logger.error.mock.calls).toEqual([[message]]);
    expect(response.status).toBe(500);
    expect(response.payload).toEqual({ message });
  });
});
