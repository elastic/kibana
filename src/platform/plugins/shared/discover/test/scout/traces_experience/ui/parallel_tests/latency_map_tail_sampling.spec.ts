/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { tags } from '@kbn/scout';
import type { ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  spaceTest,
  LATENCY_TRACE,
  setupTracesExperience,
  teardownTracesExperience,
} from '../fixtures';

const TAIL_SAMPLING_STATUS_URL = '**/internal/apm/traces/tail_sampling_status*';
/**
 * How long the page gets to ask. The wait starts when it is created, before Discover loads and
 * the map mounts, which takes well over the default 10s on a slow serverless project.
 */
const STATUS_REQUEST_TIMEOUT_MS = 60_000;

/**
 * Answers the request that asks APM whether tail-based sampling is on, and waits for the page
 * to have it. Whether it is on comes from Fleet, which belongs to the whole cluster: the
 * answer is given here so that the test does not depend on what the stack has configured, or
 * change it for the other specs running at the same time. The detection itself has its own
 * unit tests.
 */
const answerTailSamplingStatus = async (page: ScoutPage, tailSamplingEnabled: boolean) => {
  await page.route(TAIL_SAMPLING_STATUS_URL, (route) =>
    route.fulfill({ json: { tailSamplingEnabled } })
  );
  return page.waitForResponse(TAIL_SAMPLING_STATUS_URL, { timeout: STATUS_REQUEST_TIMEOUT_MS });
};

/** Lets the page draw what the answer says: the badge is state set from the response. */
const settle = (page: ScoutPage) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );

spaceTest.describe(
  'Traces in Discover - latency map and tail-based sampling',
  {
    tag: [...tags.stateful.all, ...tags.serverless.observability.complete],
  },
  () => {
    spaceTest.beforeAll(async ({ scoutSpace, config }) => {
      await setupTracesExperience(scoutSpace, config);
    });

    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsViewer();
    });

    spaceTest.afterAll(async ({ scoutSpace }) => {
      await teardownTracesExperience(scoutSpace);
    });

    spaceTest(
      'says nothing about sampling when tail-based sampling is off',
      async ({ page, pageObjects }) => {
        const { charts } = pageObjects.tracesExperience;
        const answered = answerTailSamplingStatus(page, false);
        await pageObjects.discover.goto({ queryMode: 'esql' });
        await pageObjects.discover.writeAndSubmitEsqlQuery(LATENCY_TRACE.ESQL_QUERY);

        await expect(charts.latencyMap).toBeVisible();
        await charts.waitForLatencyMapReady();
        // Only once APM has answered does hidden mean "off" rather than "not asked yet".
        await answered;
        await settle(page);
        await expect(charts.latencyMapTailSamplingNotice).toBeHidden();
      }
    );

    spaceTest(
      'says the map shows only the traces the sampling kept when tail-based sampling is on',
      async ({ page, pageObjects }) => {
        const { charts } = pageObjects.tracesExperience;
        const answered = answerTailSamplingStatus(page, true);
        await pageObjects.discover.goto({ queryMode: 'esql' });
        await pageObjects.discover.writeAndSubmitEsqlQuery(LATENCY_TRACE.ESQL_QUERY);

        await spaceTest.step('the map is drawn with the notice in its header', async () => {
          await expect(charts.latencyMap).toBeVisible();
          await charts.waitForLatencyMapReady();
          await answered;
          await expect(charts.latencyMapTailSamplingNotice).toBeVisible();
          await expect(charts.latencyMapTailSamplingPopover).toBeHidden();
        });

        await spaceTest.step('the notice explains it and links the docs and APM', async () => {
          await charts.latencyMapTailSamplingNotice.click();
          await expect(charts.latencyMapTailSamplingPopover).toContainText(
            'counts and failure rates may not reflect all requests'
          );
          await expect(charts.latencyMapTailSamplingDocsLink).toHaveAttribute(
            'href',
            /transaction-sampling/
          );
          await expect(charts.latencyMapTailSamplingTracesLink).toHaveAttribute(
            'href',
            /\/app\/apm\/traces\?.*rangeFrom=/
          );
        });
      }
    );
  }
);
