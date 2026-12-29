/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest } from '../fixtures';
import { seedEndpointHosts, type SeededEndpointHosts } from '../../common/seed_endpoint_hosts';
import { PARALLEL_HOST_SEED_TIMEOUT_MS, requireHost } from '../../common/get_file_spec_helpers';

const RESPONSE_ACTION_COMMANDS = [
  'isolate',
  'release',
  'processes',
  'kill-process',
  'suspend-process',
  'get-file',
  'execute',
  'upload',
  'scan',
] as const;

// Local only: the seeder needs the file-realm system-indices user, which Cloud serverless does not have.
spaceTest.describe(
  'Response console help panel on Security Complete with Endpoint Complete as endpoint_operations_analyst',
  { tag: ['@local-serverless-security_complete'] },
  () => {
    let seeded: SeededEndpointHosts | undefined;

    spaceTest.beforeAll(async ({ esClient, kbnClient, scoutSpace, config }) => {
      spaceTest.setTimeout(PARALLEL_HOST_SEED_TIMEOUT_MS);
      seeded = await seedEndpointHosts({
        esClient,
        kbnClient,
        spaceId: scoutSpace.id,
        config,
        count: 1,
        isolation: false,
      });
    });

    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsEndpointOperationsAnalyst();
    });

    spaceTest.afterAll(async () => {
      await seeded?.cleanup();
    });

    spaceTest('lists every response action in the help panel', async ({ pageObjects }) => {
      const host = requireHost(seeded);
      const { endpointList, responseConsole } = pageObjects;

      await spaceTest.step('opens the help panel of the seeded host console', async () => {
        await endpointList.goto();
        await expect(endpointList.rowFor(host.hostname)).toBeVisible();
        await endpointList.openResponder(host.hostname);
        await expect(responseConsole.overlay).toBeVisible();
        await responseConsole.openHelpPanel();
      });

      for (const command of RESPONSE_ACTION_COMMANDS) {
        await spaceTest.step(`the help panel lists ${command}`, async () => {
          await expect.soft(responseConsole.helpPanelResponseAction(command)).toBeVisible();
        });
      }
    });
  }
);
