/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  spaceTest,
  LATENCY_TRACE,
  setupTracesExperience,
  teardownTracesExperience,
} from '../fixtures';

const TAIL_SAMPLING_STATUS_URL = '**/internal/apm/traces/tail_sampling_status*';

// Whether tail-based sampling is on comes from Fleet, which belongs to the whole cluster, so
// the test answers the status request itself: it does not depend on what the stack has
// configured, or change it for the specs running at the same time. The detection and the
// notice being absent when it is off have their own unit tests.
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
      'says the map shows only the traces the sampling kept when tail-based sampling is on',
      async ({ page, pageObjects }) => {
        const { charts } = pageObjects.tracesExperience;
        await page.route(TAIL_SAMPLING_STATUS_URL, (route) =>
          route.fulfill({ json: { tailSamplingEnabled: true } })
        );
        await pageObjects.discover.goto({ queryMode: 'esql' });
        await pageObjects.discover.writeAndSubmitEsqlQuery(LATENCY_TRACE.ESQL_QUERY);

        await spaceTest.step('the map is drawn with the notice in its header', async () => {
          await expect(charts.latencyMap).toBeVisible();
          await charts.waitForLatencyMapReady();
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
