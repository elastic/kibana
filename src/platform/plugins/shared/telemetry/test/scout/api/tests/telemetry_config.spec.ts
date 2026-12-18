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
import { apiTest, getPreviousMinorVersion, testData } from '../fixtures';

const { INTERNAL_CONFIG_PATH, INTERNAL_HEADERS, PUBLIC_CONFIG_PATH, PUBLIC_HEADERS } = testData;

// The expected values rely on `telemetry.optIn=true`, which the default Scout server and Elastic Cloud set.
// With that default an undecided saved object and an opted-in one resolve to the same body, so only the
// opted-out cases prove that the saved object is read. `get_telemetry_opt_in.test.ts` covers the rest.
// Elastic Cloud sets `telemetry.allowChangingOptInStatus=false`, which locks the opt-in status. Every
// case stores `allowChangingOptInStatus: true` so the stored choice applies on all targets.
const BASE_CONFIG = {
  allowChangingOptInStatus: true,
  sendUsageFrom: 'server',
  labels: {},
};

apiTest.describe('Telemetry config API', { tag: tags.stateful.classic }, () => {
  const headersByPath: Record<string, Record<string, string>> = {};
  let kibanaVersion: string;
  let previousMinorVersion: string;
  let restoreSavedObject: (() => Promise<void>) | undefined;

  apiTest.beforeAll(async ({ apiServices, kbnClient, requestAuth, samlAuth }) => {
    const { apiKeyHeader } = await requestAuth.getApiKey('viewer');
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    headersByPath[PUBLIC_CONFIG_PATH] = { ...PUBLIC_HEADERS, ...apiKeyHeader };
    headersByPath[INTERNAL_CONFIG_PATH] = { ...INTERNAL_HEADERS, ...cookieHeader };
    kibanaVersion = await kbnClient.version.get();
    previousMinorVersion = getPreviousMinorVersion(kibanaVersion);
    restoreSavedObject = await apiServices.telemetrySavedObject.snapshot();
  });

  apiTest.afterAll(async () => {
    // Stays unset when `beforeAll` failed before the snapshot, so nothing is deleted by mistake.
    await restoreSavedObject?.();
  });

  for (const path of [PUBLIC_CONFIG_PATH, INTERNAL_CONFIG_PATH]) {
    apiTest(
      `returns the config opt-in when no choice is stored (${path})`,
      async ({ apiClient, apiServices }) => {
        await apiServices.telemetrySavedObject.set({ allowChangingOptInStatus: true });

        const response = await apiClient.get(path, {
          headers: headersByPath[path],
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body).toStrictEqual({
          ...BASE_CONFIG,
          optIn: true,
          telemetryNotifyUserAboutOptInDefault: true,
        });
      }
    );

    apiTest(`returns optIn true when opted in (${path})`, async ({ apiClient, apiServices }) => {
      await apiServices.telemetrySavedObject.set({
        allowChangingOptInStatus: true,
        enabled: true,
        lastVersionChecked: kibanaVersion,
      });

      const response = await apiClient.get(path, {
        headers: headersByPath[path],
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({
        ...BASE_CONFIG,
        optIn: true,
        telemetryNotifyUserAboutOptInDefault: true,
      });
    });

    apiTest(`returns optIn false when opted out (${path})`, async ({ apiClient, apiServices }) => {
      await apiServices.telemetrySavedObject.set({
        allowChangingOptInStatus: true,
        enabled: false,
        lastVersionChecked: kibanaVersion,
      });

      const response = await apiClient.get(path, {
        headers: headersByPath[path],
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({
        ...BASE_CONFIG,
        optIn: false,
        telemetryNotifyUserAboutOptInDefault: false,
      });
    });

    apiTest(
      `keeps optIn true when opted in on a previous version (${path})`,
      async ({ apiClient, apiServices }) => {
        await apiServices.telemetrySavedObject.set({
          allowChangingOptInStatus: true,
          enabled: true,
          lastVersionChecked: previousMinorVersion,
        });

        const response = await apiClient.get(path, {
          headers: headersByPath[path],
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body).toStrictEqual({
          ...BASE_CONFIG,
          optIn: true,
          telemetryNotifyUserAboutOptInDefault: true,
        });
      }
    );

    apiTest(
      `returns optIn null when opted out on a previous version (${path})`,
      async ({ apiClient, apiServices }) => {
        await apiServices.telemetrySavedObject.set({
          allowChangingOptInStatus: true,
          enabled: false,
          lastVersionChecked: previousMinorVersion,
        });

        const response = await apiClient.get(path, {
          headers: headersByPath[path],
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        // Opted out before the last minor upgrade, so the user is asked again.
        expect(response.body).toStrictEqual({
          ...BASE_CONFIG,
          optIn: null,
          telemetryNotifyUserAboutOptInDefault: false,
        });
      }
    );
  }
});
