/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { MobileFreezesResponse } from '../../../../common/types/mobile';
import {
  FREEZES_AT_LATER_TIMESTAMP,
  FREEZES_AT_TIMESTAMP,
  FREEZE_ENVIRONMENT,
  FREEZE_LATER_RELEASE,
  FREEZE_TOTALS,
  LATER_TIMESTAMP,
  MOBILE_APPS,
  SECOND_ANR_TIMESTAMP,
  TIMESTAMP,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const { COMMON_HEADERS, TIME_RANGE, mobileFreezesPath } = testData;

const NO_FREEZES = { anr: 0, hang: 0 };

apiTest.describe('Digital Experience mobile freezes API', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  let headers: Record<string, string>;

  apiTest.beforeAll(async ({ apiServices, samlAuth }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    headers = { ...COMMON_HEADERS, ...cookieHeader };
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  const getTotals = async (apiClient: ApiClientFixture, query: Record<string, string>) => {
    const response = await apiClient.get(mobileFreezesPath(MOBILE_APPS.freezesMobile, query), {
      headers,
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    return (response.body as MobileFreezesResponse).totals;
  };

  apiTest(
    'answers the ANRs and hangs per bucket, zero where there were none, and their totals',
    async ({ apiClient }) => {
      const response = await apiClient.get(mobileFreezesPath(MOBILE_APPS.freezesMobile), {
        headers,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { points, totals, histogram } = response.body as MobileFreezesResponse;
      // The handled exception of the same app is no freeze
      expect(totals).toStrictEqual(FREEZE_TOTALS);
      expect(histogram).toMatchObject({
        start: Date.parse(TIME_RANGE.rangeFrom),
        end: Date.parse(TIME_RANGE.rangeTo),
      });
      // Every bucket of the range in order, the freezes in the bucket of their minute
      expect(histogram.interval.unit).toBe('s');
      const intervalMs = histogram.interval.value * 1000;
      const freezesAt: Record<number, typeof NO_FREEZES> = {
        [Date.parse(TIMESTAMP)]: FREEZES_AT_TIMESTAMP,
        [Date.parse(LATER_TIMESTAMP)]: FREEZES_AT_LATER_TIMESTAMP,
      };
      expect(points).toStrictEqual(
        Array.from(
          { length: (histogram.end - histogram.start) / intervalMs },
          (_, index) => histogram.start + index * intervalMs
        ).map((timestamp) => ({ timestamp, ...(freezesAt[timestamp] ?? NO_FREEZES) }))
      );
    }
  );

  apiTest(
    'has no points nor freezes for an application whose SDK reported none',
    async ({ apiClient }) => {
      const response = await apiClient.get(mobileFreezesPath(MOBILE_APPS.busyAndroid), {
        headers,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { points, totals } = response.body as MobileFreezesResponse;
      expect(points).toStrictEqual([]);
      expect(totals).toStrictEqual(NO_FREEZES);
    }
  );

  apiTest('respects the OS, release and environment filters', async ({ apiClient }) => {
    // ANRs come from Android, hangs from iOS
    expect(await getTotals(apiClient, { osName: 'Android' })).toStrictEqual({
      anr: FREEZE_TOTALS.anr,
      hang: 0,
    });
    expect(await getTotals(apiClient, { osName: 'iOS' })).toStrictEqual({
      anr: 0,
      hang: FREEZE_TOTALS.hang,
    });
    expect(await getTotals(apiClient, { release: FREEZE_LATER_RELEASE })).toStrictEqual(
      FREEZES_AT_LATER_TIMESTAMP
    );
    expect(await getTotals(apiClient, { environment: FREEZE_ENVIRONMENT })).toStrictEqual(
      FREEZES_AT_LATER_TIMESTAMP
    );
    expect(await getTotals(apiClient, { release: '9.9.9' })).toStrictEqual(NO_FREEZES);
  });

  apiTest(
    'counts only the freezes of the time range, with its start and without its end',
    async ({ apiClient }) => {
      const getTotals = async (query: Record<string, string>) => {
        const response = await apiClient.get(mobileFreezesPath(MOBILE_APPS.freezesMobile, query), {
          headers,
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
        return (response.body as MobileFreezesResponse).totals;
      };

      // The second ANR on the start counts, the ANR and hang before it don't
      expect(await getTotals({ start: SECOND_ANR_TIMESTAMP })).toStrictEqual({ anr: 2, hang: 0 });
      // The ANR on the end doesn't count
      expect(await getTotals({ end: LATER_TIMESTAMP })).toStrictEqual(FREEZES_AT_TIMESTAMP);
    }
  );

  apiTest('answers 400 for a range that starts after it ends', async ({ apiClient }) => {
    const response = await apiClient.get(
      mobileFreezesPath(MOBILE_APPS.freezesMobile, {
        start: TIME_RANGE.rangeTo,
        end: TIME_RANGE.rangeFrom,
      }),
      { headers, responseType: 'json' }
    );

    expect(response).toHaveStatusCode(400);
  });
});
