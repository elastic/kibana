/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { MobileCrashGroupDetailResponse } from '../../../../common/types/mobile';
import { CRASH_APPS } from '../../common/fixtures/mobile_crash_data';
import { MOBILE_APPS } from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const { COMMON_HEADERS, mobileCrashGroupsPath } = testData;

// The groups, breakdowns and latest crash read the summaries: `mobile_summaries.spec.ts` covers them.
apiTest.describe('Digital Experience mobile crashes API', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  let headers: Record<string, string>;

  apiTest.beforeAll(async ({ apiServices, samlAuth }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    headers = { ...COMMON_HEADERS, ...cookieHeader };
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  apiTest('answers 400 for a kind other than crashes or freezes', async ({ apiClient }) => {
    const response = await apiClient.get(
      mobileCrashGroupsPath(MOBILE_APPS.freezesMobile, { kind: 'errors' }),
      { headers, responseType: 'json' }
    );

    expect(response).toHaveStatusCode(400);
  });

  apiTest('has no latest crash for a fingerprint without crashes', async ({ apiClient }) => {
    const response = await apiClient.get(
      mobileCrashGroupsPath(CRASH_APPS.android, { fingerprint: 'no-such-group' }),
      { headers, responseType: 'json' }
    );

    expect(response).toHaveStatusCode(200);
    const detail = response.body as MobileCrashGroupDetailResponse;
    expect(detail.latestCrash).toBeNull();
    expect(detail.beforeCrash).toStrictEqual([]);
  });

  apiTest('rejects a fingerprint longer than any', async ({ apiClient }) => {
    const response = await apiClient.get(
      mobileCrashGroupsPath(CRASH_APPS.android, { fingerprint: 'a'.repeat(257) }),
      { headers, responseType: 'json' }
    );

    expect(response).toHaveStatusCode(400);
  });
});
