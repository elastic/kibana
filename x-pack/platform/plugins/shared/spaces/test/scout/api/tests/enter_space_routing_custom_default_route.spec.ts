/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { COMMON_HEADERS } from '../constants';
import { apiTest } from '../fixtures';

const SPACE_ID = 'enter-routing-custom-default-space';
const DEFAULT_ROUTE = '/app/management/kibana/objects?initialQuery=type:(visualization)#/view';

apiTest.describe(
  'Enter space redirect routing with a custom default route',
  // Serverless search, security and vectordb projects pin `defaultRoute` through
  // `uiSettings.overrides`, so a space can't set its own value there.
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ apiServices, samlAuth, kbnClient }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
      await apiServices.spaces.create({ id: SPACE_ID, name: 'Enter Routing Custom Default Space' });
      await kbnClient.uiSettings.replace(
        { defaultRoute: DEFAULT_ROUTE, buildNum: 8467, 'dateFormat:tz': 'UTC' },
        { space: SPACE_ID }
      );
      await kbnClient.uiSettings.waitForEventualCacheRefresh();
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.spaces.delete(SPACE_ID);
    });

    apiTest('preserves the query string and hash of the default route', async ({ apiClient }) => {
      const response = await apiClient.get(`s/${SPACE_ID}/spaces/enter`, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
      });
      expect(response).toHaveStatusCode(302);

      const location = String(response.headers.location);
      expect(location).toContain(`/s/${SPACE_ID}/app/management/kibana/objects`);
      expect(location).toContain('initialQuery=type:(visualization)');
      expect(location).toContain('#/view');
    });
  }
);
