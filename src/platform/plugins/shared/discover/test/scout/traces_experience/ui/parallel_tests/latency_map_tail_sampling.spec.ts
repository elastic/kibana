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
  canManageTailSamplingPolicies,
  createTailSamplingPolicy,
  deleteTailSamplingPolicies,
} from '../fixtures';

// One file, so one worker, and the tests run in order: the map without tail-based sampling
// first, then with the Fleet policy that turns it on. The policy belongs to the whole
// cluster, not to the space, so no other file may be running while it exists: keep both
// here, and remove the policy in the `afterAll`.
spaceTest.describe(
  'Traces in Discover - latency map and tail-based sampling',
  {
    tag: [...tags.stateful.all, ...tags.serverless.observability.complete],
  },
  () => {
    spaceTest.beforeAll(async ({ scoutSpace, config, apiServices }) => {
      await setupTracesExperience(scoutSpace, config);
      // Left by a crashed run, it would turn the notice on where it must be off.
      if (canManageTailSamplingPolicies(config)) {
        await deleteTailSamplingPolicies(apiServices.fleet);
      }
    });

    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsViewer();
    });

    spaceTest.afterAll(async ({ scoutSpace, config, apiServices }) => {
      if (canManageTailSamplingPolicies(config)) {
        await deleteTailSamplingPolicies(apiServices.fleet);
      }
      await teardownTracesExperience(scoutSpace);
    });

    spaceTest(
      'says nothing about sampling without tail-based sampling',
      async ({ pageObjects }) => {
        const { charts } = pageObjects.tracesExperience;
        await pageObjects.discover.goto({ queryMode: 'esql' });
        await pageObjects.discover.writeAndSubmitEsqlQuery(LATENCY_TRACE.ESQL_QUERY);

        await expect(charts.latencyMap).toBeVisible();
        await charts.waitForLatencyMapReady();
        await expect(charts.latencyMapTailSamplingNotice).toBeHidden();
      }
    );

    spaceTest(
      'says the map shows only the traces the sampling kept with tail-based sampling',
      async ({ pageObjects, apiServices, config }) => {
        // The tags of the describe cover serverless and Cloud, and a tag on this test would
        // only add to them: skip here where there is no APM integration to edit.
        spaceTest.skip(
          !canManageTailSamplingPolicies(config),
          'needs a local stateful stack with an editable Fleet APM integration'
        );
        const { charts } = pageObjects.tracesExperience;
        await createTailSamplingPolicy(apiServices.fleet);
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
