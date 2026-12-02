/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test } from '../../fixtures';
import { EXTENDED_TIMEOUT } from '../../fixtures/constants';

const APM_SERVER_SECTIONS = [
  'APM Server',
  'Linux DEB',
  'Linux RPM',
  'Other Linux',
  'macOS',
  'Windows',
  'Fleet',
];

const APM_AGENT_SECTIONS = [
  'APM Agents',
  'Java',
  'RUM (JS)',
  'Node.js',
  'Django',
  'Flask',
  'Ruby on Rails',
  'Rack',
  'Go',
  '.NET',
  'PHP',
];

async function expectDocsPageToLoad(
  page: ScoutPage,
  link: Locator,
  expected: { url: RegExp; title: RegExp }
) {
  await link.waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });

  // The tutorial links navigate the current tab to the docs site.
  await link.click();

  await expect(page).toHaveURL(expected.url, { timeout: EXTENDED_TIMEOUT });
  await expect(page).toHaveTitle(expected.title, { timeout: EXTENDED_TIMEOUT });
}

// Stateful-only: classic Kibana Home `#/tutorial/apm` does not exist on serverless.
test.describe('APM tutorial', { tag: tags.stateful.classic }, () => {
  test.beforeEach(async ({ browserAuth, page, kbnUrl }) => {
    await browserAuth.loginAsViewer();
    await page.goto(`${kbnUrl.app('home')}#/tutorial/apm`);
    await page
      .getByTestId('activateFullScreenButton')
      .waitFor({ state: 'visible', timeout: EXTENDED_TIMEOUT });
  });

  test('includes the section for the APM Server', async ({ page }) => {
    for (const section of APM_SERVER_SECTIONS) {
      await expect(page.getByText(section, { exact: true })).not.toHaveCount(0, {
        timeout: EXTENDED_TIMEOUT,
      });
    }
  });

  test('includes the section for the APM agents', async ({ page }) => {
    for (const section of APM_AGENT_SECTIONS) {
      await expect(page.getByText(section, { exact: true })).not.toHaveCount(0, {
        timeout: EXTENDED_TIMEOUT,
      });
    }
  });

  // These tests follow the links to the live docs site, so a retired docs path (404) fails them.
  test('"Learn more" opens the APM get started docs', async ({ page }) => {
    await expectDocsPageToLoad(page, page.getByRole('link', { name: 'Learn more', exact: true }), {
      url: /\/docs\/solutions\/observability\/apm\/get-started/,
      title: /Get started with Elastic APM/,
    });
  });

  test('the RUM (JS) documentation link opens the RUM configuration docs', async ({ page }) => {
    await page.getByRole('tab', { name: 'RUM (JS)', exact: true }).click();
    await expectDocsPageToLoad(
      page,
      page.getByRole('link', { name: 'documentation', exact: true }),
      {
        url: /\/docs\/solutions\/observability\/apm\/apm-server\/configure-real-user-monitoring-rum/,
        title: /Configure Real User Monitoring \(RUM\)/,
      }
    );
  });
});
