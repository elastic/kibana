/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { of, throwError } from 'rxjs';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { ESQL_SEARCH_STRATEGY } from '@kbn/data-plugin/common';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';

import { QUERY_LOG_DATA_STREAM, USAGE_DASHBOARD_ID, USAGE_DASHBOARD_ROUTE_PATH } from '../common';
import { UsageDashboardClient } from './usage_dashboard_client';

describe('UsageDashboardClient', () => {
  it('asks the server to install the dashboard and returns its id', async () => {
    const http: jest.Mocked<HttpStart> = httpServiceMock.createStartContract();
    http.post.mockResolvedValue({ id: USAGE_DASHBOARD_ID });

    await expect(
      new UsageDashboardClient(http, dataPluginMock.createStartContract()).ensureExists()
    ).resolves.toBe(USAGE_DASHBOARD_ID);

    expect(http.post).toHaveBeenCalledWith(USAGE_DASHBOARD_ROUTE_PATH);
  });

  it('rethrows install errors', async () => {
    const http: jest.Mocked<HttpStart> = httpServiceMock.createStartContract();
    const error = new Error('boom');
    http.post.mockRejectedValue(error);

    await expect(
      new UsageDashboardClient(http, dataPluginMock.createStartContract()).ensureExists()
    ).rejects.toBe(error);
  });

  describe('hasQueryLogData', () => {
    const createClient = (response: object | Error) => {
      const data = dataPluginMock.createStartContract();
      data.search.search = jest
        .fn()
        .mockReturnValue(
          response instanceof Error ? throwError(() => response) : of({ rawResponse: response })
        );
      return {
        data,
        client: new UsageDashboardClient(httpServiceMock.createStartContract(), data),
      };
    };

    it('queries the query log for a single document with ES|QL', async () => {
      const { data, client } = createClient({ columns: [], values: [] });

      await client.hasQueryLogData();

      expect(data.search.search).toHaveBeenCalledWith(
        { params: { query: `FROM ${QUERY_LOG_DATA_STREAM} | LIMIT 1` } },
        { strategy: ESQL_SEARCH_STRATEGY }
      );
    });

    it('is true when a document is found', async () => {
      const { client } = createClient({ columns: [], values: [['row']] });

      await expect(client.hasQueryLogData()).resolves.toBe(true);
    });

    it('is false when the query log is empty', async () => {
      const { client } = createClient({ columns: [], values: [] });

      await expect(client.hasQueryLogData()).resolves.toBe(false);
    });

    it('rethrows search errors', async () => {
      const error = new Error('boom');
      const { client } = createClient(error);

      await expect(client.hasQueryLogData()).rejects.toBe(error);
    });
  });
});
