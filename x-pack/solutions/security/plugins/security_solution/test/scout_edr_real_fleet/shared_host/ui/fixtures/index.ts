/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags, test as baseTest } from '@kbn/scout-security';
import type {
  ScoutPage,
  SecurityPageObjects,
  SecurityTestFixtures,
  SecurityWorkerFixtures,
} from '@kbn/scout-security';
import {
  FLEET_AND_HOST_TIMEOUT_MS,
  withEnrolledEndpoint,
  type EnrolledEndpoint,
} from '../../../fixtures/enrolled_endpoint';
import type { EdrRealFleetPageObjects } from './page_objects';
import { extendPageObjects } from './page_objects';

export { tags };
export type { EnrolledEndpoint };

export interface EdrRealFleetTestFixtures extends SecurityTestFixtures {
  pageObjects: EdrRealFleetPageObjects;
}

export interface EdrRealFleetWorkerFixtures extends SecurityWorkerFixtures {
  enrolledEndpoint: EnrolledEndpoint;
}

export const test = baseTest.extend<EdrRealFleetTestFixtures, EdrRealFleetWorkerFixtures>({
  pageObjects: async (
    { pageObjects, page }: { pageObjects: SecurityPageObjects; page: ScoutPage },
    use: (pageObjects: EdrRealFleetPageObjects) => Promise<void>
  ) => {
    await use(extendPageObjects(pageObjects, page));
  },

  enrolledEndpoint: [
    async ({ kbnClient, esClient, log }, use) => {
      await withEnrolledEndpoint({ kbnClient, esClient, log }, async (endpoint) => {
        // FAULT INJECTION (experiment, do not merge): on stateful, never finish setup once the host
        // is enrolled. The fixture times out and its teardown is skipped, as in the CI timeouts.
        if (process.env.SCOUT_TARGET_ARCH === 'stateful') {
          log.info(
            `[fault-injection] host ${endpoint.hostname} (agent ${endpoint.agentId}) is enrolled; hanging until the fixture setup times out`
          );
          await new Promise<void>(() => {});
        }
        await use(endpoint);
      });
    },
    { scope: 'worker', timeout: FLEET_AND_HOST_TIMEOUT_MS },
  ],
});
