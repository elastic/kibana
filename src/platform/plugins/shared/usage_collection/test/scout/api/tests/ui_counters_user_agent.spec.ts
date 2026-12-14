/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { ReportManager, METRIC_TYPE } from '@kbn/analytics';
import { apiTest, testData, uniqueEventName } from '../fixtures';

const {
  UI_COUNTERS_APP_NAME: domainId,
  USAGE_COUNTER_SAVED_OBJECT_TYPE,
  USAGE_COUNTER_STORED_TIMEOUT,
} = testData;

// Reads the counter by ID through `kbnClient`, which works on every deployment type.
apiTest.describe('UI counters API: User-Agent reports', { tag: tags.deploymentAgnostic }, () => {
  let viewerApiCredentials: RoleApiCredentials;
  const storedCounterIds: string[] = [];

  apiTest.beforeAll(async ({ requestAuth }) => {
    viewerApiCredentials = await requestAuth.getApiKey('viewer');
  });

  apiTest.afterAll(async ({ kbnClient }) => {
    await kbnClient.savedObjects.bulkDelete({
      objects: storedCounterIds.map((id) => ({ type: USAGE_COUNTER_SAVED_OBJECT_TYPE, id })),
    });
  });

  apiTest('stores user agent reports as usage counters', async ({ apiClient, kbnClient }) => {
    const userAgent = `scout-user-agent-${uniqueEventName()}`;
    const { report } = new ReportManager().assignReports([
      { appName: domainId, type: METRIC_TYPE.USER_AGENT, userAgent },
    ]);

    const response = await apiClient.post(testData.UI_COUNTERS_REPORT_PATH, {
      headers: { ...viewerApiCredentials.apiKeyHeader, ...testData.INTERNAL_HEADERS },
      responseType: 'json',
      body: { report },
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toMatchObject({ status: 'ok' });

    // The ID contains the day of the flush in the server's timezone, which may be the local one
    // or UTC, and the flush may happen after midnight
    const candidateDayDates = new Set<string>();
    const getCandidateIds = () => {
      const now = new Date();
      candidateDayDates.add(toDayDate(now)).add(toDayDate(now, { utc: true }));
      return [...candidateDayDates].map(
        (dayDate) => `${domainId}:${userAgent}:${METRIC_TYPE.USER_AGENT}:ui:${dayDate}`
      );
    };
    getCandidateIds();

    await expect
      .poll(
        async () => {
          for (const id of getCandidateIds()) {
            try {
              const { attributes } = await kbnClient.savedObjects.get<{ count: number }>({
                type: USAGE_COUNTER_SAVED_OBJECT_TYPE,
                id,
              });
              storedCounterIds.push(id);
              return attributes.count;
            } catch {
              // Not stored yet, or stored under the other candidate ID
            }
          }
        },
        {
          timeout: USAGE_COUNTER_STORED_TIMEOUT,
          intervals: [1_000],
        }
      )
      .toBe(1);
  });
});

const toDayDate = (date: Date, { utc = false }: { utc?: boolean } = {}): string => {
  const year = utc ? date.getUTCFullYear() : date.getFullYear();
  const month = (utc ? date.getUTCMonth() : date.getMonth()) + 1;
  const day = utc ? date.getUTCDate() : date.getDate();
  return `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
};
