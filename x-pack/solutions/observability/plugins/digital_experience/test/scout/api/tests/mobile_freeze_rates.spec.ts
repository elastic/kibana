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
      'answers the user-perceived ANR rate over a range under two days, leaving out the ANR in the background',
      async ({ apiClient }) => {
        const { anr } = await getRates(apiClient, MOBILE_APPS.freezesMobile);

        // Three Android users; the ANR whose SDK doesn't say whether the user saw it counts
        expect(anr).toMatchObject({ isDaily: false, points: [] });
        expect(anr.rate).toBeCloseTo(2 / 3);
      }
    );

    apiTest(
      'lists the Android device models, holding a rate back below the users it needs',
      async ({ apiClient }) => {
        const { devices } = await getRates(apiClient, MOBILE_APPS.freezesMobile);

        expect(devices).toStrictEqual([
          { model: FREEZE_DEVICE_MODEL, users: 3, anrUsers: 2, rate: null },
        ]);
      }
    );

    apiTest('has no ANR rate nor device models without Android users', async ({ apiClient }) => {
      const { anr, devices } = await getRates(apiClient, MOBILE_APPS.freezesMobile, {
        osName: 'iOS',
      });

      expect(anr.rate).toBeNull();
      expect(devices).toStrictEqual([]);
    });

    apiTest(
      'answers an ANR rate of zero for Android users without an ANR',
      async ({ apiClient }) => {
        const { anr, devices } = await getRates(apiClient, MOBILE_APPS.busyAndroid);

        expect(anr.rate).toBe(0);
        // Its documents have no device model
        expect(devices).toStrictEqual([]);
      }
    );
  }
);
