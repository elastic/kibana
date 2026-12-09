/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, type ApiClientFixture } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { MobileFreezeRatesResponse } from '../../../../common/types/mobile';
import { FREEZE_DEVICE_MODEL, MOBILE_APPS } from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const { COMMON_HEADERS, mobileFreezeRatesPath } = testData;

apiTest.describe(
  'Digital Experience mobile freeze rates API',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    let headers: Record<string, string>;

    apiTest.beforeAll(async ({ apiServices, samlAuth }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      headers = { ...COMMON_HEADERS, ...cookieHeader };
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    const getRates = async (
      apiClient: ApiClientFixture,
      serviceName: string,
      query: Record<string, string> = {}
    ) => {
      const response = await apiClient.get(mobileFreezeRatesPath(serviceName, query), {
        headers,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileFreezeRatesResponse;
    };

    apiTest(
      'holds the user-perceived ANR rate of a range under two days back below the users it needs',
      async ({ apiClient }) => {
        const { anr } = await getRates(apiClient, MOBILE_APPS.freezesMobile);

        // Three Android users
        expect(anr).toStrictEqual(
          expect.objectContaining({
            hasUsers: true,
            isReported: true,
            isDaily: false,
            points: [],
            rate: null,
          })
        );
      }
    );

    apiTest(
      'counts the iOS users and sessions, sessions case-insensitive, holding the hang shares back below them',
      async ({ apiClient }) => {
        const { hang } = await getRates(apiClient, MOBILE_APPS.freezesMobile);

        expect(hang).toStrictEqual({
          isReported: true,
          users: 2,
          sessions: 2,
          userRate: null,
          sessionRate: null,
        });
      }
    );

    apiTest(
      'lists the Android device models, leaving out the ANR in the background, holding a rate back below the users it needs',
      async ({ apiClient }) => {
        const { devices } = await getRates(apiClient, MOBILE_APPS.freezesMobile);

        // The ANR whose SDK doesn't say whether the user saw it counts
        expect(devices).toStrictEqual([
          { model: FREEZE_DEVICE_MODEL, users: 3, anrUsers: 2, rate: null },
        ]);
      }
    );

    apiTest(
      'bins the hangs by duration, with the thresholds they were reported with',
      async ({ apiClient }) => {
        const { hangDurations, hangThresholds } = await getRates(
          apiClient,
          MOBILE_APPS.freezesMobile
        );

        expect(hangDurations).toStrictEqual([
          { bin: 'under_1s', hangs: 0 },
          { bin: '1s_to_2s', hangs: 1 },
          { bin: '2s_to_5s', hangs: 0 },
          { bin: '5s_and_over', hangs: 0 },
        ]);
        expect(hangThresholds).toStrictEqual([250]);
      }
    );

    apiTest('respects the OS filter, each platform with its own rates', async ({ apiClient }) => {
      const android = await getRates(apiClient, MOBILE_APPS.freezesMobile, { osName: 'Android' });
      const ios = await getRates(apiClient, MOBILE_APPS.freezesMobile, { osName: 'iOS' });

      expect(android.devices).toStrictEqual([
        { model: FREEZE_DEVICE_MODEL, users: 3, anrUsers: 2, rate: null },
      ]);
      expect(android.hang).toMatchObject({ users: 0, sessions: 0 });
      expect(ios.anr.hasUsers).toBe(false);
      expect(ios.devices).toStrictEqual([]);
      expect(ios.hang).toMatchObject({ users: 2, sessions: 2 });
    });

    apiTest(
      'answers no ANR rate, rather than zero, for an application that never reported a freeze',
      async ({ apiClient }) => {
        const { anr, hang, devices } = await getRates(apiClient, MOBILE_APPS.busyAndroid);

        // Its SDK may not detect ANRs
        expect(anr).toMatchObject({ hasUsers: true, isReported: false, points: [], rate: null });
        expect(hang).toMatchObject({ isReported: false, userRate: null, sessionRate: null });
        expect(devices).toStrictEqual([]);
      }
    );
  }
);
