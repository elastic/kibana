/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import { test, testData } from '../../fixtures';
import {
  SERVICE_MAP_KUERY_OPBEANS,
  SERVICE_OPBEANS_JAVA,
  SERVICE_OPBEANS_NODE,
} from '../../fixtures/constants';

// Mirrors `NODE_COLLISION_GAP` in `apm/common/service_map/constants.ts`: the space a node pushed out
// of the way keeps from the dropped one. The Scout projects don't reference the APM plugin, so the
// value is duplicated here.
const NODE_COLLISION_GAP = 16;
// Nodes that overlap by this much or less are left as they are (the resolver's `overlapThreshold`)
const OVERLAP_THRESHOLD = 0.5;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Space between two nodes on the axis they are furthest apart on; negative when they overlap. */
const getGap = (first: Rect, second: Rect): number =>
  Math.max(
    second.x - (first.x + first.width),
    first.x - (second.x + second.width),
    second.y - (first.y + first.height),
    first.y - (second.y + second.height)
  );

test.describe(
  'Service map - node collisions',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    test.use({ viewport: { width: 1600, height: 1200 } });

    test.beforeEach(async ({ browserAuth, pageObjects: { serviceMapPage } }) => {
      await browserAuth.loginAsViewer();
      await serviceMapPage.gotoWithDateSelected(testData.START_DATE, testData.END_DATE, {
        kuery: SERVICE_MAP_KUERY_OPBEANS,
      });
      await serviceMapPage.waitForMapToLoad();
      await serviceMapPage.dismissPopoverIfOpen();
      // The options menu opens by default and could cover the nodes that are dragged
      await serviceMapPage.closeOptionsPanelIfOpen();
      // The nodes are drawn once the map and its badges have loaded, and the view then fits them
      await serviceMapPage.waitForServiceNodeToLoad(SERVICE_OPBEANS_JAVA);
      await serviceMapPage.waitForServiceNodeToLoad(SERVICE_OPBEANS_NODE);
      await serviceMapPage.settleServiceMapLayout();
    });

    test('pushes a node out of the way of a node dropped on it', async ({
      pageObjects: { serviceMapPage },
    }) => {
      const overlappedBefore = await serviceMapPage.getNodeRect(SERVICE_OPBEANS_NODE);

      await test.step('drop opbeans-java over part of opbeans-node', async () => {
        await serviceMapPage.dragServiceNodeOver(SERVICE_OPBEANS_JAVA, SERVICE_OPBEANS_NODE, {
          x: 0.75,
          y: 0.6,
        });
      });

      const dropped = await serviceMapPage.getNodeRect(SERVICE_OPBEANS_JAVA);
      // Otherwise there is nothing to push
      expect(getGap(dropped, overlappedBefore)).toBeLessThan(0);

      await test.step('opbeans-node moves clear of the dropped node, with the gap', async () => {
        await expect
          .poll(async () =>
            getGap(
              await serviceMapPage.getNodeRect(SERVICE_OPBEANS_JAVA),
              await serviceMapPage.getNodeRect(SERVICE_OPBEANS_NODE)
            )
          )
          .toBeGreaterThanOrEqual(NODE_COLLISION_GAP - OVERLAP_THRESHOLD);
      });

      await test.step('opbeans-java stays where it was dropped', async () => {
        expect(await serviceMapPage.getNodeRect(SERVICE_OPBEANS_JAVA)).toStrictEqual(dropped);
      });
    });
  }
);
