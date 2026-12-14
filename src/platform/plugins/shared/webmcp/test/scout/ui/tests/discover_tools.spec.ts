/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutPage } from '@kbn/scout';
import { test, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

const LOGSTASH_ES_ARCHIVE = 'src/platform/test/functional/fixtures/es_archiver/logstash_functional';
const DISCOVER_TOOLS = ['discover_get_experiment_state', 'discover_run_fixture_query'];
const HOLD_MS = Number(process.env.SCOUT_WEBMCP_HOLD_MS ?? 0);
// Registration happens after the tab view mounts and the tool module is dynamically imported.
const REGISTRATION_TIMEOUT_MS = 20_000;

/** Names of the tools the page currently exposes on the browser's WebMCP registry, or null without the API. */
const listRegisteredTools = (page: ScoutPage) =>
  page.evaluate(async () => {
    const context = (
      document as Document & {
        modelContext?: { getTools?: () => Promise<Array<{ name: string }>> };
      }
    ).modelContext;
    if (!context || typeof context.getTools !== 'function') return null;
    return (await context.getTools()).map((tool) => tool.name).sort();
  });

test.describe('WebMCP Discover tools', { tag: tags.stateful.classic }, () => {
  test.beforeAll(async ({ esArchiver }) => {
    await esArchiver.loadIfNeeded(LOGSTASH_ES_ARCHIVE);
  });

  test('registers on Discover and unregisters when leaving the app', async ({
    browserAuth,
    page,
  }) => {
    test.setTimeout(HOLD_MS + 60_000);
    await browserAuth.loginAsPrivilegedUser();

    // ES|QL mode mounts the tab view without needing a data view.
    await page.gotoApp('discover', {
      hash: "/?_a=(dataSource:(type:esql),query:(esql:'FROM logstash-* | LIMIT 10'))",
    });
    await expect
      .poll(() => listRegisteredTools(page), { timeout: REGISTRATION_TIMEOUT_MS })
      .toStrictEqual(DISCOVER_TOOLS);

    if (HOLD_MS > 0) {
      // Keep the logged-in page open so chrome-devtools-mcp can attach and drive the tools:
      //   npx chrome-devtools-mcp --browserUrl=http://127.0.0.1:9222 --categoryExperimentalWebmcp
      // eslint-disable-next-line no-console
      console.log(
        `[webmcp] holding ${page.url()} for ${HOLD_MS} ms; attach to http://127.0.0.1:9222`
      );
      // eslint-disable-next-line playwright/no-wait-for-timeout
      await page.waitForTimeout(HOLD_MS);
    }

    await page.gotoApp('home');
    await expect
      .poll(() => listRegisteredTools(page), { timeout: REGISTRATION_TIMEOUT_MS })
      .toStrictEqual([]);
  });
});
