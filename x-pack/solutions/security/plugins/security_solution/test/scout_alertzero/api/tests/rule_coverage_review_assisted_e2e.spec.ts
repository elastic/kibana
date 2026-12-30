/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import { ExecutionStatus } from '@kbn/workflows';
import {
  apiTest,
  COVERAGE_TEST_TIMEOUT_MS,
  getPlaywrightTagsFor,
  readGapStatus,
  readReviewOutcome,
  readReviewProposals,
  rejectedDraftAnswer,
  runScriptedCoverageCase,
  startReviewHarness,
  uncopyableDraftAnswer,
} from '../fixtures';

// Each test has its own space: the worker reviews every pending gap of its space.
apiTest.describe(
  'Rule Coverage review - end to end - assisted',
  // Local only: the scripted model listens on the loopback of the test runner, which a Kibana on
  // Elastic Cloud cannot reach.
  { tag: [...getPlaywrightTagsFor('stateful', 'classic', 'local')] },
  () => {
    let adminHeaders: Record<string, string>;
    let llmProxy: LlmProxy | undefined;
    let stopHarness: (() => void) | undefined;

    const startedProxy = (): LlmProxy => {
      if (!llmProxy) {
        throw new Error('The LLM proxy did not start');
      }
      return llmProxy;
    };

    apiTest.beforeAll(async ({ samlAuth, log }) => {
      const harness = await startReviewHarness({ samlAuth, log });
      adminHeaders = harness.adminHeaders;
      llmProxy = harness.proxy;
      stopHarness = harness.stop;
    });

    apiTest.afterAll(() => {
      stopHarness?.();
    });

    apiTest(
      'approving the drafted rule creates the rule',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'assisted-create-approve',
            adminHeaders,
            proxy: startedProxy(),
            scenario: {
              autonomy: 'assisted',
              decisions: [{ gate: 'coverage_proposal', action: 'approve' }],
            },
          },
          async ({ rules, drafted, indicatorId }) => {
            // The create action enables the rule, so it closes the gap from its next run.
            expect(rules).toStrictEqual([
              expect.objectContaining({
                name: drafted.name,
                type: 'esql',
                query: drafted.query,
                enabled: true,
              }),
            ]);
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'dismissing the drafted rule creates no rule',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'assisted-create-dismiss',
            adminHeaders,
            proxy: startedProxy(),
            scenario: {
              autonomy: 'assisted',
              decisions: [{ gate: 'coverage_proposal', action: 'dismiss' }],
            },
          },
          async ({ rules, indicatorId }) => {
            expect(rules).toStrictEqual([]);
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'a gap with no data to detect it creates no rule and is not retried',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        const reason = 'No index holds the events this gap needs.';
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'assisted-create-no-data',
            adminHeaders,
            proxy: startedProxy(),
            scenario: { autonomy: 'assisted', decisions: [] },
            answerDraft: (rule) => rejectedDraftAnswer({ rule, rejectionCode: 'NO_DATA', reason }),
          },
          async ({ review, rules, indicatorId }) => {
            expect(rules).toStrictEqual([]);
            expect(readReviewOutcome(review)).toMatchObject({
              creationSkipReason: reason,
              creationError: '',
            });
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'an incomplete draft creates no rule and leaves the gap for the next sweep',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        const reason = 'The gap description contradicts its evidence.';
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'assisted-create-incomplete',
            adminHeaders,
            proxy: startedProxy(),
            scenario: { autonomy: 'assisted', decisions: [] },
            answerDraft: (rule) =>
              rejectedDraftAnswer({ rule, rejectionCode: 'INCOHERENT', reason }),
          },
          async ({ review, rules, indicatorId }) => {
            expect(rules).toStrictEqual([]);
            expect(readReviewOutcome(review)).toMatchObject({
              creationSkipReason: reason,
              creationError: '',
            });
            expect(await readGapStatus(esClient, indicatorId)).toBe('pending');
          }
        );
      }
    );

    apiTest(
      'a draft that cannot be copied onto the investigation is not proposed',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'assisted-create-copy-fails',
            adminHeaders,
            proxy: startedProxy(),
            scenario: { autonomy: 'assisted', decisions: [] },
            answerDraft: uncopyableDraftAnswer,
          },
          async ({ review, rules, indicatorId }) => {
            expect(rules).toStrictEqual([]);
            expect(readReviewOutcome(review).creationSkipReason).toContain(
              'The draft could not be attached to the investigation'
            );
            expect(await readGapStatus(esClient, indicatorId)).toBe('pending');
          }
        );
      }
    );

    apiTest(
      'a failed rule proposal fails the review and leaves the gap for the next sweep',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'assisted-create-gate-fails',
            adminHeaders,
            proxy: startedProxy(),
            scenario: {
              autonomy: 'assisted',
              decisions: [{ gate: 'coverage_proposal', action: 'cancel' }],
            },
            reviewStatus: ExecutionStatus.FAILED,
          },
          async ({ review, rules, indicatorId, space }) => {
            expect(rules).toStrictEqual([]);
            expect(review.error?.message).toContain('rule creation failed');
            // The proposal is not left in the inbox for the analyst to decide.
            const proposals = await readReviewProposals(space, review);
            expect(proposals.map(({ status }) => status)).toStrictEqual(['aborted']);
            expect(await readGapStatus(esClient, indicatorId)).toBe('pending');
          }
        );
      }
    );
  }
);
