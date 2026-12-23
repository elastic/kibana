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

test.describe(
  'Stream map node stats when the source rejects requests with an unknown API key',
  { tag: tags.serverless.observability.complete },
  () => {
    let traffic: UnitTraffic;

    test.beforeAll(async ({ kbnClient, esClient }) => {
      await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: true });
      traffic = await setUpUnitTraffic({
        kbnClient,
        esClient,
        state: 'source_rejecting_unknown_api_keys',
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

    test('does not flag the destinations', async ({ pageObjects: { streams } }) => {
      for (const id of DESTINATIONS) {
        const node = streams.getCanvasDestinationNode(id);

        await expect(node.getByTestId('streamsCanvasDestinationRate')).toBeVisible();
        await expect(node.getByTestId('streamsCanvasDestinationFailures')).toHaveCount(0);
      }
    });

    test('shows the failed requests and their cause in the source flyout', async ({
      page,
      pageObjects: { streams },
    }) => {
      await streams.clickCanvasNode(streams.getCanvasSourceNode('shop-logs'));

      const section = page.testSubj.locator('streamsSourceRequestsSection');
      await expect(section).toBeVisible();
      // 4 of the 27 requests of the recording failed.
      await expect(section.getByTestId('streamsSourceRequestsFailedPercentage')).toContainText(
        '15'
      );
      await expect(section.getByTestId('streamsSourceRequestsAuthentication')).toBeVisible();
    });
  }
);
