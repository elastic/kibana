/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutTestFixtures, ScoutWorkerFixtures } from '@kbn/scout';
import { test as baseTest } from '@kbn/scout';

import { LoginSelectorPage } from './page_objects';
import type { AuthenticationAppUnauthorizedFixtures } from '../../../scout/ui/fixtures/authentication_flows';
import { authenticationAppUnauthorizedFixture } from '../../../scout/ui/fixtures/authentication_flows';

export interface LoginSelectorTestFixtures
  extends ScoutTestFixtures, AuthenticationAppUnauthorizedFixtures {
  pageObjects: ScoutTestFixtures['pageObjects'] & {
    loginSelector: LoginSelectorPage;
  };
}

export const test = baseTest.extend<LoginSelectorTestFixtures, ScoutWorkerFixtures>({
  authenticationAppUnauthorized: authenticationAppUnauthorizedFixture,
  pageObjects: async (
    {
      pageObjects,
      page,
      kbnUrl,
      config,
    }: {
      pageObjects: LoginSelectorTestFixtures['pageObjects'];
      page: LoginSelectorTestFixtures['page'];
      kbnUrl: ScoutWorkerFixtures['kbnUrl'];
      config: ScoutWorkerFixtures['config'];
    },
    use: (pageObjects: LoginSelectorTestFixtures['pageObjects']) => Promise<void>
  ) => {
    // Keep the Home app welcome screen away, so logins that land on Home show Kibana chrome.
    await page.addInitScript(() => {
      window.localStorage.setItem('home:welcome:show', 'false');
    });

    await use({
      ...pageObjects,
      // By default, the login form uses the credentials of the Scout admin user (`elastic`).
      loginSelector: new LoginSelectorPage(page, kbnUrl, config.auth),
    });
  },
});

export { INVALID_TARGET_URLS } from '../../../scout/ui/fixtures/authentication_flows';
export * from './constants';
export * from './helpers';
export type { Credentials } from './page_objects';
