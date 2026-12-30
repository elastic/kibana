/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import type { Proposal } from '@kbn/proposals-common';
import {
  apiTest,
  COVERAGE_TEST_TIMEOUT_MS,
  coveredVerdict,
  deleteCoveringRule,
  editCoveringRule,
  getPlaywrightTagsFor,
  readGapStatus,
  readReviewOutcome,
  readReviewProposals,
  runScriptedCoverageCase,
  startReviewHarness,
  type CoveringRule,
  type SpaceArgs,
} from '../fixtures';

const CONFIRM_TITLE = 'Confirm rule coverage';
const FOLLOW_UP_TITLE = 'Coverage check needs follow-up';
const ENABLE_ACTION = 'system-alertzero-action-enable-rule';

interface CoveredCase {
  title: string;
  name: string;
  verdict: string;
  installedRule?: { enabled: boolean };
  action: 'approve' | 'dismiss';
  beforeDecision?: (space: SpaceArgs, rule: CoveringRule) => Promise<void>;
  expected: {
    proposal: Partial<Proposal>;
    outcome: Partial<ReturnType<typeof readReviewOutcome>>;
    /** Whether the covering rule ends enabled. Absent when the space ends without it. */
    ruleEnabled?: boolean;
    gap: 'processed' | 'pending';
  };
}

const CASES: readonly CoveredCase[] = [
  {
    title: 'confirming the enabled rule that covers the gap handles the gap',
    name: 'enabled-confirm-approve',
    verdict: 'covered_enabled',
    installedRule: { enabled: true },
    action: 'approve',
    expected: {
      proposal: { title: CONFIRM_TITLE },
      outcome: { coverageConfirmed: true },
      ruleEnabled: true,
      gap: 'processed',
    },
  },
  {
    title: 'dismissing the coverage confirmation still handles the gap',
    name: 'enabled-confirm-dismiss',
    verdict: 'covered_enabled',
    installedRule: { enabled: true },
    action: 'dismiss',
    expected: {
      proposal: { title: CONFIRM_TITLE },
      outcome: { coverageConfirmed: false },
      ruleEnabled: true,
      gap: 'processed',
    },
  },
  {
    title: 'a covering rule that is off is reported for follow-up instead of confirmed',
    name: 'enabled-but-off-report',
    verdict: 'covered_enabled',
    installedRule: { enabled: false },
    action: 'approve',
    expected: {
      proposal: { title: FOLLOW_UP_TITLE },
      outcome: { coverageConfirmed: false },
      ruleEnabled: false,
      gap: 'processed',
    },
  },
  {
    title: 'approving enables the disabled rule that covers the gap',
    name: 'disabled-enable-approve',
    verdict: 'covered_disabled',
    installedRule: { enabled: false },
    action: 'approve',
    expected: {
      proposal: { actionWorkflowId: ENABLE_ACTION, status: 'succeeded' },
      outcome: { ruleEnabled: true },
      ruleEnabled: true,
      gap: 'processed',
    },
  },
  {
    title: 'dismissing leaves the covering rule off',
    name: 'disabled-enable-dismiss',
    verdict: 'covered_disabled',
    installedRule: { enabled: false },
    action: 'dismiss',
    expected: {
      proposal: { actionWorkflowId: ENABLE_ACTION, decision: 'dismissed' },
      outcome: { ruleEnabled: false },
      ruleEnabled: false,
      gap: 'processed',
    },
  },
  {
    // The verdict names a rule the space does not have, so the lookup answers 404.
    title: 'a covering rule that is not installed is reported for follow-up',
    name: 'disabled-not-found-report',
    verdict: 'covered_disabled',
    action: 'approve',
    expected: {
      proposal: { title: FOLLOW_UP_TITLE },
      outcome: { ruleEnabled: false, coverageConfirmed: false },
      gap: 'processed',
    },
  },
  {
    title: 'a covering rule edited while the proposal waits is not enabled',
    name: 'disabled-enable-stale-edited',
    verdict: 'covered_disabled',
    installedRule: { enabled: false },
    action: 'approve',
    beforeDecision: editCoveringRule,
    expected: {
      proposal: { actionWorkflowId: ENABLE_ACTION, status: 'failed' },
      outcome: { ruleEnabled: false },
      ruleEnabled: false,
      gap: 'processed',
    },
  },
  {
    title: 'a covering rule deleted while the proposal waits leaves the gap for the next sweep',
    name: 'disabled-enable-stale-deleted',
    verdict: 'covered_disabled',
    installedRule: { enabled: false },
    action: 'approve',
    beforeDecision: deleteCoveringRule,
    expected: {
      proposal: { actionWorkflowId: ENABLE_ACTION, status: 'failed' },
      outcome: { ruleEnabled: false },
      gap: 'pending',
    },
  },
];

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

    for (const { title, name, verdict, installedRule, action, beforeDecision, expected } of CASES) {
      apiTest(title, async ({ apiClient, apiServices, esClient, samlAuth, log }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        if (!llmProxy) {
          throw new Error('The LLM proxy did not start');
        }
        await runScriptedCoverageCase(
          { apiClient, apiServices, esClient, samlAuth, log },
          {
            name,
            adminHeaders,
            proxy: llmProxy,
            scenario: { autonomy: 'assisted', decisions: [{ gate: 'coverage_proposal', action }] },
            installedRule,
            answerVerdict: (rule) => coveredVerdict({ verdict, ...rule }),
            beforeCoverageDecision: beforeDecision,
          },
          async ({ review, rules, indicatorId, space }) => {
            const proposals = await readReviewProposals(space, review);
            expect(proposals).toStrictEqual([expect.objectContaining(expected.proposal)]);
            expect(readReviewOutcome(review)).toMatchObject(expected.outcome);
            expect(rules).toStrictEqual(
              expected.ruleEnabled === undefined
                ? []
                : [expect.objectContaining({ enabled: expected.ruleEnabled })]
            );
            expect(await readGapStatus(esClient, indicatorId)).toBe(expected.gap);
          }
        );
      });
    }
  }
);
