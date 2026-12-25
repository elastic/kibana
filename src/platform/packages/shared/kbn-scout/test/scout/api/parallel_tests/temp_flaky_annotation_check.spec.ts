/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest, tags } from '../../../../src/playwright';

// TEMPORARY: checks the Buildkite annotation of tests that pass on retry. Remove before merge.
apiTest.describe(`TEMP flaky annotation check`, { tag: tags.stateful.classic }, () => {
  apiTest(
    `fails on the first attempt, then passes (no tracked issue)`,
    async ({ log }, testInfo) => {
      log.info(`attempt ${testInfo.retry + 1} of ${testInfo.project.retries + 1}`);
      if (testInfo.retry === 0 && testInfo.project.retries > 0) {
        throw new Error('Intentional first-attempt failure to check the Buildkite annotation');
      }
    }
  );
});
