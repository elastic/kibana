/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';
import { createDetectionsApi } from '@kbn/security-solution-test-api-clients/scout';
import { expectStatus, type CleanupStep, type SpaceArgs } from '../review_harness';
import { reviewEventsIndex, reviewRuleId } from './seed';

/**
 * The steps that remove the seeded rule and its events. They work from the name the case chose
 * before seeding, so a failed seed still gets cleaned up.
 */
export const tuningCleanUpSteps = ({
  apiClient,
  headers,
  spaceId,
  esClient,
  ruleName,
}: SpaceArgs & {
  esClient: EsClient;
  /** The name the rule is seeded under. */
  ruleName: string;
}): CleanupStep[] => [
  {
    // Deleting the space removes the rule's saved object, but not its scheduled task or API key.
    name: 'delete the seeded rule',
    run: async () => {
      const response = await createDetectionsApi(apiClient).deleteRule(
        { query: { rule_id: reviewRuleId(ruleName) } },
        { headers, kibanaSpace: spaceId }
      );
      expectStatus('Delete the seeded rule', response, [200, 404]);
    },
  },
  {
    name: 'delete the source events',
    run: async () => {
      await esClient.indices.deleteDataStream(
        { name: reviewEventsIndex(ruleName) },
        { ignore: [404] }
      );
    },
  },
];
