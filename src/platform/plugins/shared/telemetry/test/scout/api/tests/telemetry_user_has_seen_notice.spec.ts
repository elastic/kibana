/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, testData } from '../fixtures';

const { INTERNAL_HEADERS, USER_HAS_SEEN_NOTICE_PATH } = testData;

apiTest.describe('Telemetry opt-in notice API', { tag: tags.stateful.classic }, () => {
  let headers: Record<string, string>;
  let kibanaVersion: string;
  let restoreSavedObject: (() => Promise<void>) | undefined;

  apiTest.beforeAll(async ({ apiServices, kbnClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    headers = { ...INTERNAL_HEADERS, ...cookieHeader };
    kibanaVersion = await kbnClient.version.get();
    restoreSavedObject = await apiServices.telemetrySavedObject.snapshot();
  });

  apiTest.afterAll(async () => {
    // Stays unset when `beforeAll` failed before the snapshot, so nothing is deleted by mistake.
    await restoreSavedObject?.();
  });

  apiTest('PUT marks the notice as seen', async ({ apiClient, apiServices }) => {
    await apiServices.telemetrySavedObject.delete();

    const response = await apiClient.put(USER_HAS_SEEN_NOTICE_PATH, {
      headers,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect(await apiServices.telemetrySavedObject.get()).toMatchObject({
      userHasSeenNotice: true,
      lastVersionChecked: kibanaVersion,
    });
  });
});
