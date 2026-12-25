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
  'Stream map node stats when the destinations reject their credentials',
  { tag: tags.serverless.observability.complete },
  () => {
    let traffic: UnitTraffic;

    test.beforeAll(async ({ kbnClient, esClient }) => {
      await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: true });
      traffic = await setUpUnitTraffic({
        kbnClient,
        esClient,
        state: 'destinations_rejecting_authentication',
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
      test(`shows the rate of destination ${id}, and flags it with a failure badge`, async ({
        pageObjects: { streams },
      }) => {
        const node = streams.getCanvasDestinationNode(id);

        await expect(node.getByTestId('streamsCanvasDestinationRate')).toHaveText(NON_ZERO);
        await expect(node.getByTestId('streamsCanvasDestinationFailures')).toBeVisible();
        await expect(node.getByTestId('streamsCanvasDestinationNotFlowing')).toHaveCount(0);
      });
    }

    test('breaks the failures down by cause, and charts the delivery over time, in the destination flyout', async ({
      page,
      pageObjects: { streams },
    }) => {
      await streams.clickCanvasNode(streams.getCanvasDestinationNode('es-production'));

      const flyout = page.testSubj.locator('streamsUnitDestinationFlyout');
      await expect(flyout).toBeVisible();
      await expect(flyout.getByTestId('streamsDestinationFailuresAuthentication')).toHaveText(
        NON_ZERO
      );
      await expect(flyout.getByTestId('streamsDestinationDeliveryChart')).toBeVisible();
    });
  }
);
