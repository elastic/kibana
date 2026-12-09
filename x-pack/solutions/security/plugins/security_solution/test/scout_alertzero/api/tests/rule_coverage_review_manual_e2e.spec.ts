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
  getPlaywrightTagsFor,
  readGapStatus,
  runScriptedCoverageCase,
  startReviewHarness,
} from '../fixtures';

/**
 * Runs the managed rule coverage review end to end in manual mode, where the review parks at an
 * entry gate before the coverage check, and then at the creation proposal for the drafted rule. The tests check the rules of the space and the
 * gap, not what the workflow reports.
 *
 * Each test has its own space: the worker reviews every pending gap of its space, so a space with
 * one gap gets exactly one review.
 */
apiTest.describe(
  'Rule Coverage review - end to end - manual',
  // Local only: the scripted model listens on the loopback of the test runner, which a Kibana on
  // Elastic Cloud cannot reach.
  { tag: [...getPlaywrightTagsFor('stateful', 'classic', 'local')] },
  () => {
    let adminHeaders: Record<string, string>;
    let llmProxy: LlmProxy | undefined;
    let stopHarness: (() => void) | undefined;

    /** The proxy `beforeAll` started. A failed `beforeAll` fails the tests before this runs. */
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
      'dismissing the entry gate ends the review before the coverage check and creates no rule',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'manual-entry-dismiss',
            adminHeaders,
            proxy: startedProxy(),
            scenario: {
              autonomy: 'manual',
              decisions: [{ gate: 'entry_proposal', action: 'dismiss' }],
            },
          },
          async ({ rules, indicatorId }) => {
            expect(rules).toHaveLength(0);
            // The decision settles the gap, so the next sweep does not ask about it again.
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'approving the entry gate and then the drafted rule creates the rule',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'manual-create-approve',
            adminHeaders,
            proxy: startedProxy(),
            scenario: {
              autonomy: 'manual',
              decisions: [
                { gate: 'entry_proposal', action: 'approve' },
                { gate: 'creation_proposal', action: 'approve' },
              ],
            },
          },
          async ({ rules: [rule], drafted, indicatorId }) => {
            // The create action enables the rule, so it closes the gap from its next run.
            expect(rule).toMatchObject({
              name: drafted.name,
              type: 'esql',
              query: drafted.query,
              enabled: true,
            });
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );

    apiTest(
      'approving the entry gate and dismissing the drafted rule creates no rule',
      async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name: 'manual-create-dismiss',
            adminHeaders,
            proxy: startedProxy(),
            scenario: {
              autonomy: 'manual',
              decisions: [
                { gate: 'entry_proposal', action: 'approve' },
                { gate: 'creation_proposal', action: 'dismiss' },
              ],
            },
          },
          async ({ rules, indicatorId }) => {
            expect(rules).toHaveLength(0);
            // The decision settles the gap, so the next sweep does not ask about it again.
            expect(await readGapStatus(esClient, indicatorId)).toBe('processed');
          }
        );
      }
    );
  }
);
