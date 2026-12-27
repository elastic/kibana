/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PlaywrightTestConfig } from '@playwright/test';

describe('the resolved seeded recall config on CI', () => {
  const env = process.env;
  let config: PlaywrightTestConfig;

  beforeAll(() => {
    const connector = { name: 'dummy', actionTypeId: '.inference', config: {}, secrets: {} };
    process.env = {
      ...env,
      CI: 'true',
      PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS: '6000',
      EVAL_CONNECTOR_ID: 'dummy',
      EVALUATION_CONNECTOR_ID: 'dummy',
      KIBANA_TESTING_AI_CONNECTORS: Buffer.from(JSON.stringify({ dummy: connector })).toString(
        'base64'
      ),
    };
    delete process.env.SCOUT_TEST_RETRIES;
    jest.isolateModules(() => {
      config = jest.requireActual('../../seeded_recall.playwright.config');
    });
  });

  afterAll(() => {
    process.env = env;
  });

  it('never repeats the paid sweep', () => {
    expect(config.retries).toBe(0);
  });

  it("leaves the run deadline to the runner's PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS", () => {
    expect(config.globalTimeout).toBe(6_000_000);
  });
});
