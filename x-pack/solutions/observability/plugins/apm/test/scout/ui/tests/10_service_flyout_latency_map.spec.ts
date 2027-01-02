/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The latency map in the service flyout of the service map (#312966), behind
 * `observability.tracesLatencyMapEnabled`. In the sequential lane (workers: 1) because the
 * flag override is server-wide and would reach the workers of the parallel suites.
 *
 * `@local-*` tags: the override needs `PUT /internal/core/_settings`, which Cloud
 * deployments do not serve, so the suite is local-only until the flag is on by default.
 */

import type { EsClient } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { enableTracesLatencyMap, removeTracesLatencyMapOverride } from '../../shared';
import { test, testData } from '../fixtures';
import {
  EXTENDED_TIMEOUT,
  LATENCY_MAP_DROPPED_LABEL,
  LATENCY_MAP_FAST_GROUP,
  LATENCY_MAP_KUERY,
  LATENCY_MAP_SERVICE,
  LATENCY_MAP_SLOW_GROUP,
} from '../fixtures/constants';
import { tracesLatencyMap } from '../fixtures/synthtrace/traces_latency_map';

/** The slow transactions are at the top of the map, the fast ones in its bottom row. */
const SLOW_BAND = { from: { x: 0.2, y: 0.05 }, to: { x: 0.8, y: 0.5 } };

const deleteSuiteDocuments = (esClient: EsClient) =>
  esClient.deleteByQuery({
    index: 'traces-apm*,metrics-apm*,logs-apm*',
    query: { term: { 'service.name': LATENCY_MAP_SERVICE } },
    refresh: true,
    conflicts: 'proceed',
  });

test.describe(
  'Service flyout - latency map',
  { tag: ['@local-stateful-classic', '@local-serverless-observability_complete'] },
  () => {
    test.use({ viewport: { width: 1600, height: 1200 } });

    test.beforeAll(async ({ apiServices, apmSynthtraceEsClient, esClient }) => {
      await deleteSuiteDocuments(esClient);
      await apmSynthtraceEsClient.index(
        tracesLatencyMap({
          from: new Date(testData.START_DATE).getTime(),
          to: new Date(testData.END_DATE).getTime(),
        })
      );
      // What tail-based sampling leaves behind: the metrics counted every transaction before
      // the policy decided, and only the events of the transactions it kept are stored.
      await esClient.deleteByQuery({
        index: 'traces-apm*',
        query: {
          bool: {
            filter: [
              { term: { 'service.name': LATENCY_MAP_SERVICE } },
              { term: { 'labels.name': LATENCY_MAP_DROPPED_LABEL } },
            ],
          },
        },
        refresh: true,
        conflicts: 'proceed',
      });
      await enableTracesLatencyMap(apiServices);
    });

    test.beforeEach(async ({ browserAuth, pageObjects: { serviceMapPage } }) => {
      await browserAuth.loginAsViewer();
      await serviceMapPage.gotoWithDateSelected(testData.START_DATE, testData.END_DATE, {
        kuery: LATENCY_MAP_KUERY,
      });
      await serviceMapPage.waitForMapToLoad();
      await serviceMapPage.dismissPopoverIfOpen();
      await serviceMapPage.closeOptionsPanelIfOpen();
      await serviceMapPage.openServiceNodeFlyout(LATENCY_MAP_SERVICE);
    });

    test.afterAll(async ({ apiServices, esClient }) => {
      await removeTracesLatencyMapOverride(apiServices);
      // Targeted cleanup so suite-owned docs do not linger for later sequential suites.
      // Do not call apmSynthtraceEsClient.clean() — that would wipe shared opbeans fixtures.
      try {
        await deleteSuiteDocuments(esClient);
      } catch {
        // Continue teardown even if cleanup fails
      }
    });

    test('shows the map of the service and narrows the transactions to a selection', async ({
      pageObjects: { serviceFlyoutPage },
    }) => {
      const fastGroup = serviceFlyoutPage.getTransactionName(LATENCY_MAP_FAST_GROUP);
      const slowGroup = serviceFlyoutPage.getTransactionName(LATENCY_MAP_SLOW_GROUP);

      await test.step('the map is the first view, over the key metrics', async () => {
        await expect(serviceFlyoutPage.latencyMapToggle).toBeVisible();
        await serviceFlyoutPage.waitForLatencyMapReady();
        await expect(serviceFlyoutPage.apmCharts).toBeHidden();
        await expect(serviceFlyoutPage.transactionsSection).toBeVisible({
          timeout: EXTENDED_TIMEOUT,
        });
        await expect(fastGroup).toBeVisible();
        await expect(slowGroup).toBeVisible();
      });

      await test.step('a region drawn over the slow transactions narrows the table', async () => {
        await serviceFlyoutPage.dragLatencyMapSelection(SLOW_BAND.from, SLOW_BAND.to);

        await expect(serviceFlyoutPage.latencyMapSelectionBar).toBeVisible();
        await expect(fastGroup).toBeHidden();
        await expect(slowGroup).toBeVisible();
      });

      await test.step('clearing the selection lists every group again', async () => {
        await serviceFlyoutPage.latencyMapClearSelection.click();

        await expect(serviceFlyoutPage.latencyMapSelectionBar).toBeHidden();
        await expect(fastGroup).toBeVisible();
        await expect(slowGroup).toBeVisible();
      });

      await test.step('the key metrics are a switch away', async () => {
        await serviceFlyoutPage.keyMetricsToggle.click();

        await expect(serviceFlyoutPage.latencyMap).toBeHidden();
        await expect(serviceFlyoutPage.apmCharts).toBeVisible();
      });
    });
  }
);
