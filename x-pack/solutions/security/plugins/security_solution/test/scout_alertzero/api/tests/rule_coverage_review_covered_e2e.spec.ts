/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import {
  apiTest,
  COVERAGE_TEST_TIMEOUT_MS,
  coveredVerdict,
  getPlaywrightTagsFor,
  readGapStatus,
  readReviewOutcome,
  readReviewProposals,
  runScriptedCoverageCase,
  startReviewHarness,
  type CoverageCaseResult,
  type ReviewCaseFixtures,
} from '../fixtures';

const CONFIRM_TITLE = 'Confirm rule coverage';
const FOLLOW_UP_TITLE = 'Coverage check needs follow-up';

// Each test has its own space: the worker reviews every pending gap of its space.
apiTest.describe(
  'Rule Coverage review - end to end - installed rule',
  // Local only: the scripted model listens on the loopback of the test runner, which a Kibana on
  // Elastic Cloud cannot reach.
  { tag: [...getPlaywrightTagsFor('stateful', 'classic', 'local')] },
  () => {
    let adminHeaders: Record<string, string>;
    let llmProxy: LlmProxy | undefined;
    let stopHarness: (() => void) | undefined;

    apiTest.beforeAll(async ({ samlAuth, log }) => {
      const harness = await startReviewHarness({ samlAuth, log });
      adminHeaders = harness.adminHeaders;
      llmProxy = harness.proxy;
      stopHarness = harness.stop;
    });

    apiTest.afterAll(() => {
      stopHarness?.();
    });

    /** Runs an assisted review whose coverage check names the covering rule, and decides its one proposal. */
    const runCoveredCase = async (
      fixtures: ReviewCaseFixtures,
      {
        name,
        verdict,
        installedRule,
        action,
      }: {
        name: string;
        verdict: 'covered_enabled' | 'covered_disabled';
        /** The covering rule, when the space has it. */
        installedRule?: { enabled: boolean };
        action: 'approve' | 'dismiss';
      },
      check: (result: CoverageCaseResult) => Promise<void>
    ): Promise<void> => {
      if (!llmProxy) {
        throw new Error('The LLM proxy did not start');
      }
      await runScriptedCoverageCase(
        fixtures,
        {
          name,
          adminHeaders,
          proxy: llmProxy,
          scenario: { autonomy: 'assisted', decisions: [{ gate: 'coverage_proposal', action }] },
          installedRule,
          answerVerdict: (rule) => coveredVerdict({ verdict, ...rule }),
        },
        check
      );
    };

    apiTest(
      'confirming the enabled rule that covers the gap handles the gap',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runCoveredCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'enabled-confirm-approve',
            verdict: 'covered_enabled',
            installedRule: { enabled: true },
            action: 'approve',
          },
          async ({ review, rules, indicatorId, space }) => {
            const proposals = await readReviewProposals(space, review);
            expect(proposals.map(({ title }) => title)).toStrictEqual([CONFIRM_TITLE]);
            expect(readReviewOutcome(review).coverageConfirmed).toBe(true);
            expect(rules).toStrictEqual([expect.objectContaining({ enabled: true })]);
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'dismissing the coverage confirmation still handles the gap',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runCoveredCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'enabled-confirm-dismiss',
            verdict: 'covered_enabled',
            installedRule: { enabled: true },
            action: 'dismiss',
          },
          async ({ review, rules, indicatorId, space }) => {
            const proposals = await readReviewProposals(space, review);
            expect(proposals.map(({ title }) => title)).toStrictEqual([CONFIRM_TITLE]);
            expect(readReviewOutcome(review).coverageConfirmed).toBe(false);
            expect(rules).toStrictEqual([expect.objectContaining({ enabled: true })]);
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'a covering rule that is off is reported for follow-up instead of confirmed',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runCoveredCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'enabled-but-off-report',
            verdict: 'covered_enabled',
            installedRule: { enabled: false },
            action: 'approve',
          },
          async ({ review, rules, indicatorId, space }) => {
            const proposals = await readReviewProposals(space, review);
            expect(proposals.map(({ title }) => title)).toStrictEqual([FOLLOW_UP_TITLE]);
            expect(readReviewOutcome(review).coverageConfirmed).toBe(false);
            expect(rules).toStrictEqual([expect.objectContaining({ enabled: false })]);
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'approving enables the disabled rule that covers the gap',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runCoveredCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'disabled-enable-approve',
            verdict: 'covered_disabled',
            installedRule: { enabled: false },
            action: 'approve',
          },
          async ({ review, rules, indicatorId, space }) => {
            const proposals = await readReviewProposals(space, review);
            expect(proposals.map(({ status }) => status)).toStrictEqual(['succeeded']);
            expect(readReviewOutcome(review).ruleEnabled).toBe(true);
            expect(rules).toStrictEqual([expect.objectContaining({ enabled: true })]);
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'dismissing leaves the covering rule off',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runCoveredCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'disabled-enable-dismiss',
            verdict: 'covered_disabled',
            installedRule: { enabled: false },
            action: 'dismiss',
          },
          async ({ review, rules, indicatorId }) => {
            expect(readReviewOutcome(review).ruleEnabled).toBe(false);
            expect(rules).toStrictEqual([expect.objectContaining({ enabled: false })]);
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'a covering rule that is not installed is reported for follow-up',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        // No installed rule: the verdict names a rule the space does not have, so the lookup answers 404.
        await runCoveredCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          { name: 'disabled-not-found-report', verdict: 'covered_disabled', action: 'approve' },
          async ({ review, rules, indicatorId, space }) => {
            const proposals = await readReviewProposals(space, review);
            expect(proposals.map(({ title }) => title)).toStrictEqual([FOLLOW_UP_TITLE]);
            expect(rules).toStrictEqual([]);
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );
  }
);
