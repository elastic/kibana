/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import type { Proposal } from '@kbn/proposals-common';
import { ExecutionStatus } from '@kbn/workflows';
import {
  apiTest,
  COVERAGE_TEST_TIMEOUT_MS,
  coveredVerdict,
  deleteCoveringRule,
  editCoveringRule,
  getPlaywrightTagsFor,
  installPrebuiltRule,
  PREBUILT_RULE_VERSION,
  readGapStatus,
  readReviewOutcome,
  readReviewProposals,
  runScriptedCoverageCase,
  seedPrebuiltRuleAsset,
  startReviewHarness,
  type ScriptedCoverageCaseInput,
} from '../fixtures';

const CONFIRM_TITLE = 'Confirm rule coverage';
const FOLLOW_UP_TITLE = 'Coverage check needs follow-up';
const ENABLE_ACTION = 'system-alertzero-action-enable-rule';
const INSTALL_ACTION = 'system-alertzero-action-install-prebuilt-rule';
const INSTALLED_MEANWHILE = 'was installed after this proposal was created';
const NOTHING_REPORTED = {
  coverageConfirmed: undefined,
  ruleEnabled: undefined,
  ruleInstalled: undefined,
};

interface CoveredCase {
  title: string;
  name: string;
  verdict: string;
  installedRule?: { enabled: boolean };
  prebuiltRule?: boolean;
  prebuiltVersion?: number;
  /** The decision on the coverage proposal. Absent when the review makes none. */
  action?: 'approve' | 'dismiss';
  beforeDecision?: ScriptedCoverageCaseInput['beforeCoverageDecision'];
  expected: {
    /** Matched against the proposal, so a value can be a matcher. */
    proposal?: Partial<Record<keyof Proposal, unknown>>;
    /** Set when the review fails: part of its error message. */
    error?: string;
    /** What the review reported. Absent when the review fails: it then reports nothing. */
    outcome?: Partial<ReturnType<typeof readReviewOutcome>>;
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
  {
    title: 'approving installs and enables the prebuilt rule that covers the gap',
    name: 'prebuilt-install-approve',
    verdict: 'prebuilt_available',
    prebuiltRule: true,
    prebuiltVersion: PREBUILT_RULE_VERSION,
    action: 'approve',
    expected: {
      proposal: { actionWorkflowId: INSTALL_ACTION, status: 'succeeded' },
      outcome: { ruleInstalled: true },
      ruleEnabled: true,
      gap: 'processed',
    },
  },
  {
    title: 'dismissing leaves the prebuilt rule uninstalled',
    name: 'prebuilt-install-dismiss',
    verdict: 'prebuilt_available',
    prebuiltRule: true,
    prebuiltVersion: PREBUILT_RULE_VERSION,
    action: 'dismiss',
    expected: {
      proposal: { actionWorkflowId: INSTALL_ACTION, decision: 'dismissed' },
      outcome: { ruleInstalled: false },
      gap: 'processed',
    },
  },
  {
    title: 'a prebuilt rule without a version is reported for follow-up',
    name: 'prebuilt-no-version-report',
    verdict: 'prebuilt_available',
    prebuiltRule: true,
    action: 'approve',
    expected: {
      proposal: { title: FOLLOW_UP_TITLE },
      outcome: { ruleInstalled: false },
      gap: 'processed',
    },
  },
  {
    title: 'a prebuilt rule installed and enabled while the proposal waits still handles the gap',
    name: 'prebuilt-stale-installed-on',
    verdict: 'prebuilt_available',
    prebuiltRule: true,
    prebuiltVersion: PREBUILT_RULE_VERSION,
    action: 'approve',
    beforeDecision: (space, rule) => installPrebuiltRule(space, rule, { enabled: true }),
    expected: {
      proposal: {
        actionWorkflowId: INSTALL_ACTION,
        status: 'failed',
        executionError: expect.stringContaining(INSTALLED_MEANWHILE),
      },
      outcome: { ruleInstalled: false },
      ruleEnabled: true,
      gap: 'processed',
    },
  },
  {
    title:
      'a prebuilt rule installed but off while the proposal waits leaves the gap for the next sweep',
    name: 'prebuilt-stale-installed-off',
    verdict: 'prebuilt_available',
    prebuiltRule: true,
    prebuiltVersion: PREBUILT_RULE_VERSION,
    action: 'approve',
    beforeDecision: (space, rule) => installPrebuiltRule(space, rule, { enabled: false }),
    expected: {
      proposal: {
        actionWorkflowId: INSTALL_ACTION,
        status: 'failed',
        executionError: expect.stringContaining(INSTALLED_MEANWHILE),
      },
      outcome: { ruleInstalled: false },
      ruleEnabled: false,
      gap: 'pending',
    },
  },
  {
    title: 'a prebuilt rule updated while the proposal waits is not installed',
    name: 'prebuilt-stale-new-version',
    verdict: 'prebuilt_available',
    prebuiltRule: true,
    prebuiltVersion: PREBUILT_RULE_VERSION,
    action: 'approve',
    beforeDecision: ({ esClient }, rule) =>
      seedPrebuiltRuleAsset(esClient, rule, PREBUILT_RULE_VERSION + 1),
    expected: {
      proposal: {
        actionWorkflowId: INSTALL_ACTION,
        status: 'failed',
        executionError: expect.stringContaining('is now at version'),
      },
      outcome: { ruleInstalled: false },
      gap: 'pending',
    },
  },
  {
    // The answer schema allows only the known verdicts, so an unknown one leaves the review none.
    title: 'an unknown verdict fails the review and leaves the gap for the next sweep',
    name: 'unknown-verdict',
    verdict: 'partially_covered',
    expected: {
      error: 'coverage_check produced no verdict',
      gap: 'pending',
    },
  },
];

// Each test has its own space: the worker reviews every pending gap of its space.
apiTest.describe(
  'Rule Coverage review - end to end - verdicts',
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

    for (const {
      title,
      name,
      verdict,
      installedRule,
      prebuiltRule,
      prebuiltVersion,
      action,
      beforeDecision,
      expected,
    } of CASES) {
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
            scenario: {
              autonomy: 'assisted',
              decisions: action ? [{ gate: 'coverage_proposal', action }] : [],
            },
            installedRule,
            prebuiltRule,
            answerVerdict: (rule) => coveredVerdict({ verdict, ...rule, prebuiltVersion }),
            beforeCoverageDecision: beforeDecision,
            reviewStatus: expected.error ? ExecutionStatus.FAILED : undefined,
          },
          async ({ review, rules, indicatorId, space }) => {
            const proposals = await readReviewProposals(space, review);
            expect(proposals).toStrictEqual(
              expected.proposal ? [expect.objectContaining(expected.proposal)] : []
            );
            expect(review.error?.message).toStrictEqual(
              expected.error ? expect.stringContaining(expected.error) : undefined
            );
            expect(readReviewOutcome(review)).toMatchObject(expected.outcome ?? NOTHING_REPORTED);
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
