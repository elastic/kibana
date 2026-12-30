/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The Grouping control of a grouped service map (#300588).
 * Lives here (not in `parallel_tests/service_map/service_map_a11y.spec.ts`) because the grouping
 * flag override is server-wide: the sequential lane (workers: 1) keeps it from reaching suites
 * running alongside (see `enableServiceMapGrouping`). Fold it into the parallel service map a11y
 * suite once grouping no longer needs the flag.
 *
 * `@local-*` tags: the flag can only be overridden on local servers.
 */

import { randomUUID } from 'crypto';
import { escapeRegExp } from 'lodash';
import { expect } from '@kbn/scout-oblt/ui';
import {
  enableServiceMapGrouping,
  removeServiceMapGroupingOverride,
  serviceMapGrouping,
} from '../../shared';
import { test, testData } from '../fixtures';
import { EXTENDED_TIMEOUT } from '../fixtures/constants';

const RUN_ID = randomUUID();

/**
 * Saved service groups belong to a space, and the map lists the strategy that groups by them only
 * when there are some. A space of its own keeps it out, so the options are always the same.
 */
const SPACE_ID = `service-map-group-by-${RUN_ID}`;

/**
 * The API global setup ingests the same fixture, and a space does not hold Elasticsearch documents:
 * environments of this run's own let the cleanup delete only the documents this suite ingested.
 */
const ENVIRONMENTS = {
  main: `${testData.SERVICE_MAP_GROUPING_ENVIRONMENT}-${RUN_ID}`,
  other: `${testData.SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT}-${RUN_ID}`,
};

/**
 * Deleting the fixture's documents takes about 33 s on serverless, more than the Elasticsearch
 * client's default request timeout of 30 s.
 */
const DELETE_FIXTURE_TIMEOUT_MS = 2 * 60_000;

const [TEAM_ZERO_NAMESPACE] = testData.SERVICE_MAP_GROUPING_TEAM_NAMESPACES;
const [TEAM_ZERO_KUBERNETES_NAMESPACE] = testData.SERVICE_MAP_GROUPING_TEAM_KUBERNETES_NAMESPACES;
const namespaceIn = (namespace: string) =>
  testData.getServiceMapGroupingNamespace(namespace, ENVIRONMENTS.main, ENVIRONMENTS.other);
/** Team zero's group by `service.namespace`. */
const TEAM_ZERO_NAMESPACE_GROUP = `service.namespace:${namespaceIn(TEAM_ZERO_NAMESPACE)}`;
/** The group by `kubernetes.namespace` of teams zero and one: it holds two teams. */
const TEAM_ZERO_KUBERNETES_NAMESPACE_GROUP = `kubernetes.namespace:${namespaceIn(
  TEAM_ZERO_KUBERNETES_NAMESPACE
)}`;

test.describe(
  'Service map - Grouping accessibility',
  // Local servers only: the flag can only be overridden there (see `enableServiceMapGrouping`)
  { tag: ['@local-stateful-classic', '@local-serverless-observability_complete'] },
  () => {
    test.beforeAll(async ({ apiServices, apmSynthtraceEsClient }) => {
      await enableServiceMapGrouping(apiServices);
      await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });
      await apmSynthtraceEsClient.index(
        serviceMapGrouping({
          from: new Date(testData.SERVICE_MAP_GROUPING_START_DATE).getTime(),
          to: new Date(testData.SERVICE_MAP_GROUPING_END_DATE).getTime(),
          environments: ENVIRONMENTS,
        })
      );
    });

    test.beforeEach(async ({ browserAuth, pageObjects: { serviceMapPage } }) => {
      await browserAuth.loginAsViewer();
      await serviceMapPage.gotoWithDateSelected(
        testData.SERVICE_MAP_GROUPING_START_DATE,
        testData.SERVICE_MAP_GROUPING_END_DATE,
        { environment: ENVIRONMENTS.main, space: SPACE_ID }
      );
      await serviceMapPage.waitForMapToLoad();
      await serviceMapPage.openOptionsPanelIfClosed();
      await expect(serviceMapPage.groupBySelect).toBeEnabled({ timeout: EXTENDED_TIMEOUT });
    });

    test.afterAll(async ({ apiServices, esClient }, testInfo) => {
      test.setTimeout(testInfo.timeout + DELETE_FIXTURE_TIMEOUT_MS);
      // Each step runs even if the ones before it failed.
      try {
        await apiServices.spaces.delete(SPACE_ID);
      } finally {
        try {
          // Only this run's documents: `apmSynthtraceEsClient.clean()` would also wipe the
          // opbeans data the other sequential suites read.
          await esClient.deleteByQuery(
            {
              index: 'traces-apm*,metrics-apm*,logs-apm*',
              query: {
                terms: { 'service.environment': [ENVIRONMENTS.main, ENVIRONMENTS.other] },
              },
              refresh: true,
              conflicts: 'proceed',
            },
            { requestTimeout: DELETE_FIXTURE_TIMEOUT_MS }
          );
        } finally {
          // So the flag doesn't stay on for later suites
          await removeServiceMapGroupingOverride(apiServices);
        }
      }
    });

    test('Grouping is labelled and passes axe', async ({
      page,
      pageObjects: { serviceMapPage },
    }) => {
      await test.step('the control is named by its visible label', async () => {
        await expect(serviceMapPage.groupByLabel).toBeVisible();
        const labelText = (await serviceMapPage.groupByLabel.textContent()) ?? '';
        expect(labelText).not.toBe('');
        await expect(serviceMapPage.groupBySelect).toHaveAccessibleName(
          new RegExp(escapeRegExp(labelText))
        );
      });

      await test.step('the options panel has no accessibility violations', async () => {
        const { violations } = await page.checkA11y({
          include: ['[data-test-subj="serviceMapOptionsPanel"]'],
        });
        expect(violations).toHaveLength(0);
      });

      await test.step('the open list of options has no accessibility violations', async () => {
        await serviceMapPage.openGroupByList();
        const { violations } = await page.checkA11y({ include: ['[role="listbox"]'] });
        expect(violations).toHaveLength(0);
        await serviceMapPage.closeGroupByList();
      });
    });

    test('Grouping changes from the keyboard and regroups the map without a new request', async ({
      page,
      pageObjects: { serviceMapPage },
    }) => {
      let serviceMapRequests = 0;
      page.on('request', (request) => {
        if (/\/internal\/apm\/service-map\?/.test(request.url())) {
          serviceMapRequests += 1;
        }
      });

      await test.step('grouped by service.namespace', async () => {
        await serviceMapPage.pickGroupByWithKeyboard('service.namespace');
        await expect(serviceMapPage.getServiceGroupNode(TEAM_ZERO_NAMESPACE_GROUP)).toBeVisible();
      });

      await test.step('grouped by kubernetes.namespace', async () => {
        await serviceMapPage.pickGroupByWithKeyboard('kubernetes.namespace');
        await expect(
          serviceMapPage.getServiceGroupNode(TEAM_ZERO_KUBERNETES_NAMESPACE_GROUP)
        ).toBeVisible();
        await expect(serviceMapPage.getServiceGroupNode(TEAM_ZERO_NAMESPACE_GROUP)).toHaveCount(0);
      });

      await test.step('screen readers get the option picked as the one selected', async () => {
        await serviceMapPage.openGroupByList();
        await expect(
          serviceMapPage.groupByList.getByRole('option', { selected: true })
        ).toHaveAttribute('data-test-subj', 'serviceMapGroupByOption-kubernetes.namespace');
        await serviceMapPage.closeGroupByList();
      });

      await test.step('not grouped with none', async () => {
        await serviceMapPage.pickGroupByWithKeyboard('none');
        await expect(serviceMapPage.serviceGroupNodes).toHaveCount(0);
        await expect(serviceMapPage.serviceNodes).not.toHaveCount(0);
      });

      await test.step('switching made no new request', async () => {
        expect(serviceMapRequests).toBe(0);
      });
    });
  }
);
