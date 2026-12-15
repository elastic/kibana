/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';

import { USAGE_DASHBOARD_ID, USAGE_DASHBOARD_ROUTE_PATH } from '../common';
import { UsageDashboardClient } from './usage_dashboard_client';

describe('UsageDashboardClient', () => {
  it('asks the server to install the dashboard and returns its id', async () => {
    const http: jest.Mocked<HttpStart> = httpServiceMock.createStartContract();
    http.post.mockResolvedValue({ id: USAGE_DASHBOARD_ID });

    await expect(new UsageDashboardClient(http).ensureExists()).resolves.toBe(USAGE_DASHBOARD_ID);

    expect(http.post).toHaveBeenCalledWith(USAGE_DASHBOARD_ROUTE_PATH);
  });

  it('rethrows install errors', async () => {
    const http: jest.Mocked<HttpStart> = httpServiceMock.createStartContract();
    const error = new Error('boom');
    http.post.mockRejectedValue(error);

    await expect(new UsageDashboardClient(http).ensureExists()).rejects.toBe(error);
  });
});
