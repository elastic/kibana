/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest as baseSpaceTest, test as baseTest, tags } from '@kbn/scout-security';
import type {
  ScoutPage,
  SecurityPageObjects,
  SecurityParallelTestFixtures,
  SecurityParallelWorkerFixtures,
  SecurityTestFixtures,
  SecurityWorkerFixtures,
} from '@kbn/scout-security';
import type { PolicyData } from '../../../../../common/endpoint/types';
import { EndpointArtifactItemTracker } from './endpoint_artifact_items';
import {
  createScoutEndpointPolicy,
  deleteScoutEndpointPolicy,
  getCreatedPackagePolicy,
} from '../../../edr_response_actions/common/endpoint_policy';
import { extendPageObjects } from './page_objects';
import type { ArtifactTabPageObjects } from './page_objects';

export type { PolicyArtifactKind, BlocklistOperator, BlocklistMatchField } from './page_objects';

export interface ArtifactTabTestFixtures extends SecurityParallelTestFixtures {
  pageObjects: ArtifactTabPageObjects;
  /**
   * Items this test creates on an agnostic artifact list. Deleted by
   * `item_id` after the test, whether it passed, failed, or was skipped
   * mid-run, so nothing another spec file created is touched.
   */
  endpointArtifactItems: EndpointArtifactItemTracker;
}

export interface ArtifactTabWorkerFixtures {
  endpointPolicy: PolicyData;
}

/**
 * Playwright worker fixtures always have their own timeout slot. When this
 * option is omitted, the slot is Scout's project `timeout` (60000ms) and the
 * error is `Fixture "endpointPolicy" timeout of 60000ms exceeded during setup`.
 * A numeric literal here is the form Playwright copies onto the registration
 * (`value[1].timeout`); `test.setTimeout` / `describe.configure` do not change
 * worker-fixture setup time.
 *
 * Keep this under the test timeout only if setup is fast. If setup still fails,
 * this number must appear in the error (proving the option was applied).
 */
const ENDPOINT_POLICY_FIXTURE_TIMEOUT_MS = 300_000;

/**
 * One endpoint package policy per Playwright worker, created in that worker's
 * Scout space. Artifact lists stay agnostic (cluster-wide): files on the
 * shared-list suites isolate by owning a single list id, and files on the
 * item-scoped suites by touching only the items they create.
 *
 * Do not call `scoutSpace.savedObjects.cleanStandardList()` from a spec
 * `afterAll`: that list includes ingest agent/package policies, and a worker
 * reuses this fixture across files.
 */
export const spaceTest = baseSpaceTest.extend<ArtifactTabTestFixtures, ArtifactTabWorkerFixtures>({
  pageObjects: async (
    { pageObjects, page }: { pageObjects: SecurityPageObjects; page: ScoutPage },
    use: (pageObjects: ArtifactTabPageObjects) => Promise<void>
  ) => {
    await use(extendPageObjects(pageObjects, page));
  },
  endpointArtifactItems: async (
    { apiServices }: { apiServices: SecurityParallelWorkerFixtures['apiServices'] },
    use: (tracker: EndpointArtifactItemTracker) => Promise<void>
  ) => {
    const tracker = new EndpointArtifactItemTracker(apiServices.endpointArtifacts);
    await use(tracker);
    await tracker.cleanup();
  },
  endpointPolicy: [
    async ({ kbnClient, scoutSpace, log }, use) => {
      const indexed = await createScoutEndpointPolicy(
        kbnClient,
        log,
        `Scout artifact tabs ${scoutSpace.id}`,
        scoutSpace.id
      );
      await use(getCreatedPackagePolicy(indexed));
      await deleteScoutEndpointPolicy(kbnClient, log, indexed, scoutSpace.id);
    },
    { scope: 'worker', timeout: ENDPOINT_POLICY_FIXTURE_TIMEOUT_MS },
  ],
});

export interface ArtifactSequentialTestFixtures extends SecurityTestFixtures {
  pageObjects: ArtifactTabPageObjects;
  /** Same tracker as `ArtifactTabTestFixtures.endpointArtifactItems`. */
  endpointArtifactItems: EndpointArtifactItemTracker;
}

/**
 * For the sequential config (`playwright.config.ts`): the same two fixtures
 * `spaceTest` adds, over the single-thread `test`. There is no Scout space and
 * no `endpointPolicy` worker fixture, because the specs there need neither
 * and the config has no Fleet global setup.
 */
export const test = baseTest.extend<ArtifactSequentialTestFixtures, SecurityWorkerFixtures>({
  pageObjects: async (
    { pageObjects, page }: { pageObjects: SecurityPageObjects; page: ScoutPage },
    use: (pageObjects: ArtifactTabPageObjects) => Promise<void>
  ) => {
    await use(extendPageObjects(pageObjects, page));
  },
  endpointArtifactItems: async (
    { apiServices }: { apiServices: SecurityWorkerFixtures['apiServices'] },
    use: (tracker: EndpointArtifactItemTracker) => Promise<void>
  ) => {
    const tracker = new EndpointArtifactItemTracker(apiServices.endpointArtifacts);
    await use(tracker);
    await tracker.cleanup();
  },
});

export { tags };
