/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_SOLUTION_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import type { EsClient } from '@kbn/scout-security';
import { createDetectionsApi } from '@kbn/security-solution-test-api-clients/scout';
import { expectStatus, type CleanupStep, type SpaceArgs } from '../review_harness';
import { GAP_INDICATOR_INDEX } from './common';
import { listSpaceRules } from './results';
import {
  coveringRule,
  gapEventsIndex,
  gapIndicatorId,
  PREBUILT_RULE_VERSION,
  ruleAssetId,
  SYSTEM_INDEX_WRITE,
} from './seed';

/** Removes the gap seeded under `gapName` and its events. */
export const gapCleanUpSteps = (esClient: EsClient, gapName: string): CleanupStep[] => [
  {
    name: `delete gap ${gapName}`,
    run: async () => {
      await esClient.delete(
        { index: GAP_INDICATOR_INDEX, id: gapIndicatorId(gapName), refresh: 'wait_for' },
        { ignore: [404] }
      );
    },
  },
  {
    name: `delete the events of gap ${gapName}`,
    run: async () => {
      await esClient.indices.deleteDataStream({ name: gapEventsIndex(gapName) }, { ignore: [404] });
    },
  },
];

/** Removes the rules the review created, and the seeded gap and its events. */
export const coverageCleanUpSteps = ({
  apiClient,
  headers,
  spaceId,
  esClient,
  gapName,
}: SpaceArgs & {
  esClient: EsClient;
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
  ...gapCleanUpSteps(esClient, gapName),
  {
    // A test writes the asset at its version and, to make a proposal stale, at the next one.
    name: 'delete the prebuilt rule assets',
    run: async () => {
      const { ruleId } = coveringRule(gapName);
      for (const version of [PREBUILT_RULE_VERSION, PREBUILT_RULE_VERSION + 1]) {
        await esClient.delete(
          {
            index: SECURITY_SOLUTION_SAVED_OBJECT_INDEX,
            id: ruleAssetId(ruleId, version),
            refresh: 'wait_for',
          },
          { ...SYSTEM_INDEX_WRITE, ignore: [404] }
        );
      }
    },
  },
];
