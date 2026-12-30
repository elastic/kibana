/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-oblt/api';
import type { KibanaRole } from '@kbn/scout-oblt';
import {
  apiTest,
  LOCAL_PUBLIC_LOCATION,
  SYNTHETICS_API_URLS,
  mergeSyntheticsApiHeaders,
} from '../../../common/fixtures';
import { httpMonitorFixture } from '../../../common/fixtures/data/http_monitor';

const READ_ROLE = {
  elasticsearch: { cluster: [] },
  kibana: [{ base: [], spaces: ['default'], feature: { uptime: ['read'] } }],
} satisfies KibanaRole;

apiTest.describe('inspectSyntheticsMonitor - Read', { tag: ['@local-stateful-classic'] }, () => {
  let readHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(READ_ROLE);
    readHeaders = mergeSyntheticsApiHeaders(cookieHeader);
  });

  apiTest('requires write access to inspect a monitor', async ({ apiClient }) => {
    const response = await apiClient.post(SYNTHETICS_API_URLS.SYNTHETICS_MONITOR_INSPECT, {
      headers: readHeaders,
      body: { ...httpMonitorFixture, locations: [LOCAL_PUBLIC_LOCATION] },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(403);
  });
});
