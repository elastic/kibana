/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The latency map on the Traces page (#300467), behind `observability.tracesLatencyMapEnabled`.
 * In the sequential lane (workers: 1) because the flag override is server-wide and would
 * reach the workers of the parallel suites (see `enableTracesLatencyMap`).
 *
 * `@local-*` tags: the override needs `PUT /internal/core/_settings`, which Cloud
 * deployments do not serve, so the suite is local-only until the flag is on by default.
 */

import type { EsClient } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { enableTracesLatencyMap, removeTracesLatencyMapOverride } from '../../shared';
import { test, testData } from '../fixtures';
import {
  LATENCY_MAP_DROPPED_LABEL,
  LATENCY_MAP_FAST_GROUP,
  LATENCY_MAP_FAST_RATE,
  LATENCY_MAP_KUERY,
  LATENCY_MAP_SERVICE,
  LATENCY_MAP_SLOW_GROUP,
} from '../fixtures/constants';
import { tracesLatencyMap } from '../fixtures/synthtrace/traces_latency_map';

/** The slow traces are at the top of the map, the fast ones in its bottom row. */
const SLOW_BAND = { from: { x: 0.2, y: 0.05 }, to: { x: 0.8, y: 0.5 } };

const deleteSuiteDocuments = (esClient: EsClient) =>
  esClient.deleteByQuery({
    index: 'traces-apm*,metrics-apm*,logs-apm*',
    query: { term: { 'service.name': LATENCY_MAP_SERVICE } },
    refresh: true,
    conflicts: 'proceed',
  });

test.describe(
  'Traces - latency map',
  // Local servers only: the flag can only be overridden there (see `enableTracesLatencyMap`)
  { tag: ['@local-stateful-classic', '@local-serverless-observability_complete'] },
  () => {
    test.beforeAll(async ({ apmSynthtraceEsClient, esClient }) => {
      // What an interrupted run or a failed cleanup left behind would add to the 20.0 tpm.
      await deleteSuiteDocuments(esClient);
      await apmSynthtraceEsClient.index(
        tracesLatencyMap({
          from: new Date(testData.START_DATE).getTime(),
          to: new Date(testData.END_DATE).getTime(),
        })
      );
      // What tail-based sampling leaves behind: the metrics counted every trace before the
      // policy decided, and only the events of the traces it kept are stored.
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
    });

    test.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsViewer();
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

    test('leaves the page as it is while the flag is off', async ({
      apiServices,
      pageObjects: { tracesPage },
    }) => {
      // Off is the default; said again here so that a retry starts from it too.
      await removeTracesLatencyMapOverride(apiServices);
      await tracesPage.goto({
        rangeFrom: testData.START_DATE,
        rangeTo: testData.END_DATE,
        kuery: LATENCY_MAP_KUERY,
      });

      await expect(tracesPage.getTraceGroupRow(LATENCY_MAP_FAST_GROUP)).toBeVisible();
      await expect(tracesPage.getTraceGroupRow(LATENCY_MAP_SLOW_GROUP)).toBeVisible();
      await expect(tracesPage.latencyMap).toHaveCount(0);
    });

    test('narrows the trace groups to what is selected on the map', async ({
      apiServices,
      page,
      pageObjects: { tracesPage },
    }) => {
      await enableTracesLatencyMap(apiServices);
      await tracesPage.goto({
        rangeFrom: testData.START_DATE,
        rangeTo: testData.END_DATE,
        kuery: LATENCY_MAP_KUERY,
      });

      const fastGroup = tracesPage.getTraceGroupRow(LATENCY_MAP_FAST_GROUP);
      const slowGroup = tracesPage.getTraceGroupRow(LATENCY_MAP_SLOW_GROUP);

      await test.step('the map shows above the trace groups', async () => {
        await tracesPage.waitForLatencyMapReady();
        await expect(tracesPage.latencyMap).toBeVisible();
        await expect(fastGroup).toBeVisible();
        await expect(slowGroup).toBeVisible();

        const mapBox = await tracesPage.latencyMap.boundingBox();
        const tableBox = await tracesPage.traceGroupsTable.boundingBox();
        expect(mapBox && tableBox && mapBox.y + mapBox.height <= tableBox.y).toBe(true);
      });

      await test.step('the table counts every trace, sampled away or not', async () => {
        // Nine fast traces in ten have no event left: the rate is that of the metrics.
        await expect(fastGroup).toContainText(`${LATENCY_MAP_FAST_RATE}.0 tpm`);
      });

      await test.step('a region drawn over the slow traces narrows the table to them', async () => {
        await tracesPage.dragLatencyMapSelection(SLOW_BAND.from, SLOW_BAND.to);

        await expect(tracesPage.latencyMapSelectionBar).toBeVisible();
        await expect(fastGroup).toBeHidden();
        await expect(slowGroup).toBeVisible();
        await expect(page).toHaveURL(/latencyMapFrom=.+latencyMapMaxDuration=/);
      });

      await test.step('a reload restores the selection and the narrowed table', async () => {
        await page.reload();
        await tracesPage.waitForLatencyMapReady();

        await expect(tracesPage.latencyMapSelectionBar).toBeVisible();
        await expect(slowGroup).toBeVisible();
        await expect(fastGroup).toBeHidden();
      });

      await test.step('clearing the selection shows every trace group again', async () => {
        await tracesPage.latencyMapClearSelection.click();

        await expect(tracesPage.latencyMapSelectionBar).toBeHidden();
        await expect(fastGroup).toBeVisible();
        await expect(slowGroup).toBeVisible();
        await expect(page).not.toHaveURL(/latencyMap/);
      });

      await test.step('errors only narrows the table to the failed traces', async () => {
        await tracesPage.latencyMapFailedOnly.click();

        await expect(fastGroup).toBeHidden();
        await expect(slowGroup).toBeVisible();
        await expect(page).toHaveURL(/latencyMapFailedOnly=true/);

        await tracesPage.latencyMapFailedOnly.click();
        await expect(fastGroup).toBeVisible();
      });
    });
  }
);
