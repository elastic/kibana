/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expect } from '@kbn/scout/api';
import {
  apiTest,
  getPreviousMinorVersion,
  testData,
  type TelemetrySavedObjectAttributes,
} from '../fixtures';

const { INTERNAL_CONFIG_PATH, INTERNAL_HEADERS, PUBLIC_CONFIG_PATH, PUBLIC_HEADERS } = testData;

// The expected values rely on `telemetry.optIn=true`, which the default Scout server sets.
// With that default an absent saved object and an opted-in one resolve to the same body, so only the
// opted-out cases prove that the saved object is read. `get_telemetry_opt_in.test.ts` covers the rest.
const BASE_CONFIG = {
  allowChangingOptInStatus: true,
  sendUsageFrom: 'server',
  labels: {},
};

apiTest.describe('Telemetry config API', { tag: ['@local-stateful-classic'] }, () => {
  const headersByPath: Record<string, Record<string, string>> = {};
  let kibanaVersion: string;
  let previousMinorVersion: string;
  let originalAttributes: TelemetrySavedObjectAttributes | undefined;

  apiTest.beforeAll(async ({ apiServices, kbnClient, requestAuth, samlAuth }) => {
    const { apiKeyHeader } = await requestAuth.getApiKey('viewer');
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    headersByPath[PUBLIC_CONFIG_PATH] = { ...PUBLIC_HEADERS, ...apiKeyHeader };
    headersByPath[INTERNAL_CONFIG_PATH] = { ...INTERNAL_HEADERS, ...cookieHeader };
    kibanaVersion = await kbnClient.version.get();
    previousMinorVersion = getPreviousMinorVersion(kibanaVersion);
    originalAttributes = await apiServices.telemetrySavedObject.get();
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.telemetrySavedObject.restore(originalAttributes);
  });

  for (const path of [PUBLIC_CONFIG_PATH, INTERNAL_CONFIG_PATH]) {
    apiTest(`returns the default config (${path})`, async ({ apiClient, apiServices }) => {
      await apiServices.telemetrySavedObject.delete();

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

    apiTest(`returns optIn true when opted in (${path})`, async ({ apiClient, apiServices }) => {
      await apiServices.telemetrySavedObject.set({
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
