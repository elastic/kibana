/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { expect } from '@kbn/scout/ui';
import { test } from '../fixtures';
import { setUpUnitTraffic } from '../fixtures/unit_traffic';
import type { UnitTraffic } from '../fixtures/unit_traffic';

const DESTINATIONS = ['es-production', 'es-staging'];

/** At least one digit that is not zero: a value that is there, and is not 0. */
const NON_ZERO = /[1-9]/;

test.describe(
  'Stream map node stats when every request succeeds',
  { tag: tags.serverless.observability.complete },
  () => {
    let traffic: UnitTraffic;

    test.beforeAll(async ({ kbnClient, esClient }) => {
      await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: true });
      traffic = await setUpUnitTraffic({
        kbnClient,
        esClient,
        state: 'all_components_successful_traffic',
      });
    });

    test.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsAdmin();
      await pageObjects.streams.gotoStreamsLayoutTab('map');
    });

    test.afterAll(async ({ kbnClient }) => {
      await traffic?.tearDown();
      await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: false });
    });

    for (const id of DESTINATIONS) {
      test(`shows the rate and the latency of destination ${id}, and no failures`, async ({
        pageObjects: { streams },
      }) => {
        const node = streams.getCanvasDestinationNode(id);

        await expect(node.getByTestId('streamsCanvasDestinationRate')).toHaveText(NON_ZERO);
        await expect(node.getByTestId('streamsCanvasDestinationLatency')).toHaveText(NON_ZERO);
        await expect(node.getByTestId('streamsCanvasDestinationNotFlowing')).toHaveCount(0);
        await expect(node.getByTestId('streamsCanvasDestinationFailures')).toHaveCount(0);
      });
    }

    test('shows the throughput of the processor', async ({ page }) => {
      const node = page.testSubj.locator('streamsCanvasProcessingNode');

      await expect(node.getByTestId('streamsCanvasProcessingNodeRate')).toHaveText(NON_ZERO);
      await expect(node.getByTestId('streamsCanvasProcessingNodeDuration')).toHaveText(NON_ZERO);
    });

    test('shows the stats of the source node, and no failure badge', async ({
      pageObjects: { streams },
    }) => {
      const node = streams.getCanvasSourceNode('shop-logs');

      await expect(node.getByTestId('streamsCanvasSourceRate')).toHaveText(NON_ZERO);
      await expect(node.getByTestId('streamsCanvasSourceFailures')).toHaveCount(0);
    });
  }
);
