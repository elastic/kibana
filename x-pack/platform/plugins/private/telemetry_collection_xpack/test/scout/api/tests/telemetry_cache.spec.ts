/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, postUsageStats, type UsageStats } from '../fixtures';

interface CacheTimes {
  updatedAt: number;
  fetchedAt: number;
}

apiTest.describe('Telemetry usage cache', { tag: tags.stateful.classic }, () => {
  let cookieHeader: Record<string, string>;

  const getCacheTimes = async (
    apiClient: ApiClientFixture,
    refreshCache?: boolean
  ): Promise<CacheTimes[]> => {
    const response = await postUsageStats(apiClient, {
      cookieHeader,
      unencrypted: true,
      refreshCache,
    });
    expect(response).toHaveStatusCode(200);
    expect(response.body.length).toBeGreaterThan(0);

    return response.body.map(({ stats }: { stats: UsageStats }) => ({
      updatedAt: new Date(stats.cacheDetails.updatedAt).getTime(),
      fetchedAt: new Date(stats.cacheDetails.fetchedAt).getTime(),
    }));
  };

  // Compares against a previous response, because Kibana's clock can differ from the test runner's.
  const expectNewerThan = (cacheTimes: CacheTimes[], [previous]: CacheTimes[]) => {
    for (const { updatedAt, fetchedAt } of cacheTimes) {
      expect(updatedAt).toBeGreaterThan(previous.updatedAt);
      expect(fetchedAt).toBeGreaterThan(previous.fetchedAt);
    }
  };

  apiTest.beforeAll(async ({ samlAuth }) => {
    ({ cookieHeader } = await samlAuth.asInteractiveUser('viewer'));
  });

  apiTest('returns non-cached results when unencrypted', async ({ apiClient }) => {
    const cached = await getCacheTimes(apiClient, true);

    expectNewerThan(await getCacheTimes(apiClient), cached);
  });

  apiTest('grabs a fresh copy on refresh', async ({ apiClient }) => {
    const cached = await getCacheTimes(apiClient, true);

    expectNewerThan(await getCacheTimes(apiClient, true), cached);
  });
});
