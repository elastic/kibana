/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Opens a closed group's edge and one of its connections.
 * Lives in the sequential lane because the grouping flag override is server-wide
 * (see `enableServiceMapGrouping`). `@local-*` tags: CI cloud Scout cannot apply
 * `feature_flags.overrides` the way a local server does.
 */

import { expect } from '@kbn/scout-oblt/ui';
import {
  SERVICE_MAP_GROUPING_END_DATE,
  SERVICE_MAP_GROUPING_ENVIRONMENT,
  SERVICE_MAP_GROUPING_START_DATE,
} from '../../api/fixtures';
import {
  enableServiceMapGrouping,
  removeServiceMapGroupingOverride,
  serviceMapGrouping,
} from '../../shared';
import { test } from '../fixtures';

/** This run's services. The API suite ingests the same scenario under `grouping-` and leaves it. */
const SERVICE_NAME_PREFIX = 'ui-group-edge-';

test.describe(
  'Service map - group edge flyout',
  { tag: ['@local-stateful-classic', '@local-serverless-observability_complete'] },
  () => {
    test.beforeAll(async ({ apiServices, apmSynthtraceEsClient }) => {
      await enableServiceMapGrouping(apiServices);
      await apmSynthtraceEsClient.index(
        serviceMapGrouping({
          from: new Date(SERVICE_MAP_GROUPING_START_DATE).getTime(),
          to: new Date(SERVICE_MAP_GROUPING_END_DATE).getTime(),
          serviceNamePrefix: SERVICE_NAME_PREFIX,
        })
      );
    });

    test.beforeEach(async ({ browserAuth, pageObjects: { serviceMapPage } }) => {
      await browserAuth.loginAsViewer();
      await serviceMapPage.gotoWithDateSelected(
        SERVICE_MAP_GROUPING_START_DATE,
        SERVICE_MAP_GROUPING_END_DATE,
        { environment: SERVICE_MAP_GROUPING_ENVIRONMENT }
      );
      await serviceMapPage.waitForMapToLoad();
      await serviceMapPage.dismissPopoverIfOpen();
      await serviceMapPage.closeOptionsPanelIfOpen();
    });

    test.afterAll(async ({ apiServices, esClient }) => {
      await removeServiceMapGroupingOverride(apiServices);
      try {
        await esClient.deleteByQuery({
          index: 'traces-apm*,metrics-apm*,logs-apm*',
          query: { prefix: { 'service.name': SERVICE_NAME_PREFIX } },
          refresh: true,
          conflicts: 'proceed',
        });
      } catch {
        // Continue teardown even if cleanup fails
      }
    });

    test('opens a group edge and one of its connections', async ({
      pageObjects: { serviceMapPage },
    }) => {
      const groupLabel = await serviceMapPage.openClosedGroupEdgeFlyout();

      await expect(serviceMapPage.serviceGroupEdgeFlyoutTitle).toContainText(groupLabel);
      await expect(serviceMapPage.serviceGroupEdgeFlyoutTitle).toContainText('→');

      const rowName = await serviceMapPage.openGroupEdgeConnection();
      const source = rowName.split('→')[0]?.trim() ?? '';

      await expect(serviceMapPage.serviceGroupEdgeFlyout).toBeVisible();
      await expect(serviceMapPage.requestFlyout).toBeVisible();
      await expect(serviceMapPage.requestFlyoutTitle).toContainText(source);
      await expect(serviceMapPage.requestFlyoutTitle).toContainText('→');
    });
  }
);
