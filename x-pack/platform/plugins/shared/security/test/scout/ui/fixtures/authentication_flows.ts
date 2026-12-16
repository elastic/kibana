/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/scout';

/** Targets of `next` that point outside Kibana. Kibana must replace each one with the default route. */
export const INVALID_TARGET_URLS = [
  '///example.com',
  '//example.com',
  'https://example.com',

  '/\t/example.com',
  '/\n/example.com',
  '/\r/example.com',

  '/\t//example.com',
  '/\n//example.com',
  '/\r//example.com',

  '//\t/example.com',
  '//\n/example.com',
  '//\r/example.com',

  'ht\ttps://example.com',
  'ht\ntps://example.com',
  'ht\rtps://example.com',
] as const;

/**
 * Makes the `/authentication/app` route of the `test_endpoints` plugin answer `401` to every
 * request. The setting applies to the whole Kibana server.
 */
export interface AuthenticationAppUnauthorized {
  /** Starts answering `401`. */
  enable(): Promise<void>;
  /** Stops answering `401`. */
  disable(): Promise<void>;
}

export interface AuthenticationAppUnauthorizedFixtures {
  authenticationAppUnauthorized: AuthenticationAppUnauthorized;
}

/**
 * Test-scoped fixture for `AuthenticationAppUnauthorized`. It sends no request unless the test
 * enables the simulation. Its teardown disables a simulation that the test left enabled, also when
 * the test fails or times out.
 */
export const authenticationAppUnauthorizedFixture = async (
  { kbnClient }: { kbnClient: KbnClient },
  use: (authenticationAppUnauthorized: AuthenticationAppUnauthorized) => Promise<void>
): Promise<void> => {
  let mayBeEnabled = false;
  const setUnauthorized = async (simulateUnauthorized: boolean): Promise<void> => {
    await kbnClient.request({
      method: 'POST',
      path: '/authentication/app/setup',
      body: { simulateUnauthorized },
    });
  };

  await use({
    enable: async () => {
      // Set the flag first: the server can apply the change even if the request does not finish.
      mayBeEnabled = true;
      await setUnauthorized(true);
    },
    disable: async () => {
      await setUnauthorized(false);
      mayBeEnabled = false;
    },
  });

  if (mayBeEnabled) {
    await setUnauthorized(false);
  }
};
