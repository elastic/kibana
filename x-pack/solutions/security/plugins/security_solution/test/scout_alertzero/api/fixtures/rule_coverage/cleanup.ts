/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';
import { createDetectionsApi } from '@kbn/security-solution-test-api-clients/scout';
import { expectStatus, type CleanupStep, type SpaceArgs } from '../review_harness';
import { GAP_INDICATOR_INDEX } from './common';
import { listSpaceRules } from './results';
import { gapEventsIndex, gapIndicatorId } from './seed';

/**
 * The steps that remove the rules the review created, and the seeded gap and its events. They work
 * from the name the case chose before seeding, so a failed seed still gets cleaned up.
 */
export const coverageCleanUpSteps = ({
  apiClient,
  headers,
  spaceId,
  esClient,
  gapName,
}: SpaceArgs & {
  esClient: EsClient;
  /** The name the gap is seeded under. */
  gapName: string;
}): CleanupStep[] => [
  {
    // Deleting the space removes the rule's saved object, but not its scheduled task or API key.
    name: 'delete the created rules',
    run: async () => {
      for (const { id } of await listSpaceRules({ apiClient, headers, spaceId })) {
        const response = await createDetectionsApi(apiClient).deleteRule(
          { query: { id } },
          { headers, kibanaSpace: spaceId }
        );
        expectStatus('Delete a created rule', response, [200, 404]);
      }
    },
  },
  {
    name: 'delete the gap indicator',
    run: async () => {
      await esClient.delete(
        { index: GAP_INDICATOR_INDEX, id: gapIndicatorId(gapName), refresh: 'wait_for' },
        { ignore: [404] }
      );
    },
  },
  {
    name: 'delete the gap events',
    run: async () => {
      await esClient.indices.deleteDataStream({ name: gapEventsIndex(gapName) }, { ignore: [404] });
    },
  },
];
