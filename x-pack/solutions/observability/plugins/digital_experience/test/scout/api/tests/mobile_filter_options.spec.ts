/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { FILTER_VALUE_CAP } from '../../../../common/filter_values';
import { MOBILE_APPS } from '../../common/fixtures/mobile_data';
import { mobileFilters } from '../../common/fixtures/mobile_filters';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const { COMMON_HEADERS, TIME_RANGE, mobileFilterOptionsPath } = testData;

apiTest.describe(
  'Digital Experience mobile filter options API',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    apiTest.beforeAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    apiTest(
      'answers 400 for a range that starts after it ends',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const response = await apiClient.get(
          mobileFilterOptionsPath(MOBILE_APPS.reactNative, {
            start: TIME_RANGE.rangeTo,
            end: TIME_RANGE.rangeFrom,
          }),
          { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
        );

        expect(response).toHaveStatusCode(400);
      }
    );

    (
      [
        ['filters that are not rison', '(not-rison', 'The filters must be a list'],
        [
          'an OS version without a numeric major',
          mobileFilters({ osVersion: ['iOS beta'] }),
          'A value of osVersion must be an OS name and a numeric major',
        ],
        [
          `more than ${FILTER_VALUE_CAP} values of a filter`,
          mobileFilters({
            release: Array.from({ length: FILTER_VALUE_CAP + 1 }, (_, index) => `1.0.${index}`),
          }),
          `A filter takes at most ${FILTER_VALUE_CAP} values`,
        ],
      ] as const
    ).forEach(([name, filters, issue]) => {
      apiTest(`answers 400 naming the issue for ${name}`, async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const response = await apiClient.get(
          mobileFilterOptionsPath(MOBILE_APPS.reactNative, {
            start: TIME_RANGE.rangeFrom,
            end: TIME_RANGE.rangeTo,
            filters,
          }),
          { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
        );

        expect(response).toHaveStatusCode(400);
        expect((response.body as { message: string }).message).toContain(issue);
      });
    });
  }
);
