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
  mergeSyntheticsApiHeaders,
} from '../../../common/fixtures';
import { inspectMonitor } from '../../../common/fixtures/monitors';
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

  apiTest('inspects managed locations with redacted credentials', async ({ apiClient }) => {
    const apiResponse = await inspectMonitor(apiClient, readHeaders, {
      ...httpMonitorFixture,
      password: 'inspect-read-secret',
      locations: [LOCAL_PUBLIC_LOCATION],
    });

    expect(apiResponse.result.publicConfigs).toHaveLength(1);
    const publicConfig = apiResponse.result.publicConfigs?.[0];
    const credentialsAreRedacted =
      publicConfig?.output.api_key === '********' &&
      publicConfig?.monitors[0].streams[0].password === '********';
    expect(credentialsAreRedacted, 'Inspect must redact service and monitor credentials').toBe(
      true
    );
    expect(JSON.stringify(apiResponse)).not.toContain('inspect-read-secret');
    expect(apiResponse.result.privateConfig).toBeNull();
  });
});
