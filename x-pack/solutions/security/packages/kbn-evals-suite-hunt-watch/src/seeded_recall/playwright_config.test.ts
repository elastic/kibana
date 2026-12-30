/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PlaywrightTestConfig } from '@playwright/test';

// Playwright refuses to load twice in one process, and each case loads the config again.
let mockPlaywright: unknown;
jest.mock('@playwright/test', () => (mockPlaywright ??= jest.requireActual('@playwright/test')));

describe('the resolved seeded recall config on CI', () => {
  const env = process.env;

  const loadConfig = (globalTimeoutSeconds?: string): PlaywrightTestConfig => {
    const connector = { name: 'dummy', actionTypeId: '.inference', config: {}, secrets: {} };
    process.env = {
      ...env,
      CI: 'true',
      EVAL_CONNECTOR_ID: 'dummy',
      EVALUATION_CONNECTOR_ID: 'dummy',
      KIBANA_TESTING_AI_CONNECTORS: Buffer.from(JSON.stringify({ dummy: connector })).toString(
        'base64'
      ),
    };
    delete process.env.SCOUT_TEST_RETRIES;
    delete process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS;
    if (globalTimeoutSeconds !== undefined) {
      process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS = globalTimeoutSeconds;
    }
    let config: PlaywrightTestConfig = {};
    jest.isolateModules(() => {
      config = jest.requireActual('../../seeded_recall.playwright.config');
    });
    return config;
  };

  afterEach(() => {
    process.env = env;
  });

  it('never repeats the paid sweep', () => {
    expect(loadConfig().retries).toBe(0);
  });

  it('is not stopped by the 30 minute CI default, which is shorter than the sweep budget', () => {
    expect(loadConfig().globalTimeout).toBe(0);
  });

  it('keeps a run deadline set through PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS', () => {
    expect(loadConfig('6000').globalTimeout).toBe(6_000_000);
  });
});
