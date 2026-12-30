/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutParallelWorkerFixtures } from '@kbn/scout';
import { createLazyPageObject } from '@kbn/scout';
import type { DiscoverPageObjects } from '../../../common/ui/fixtures';
import { spaceTest as spaceBaseTest } from '../../../common/ui/fixtures';
import { TracesExperiencePage } from './page_objects';

export interface TracesExperienceTestFixtures {
  pageObjects: DiscoverPageObjects & {
    tracesExperience: TracesExperiencePage;
  };
}

export const spaceTest = spaceBaseTest.extend<
  TracesExperienceTestFixtures,
  ScoutParallelWorkerFixtures
>({
  pageObjects: async ({ pageObjects, page }, use) => {
    const extendedPageObjects: TracesExperienceTestFixtures['pageObjects'] = {
      ...pageObjects,
      tracesExperience: createLazyPageObject(
        TracesExperiencePage,
        page,
        pageObjects.dataGrid,
        pageObjects.docViewer,
        pageObjects.controls
      ),
    };

    await use(extendedPageObjects);
  },
});

export {
  TRACES,
  RICH_TRACE,
  MINIMAL_TRACE,
  PRODUCER_TRACE,
  DEEP_TRACE,
  OTEL_SERVICE,
  LATENCY_TRACE,
} from './constants';
export type { DiscoverPageObjects } from '../../../common/ui/fixtures';
export { setupTracesExperience, teardownTracesExperience } from './setup';
export {
  canManageTailSamplingPolicies,
  createTailSamplingPolicy,
  deleteTailSamplingPolicies,
} from './tail_sampling_policy';
export { openServiceFlyoutFromAboutSection, expectTracesExperienceEnabled } from './helpers';
export {
  richTrace,
  traceCorrelatedLogs,
  minimalTraceCorrelatedLogs,
  deepTrace,
  otelTrace,
} from './synthtrace/complete_traces_experience';
export { indexUnprocessedOtelTrace } from './synthtrace/otel_unprocessed';
export { latencyMapTraces } from './synthtrace/latency_map_traces';
