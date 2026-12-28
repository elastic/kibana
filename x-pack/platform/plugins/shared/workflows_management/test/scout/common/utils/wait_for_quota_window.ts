/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'timers/promises';
import { playwrightTest } from '@kbn/scout';

/** Wait until just after UTC midnight only if the test could cross the daily reset. */
export const waitForQuotaWindow = async (): Promise<void> => {
  const testInfo = playwrightTest.info();
  const untilReset = new Date().setUTCHours(24, 0, 0, 0) - Date.now();
  if (untilReset <= testInfo.timeout) {
    const waitMs = untilReset + 1_000;
    testInfo.setTimeout(testInfo.timeout + waitMs);
    await delay(waitMs);
  }
};
