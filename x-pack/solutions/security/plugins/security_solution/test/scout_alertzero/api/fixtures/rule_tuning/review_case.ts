/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID } from '@kbn/alertzero-common';
import {
  isDecidedAs,
  pinModelToProxy,
  RUN,
  runWorkerReviewCase,
  scriptedReview,
  STEP_TIMEOUT_MS,
  type BeforeDecision,
  type PollHook,
  type ReviewCaseFixtures,
  type ReviewScenario,
  type SpaceArgs,
} from '../review_harness';
import { tuningCleanUpSteps } from './cleanup';
import {
  RULE_TUNING_REVIEW_WORKFLOW_ID,
  RULE_TUNING_SWEEP_WORKFLOW_ID,
  TUNING_ENTRY_PROPOSAL_TITLE,
} from './common';
import type { TuningProposal } from './proposals';
import { readRule, type RuleState } from './results';
import { seedRuleWithFalsePositives, type SeededRule } from './seed';

/**
 * Covers every wait at its full budget, so a slow run fails in a wait and still cleans up: the
 * alerts alias (2 minutes), five review steps, the alert tags (1 minute) and the cleanup.
 */
export const TEST_TIMEOUT_MS = 120_000 + 5 * STEP_TIMEOUT_MS + 60_000 + 180_000;

export interface ReviewCaseResult {
  review: WorkflowExecutionDto;
  rule: SeededRule;
  /** The rule as the detection engine has it after the review ended. */
  ruleAfter: RuleState;
  space: SpaceArgs;
}

export interface ReviewCaseInput {
  /** Makes the case's space, rule and events unique, so cases do not share them. */
  name: string;
  adminHeaders: Record<string, string>;
  /** The query of the seeded rule. */
  query: string;
  scenario: ReviewScenario;
  /** Budget of each decision, which waits for the proposal to exist. Defaults to a step. */
  decisionTimeoutMs?: number;
  /** Points the space at a model, and returns what stops it. */
  setUpModel: (space: SpaceArgs) => Promise<(() => void) | undefined>;
  /** Runs before each poll of every wait. */
  onPoll?: PollHook;
  /** Runs before the decision and can return a revised proposal's id. */
  beforeDecision?: BeforeDecision;
  /** Checks the ended review, before its status is asserted. */
  verifyReview?: (review: WorkflowExecutionDto) => void;
}

export interface ScriptedReviewCaseInput extends Pick<
  ReviewCaseInput,
  'name' | 'adminHeaders' | 'query' | 'scenario' | 'verifyReview' | 'beforeDecision'
> {
  proxy: LlmProxy;
  /** What the scripted model answers when the agent asks for a proposal. */
  proposal: TuningProposal;
}

/**
 * Runs the Rule Tuning worker on one seeded rule and hands the ended review to `check`. It knows
 * nothing of the model: `setUpModel` points the space at one.
 */
export const runReviewCase = async (
  fixtures: ReviewCaseFixtures,
  { name, setUpModel, ...rest }: ReviewCaseInput,
  check: (result: ReviewCaseResult) => Promise<void>
): Promise<void> => {
  const spaceId = `scout-tuning-e2e-${RUN}-${name}`;
  // Named before seeding, so cleanup finds the rule and its events even when seeding fails.
  const ruleName = `${spaceId}-rule`;
  const { esClient } = fixtures;

  await runWorkerReviewCase(
    fixtures,
    {
      ...rest,
      spaceId,
      workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
      reviewWorkflowId: RULE_TUNING_REVIEW_WORKFLOW_ID,
      sweepWorkflowId: RULE_TUNING_SWEEP_WORKFLOW_ID,
      entryProposalTitle: TUNING_ENTRY_PROPOSAL_TITLE,
      seed: (space) =>
        seedRuleWithFalsePositives({ ...space, esClient, name: ruleName, query: rest.query }),
      setUpModel: (space) => setUpModel(space),
      cleanUpSteps: (space) => tuningCleanUpSteps({ ...space, esClient, ruleName }),
    },
    async ({ review, seeded: rule, space }) => {
      const ruleAfter = await readRule({ ...space, id: rule.id });
      await check({ review, rule, ruleAfter, space });
    }
  );
};

/**
 * `runReviewCase` on a scripted model that always returns `proposal`, so each test reaches the
 * path it targets. Besides `check`, it checks that the diagnosis ran exactly when the path reaches
 * it, and that the rule gained one version when the proposal was approved and none otherwise.
 */
export const runScriptedReviewCase = async (
  fixtures: ReviewCaseFixtures,
  { proxy, proposal, scenario, verifyReview, beforeDecision, ...rest }: ScriptedReviewCaseInput,
  check: (result: ReviewCaseResult) => Promise<void>
): Promise<void> => {
  const scripted = scriptedReview({ proxy, log: fixtures.log });

  await runReviewCase(
    fixtures,
    {
      ...rest,
      scenario,
      setUpModel: async (space) => {
        await pinModelToProxy({ ...space, proxyPort: proxy.getPort() });
        // The tuning schema has no root type, so Agent Builder expects the answer under `response`.
        return scripted.start(() => ({ response: proposal }));
      },
      onPoll: scripted.onPoll,
      // The entry gate comes before the diagnosis, so the agent must not have been asked yet.
      beforeDecision: (gate, pending, space) => {
        if (gate === 'entry_proposal') {
          expect(
            scripted.model().answeredToolCalls,
            'The review diagnosed the rule before its entry gate was decided'
          ).not.toContain('structured_answer');
        }
        return beforeDecision?.(gate, pending, space);
      },
      verifyReview: (review) => {
        scripted.verifyModelCalls();
        verifyReview?.(review);
      },
    },
    async (result) => {
      const { decisions } = scenario;
      // A dismissed entry gate ends the review before the agent is asked for a proposal.
      const diagnosed = !isDecidedAs(decisions, 'entry_proposal', 'dismiss');
      expect(scripted.model().answeredToolCalls.includes('structured_answer')).toBe(diagnosed);
      // An approved change is saved as one new rule version. A dismissed proposal never saves.
      const approved = isDecidedAs(decisions, 'tuning_proposal', 'approve');
      expect(result.ruleAfter.revision).toBe(result.rule.revision + (approved ? 1 : 0));
      await check(result);
    }
  );
};
