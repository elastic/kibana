/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest, tags } from '../../../../../src/playwright';
import { expect } from '../../../../../api';

apiTest.describe(
  `SAML Auth fixture`,
  {
    tag: [...tags.serverless.all, ...tags.stateful.all],
  },
  () => {
    apiTest(`should create a session for 'admin' role`, async ({ samlAuth }) => {
      const credentials = await samlAuth.asInteractiveUser('admin');
      expect(credentials.cookieValue).toBeDefined();
    });

    apiTest(`should create API Key for 'admin' role`, async ({ requestAuth }) => {
      const adminApiCredentials = await requestAuth.getApiKey('admin');
      expect(adminApiCredentials.apiKey.id).toBeDefined();
      expect(adminApiCredentials.apiKey.name).toBeDefined();
    });

    // TEMPORARY: checks the [issue] link of a test that passes on retry. Remove before merge.
    apiTest(
      `TEMP fails on the first attempt, then passes (tracked suite)`,
      async ({ config, log }, testInfo) => {
        apiTest.skip(
          config.serverless || process.env.SCOUT_TARGET_DOMAIN !== 'classic',
          'One lane is enough to check the annotation'
        );
        log.info(`attempt ${testInfo.retry + 1} of ${testInfo.project.retries + 1}`);
        if (testInfo.retry === 0 && testInfo.project.retries > 0) {
          throw new Error('Intentional first-attempt failure to check the Buildkite annotation');
        }
      }
    );
  }
);
