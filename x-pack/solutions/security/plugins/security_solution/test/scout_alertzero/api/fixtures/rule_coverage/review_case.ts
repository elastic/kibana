/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import {
  ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
  ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
} from '@kbn/alertzero-common';
import {
  isDecidedAs,
  pinModelToProxy,
  RUN,
  runWorkerReviewCase,
  scriptedReview,
  STEP_TIMEOUT_MS,
  type ReviewCaseFixtures,
  type ReviewScenario,
  type SpaceArgs,
} from '../review_harness';
import {
  COVERAGE_AGENTS,
  draftAnswer,
  draftedRule,
  NO_COVERAGE_VERDICT,
  type CoverageAgent,
  type DraftedRule,
} from './answers';
import { coverageCleanUpSteps } from './cleanup';
import {
  COVERAGE_ENTRY_PROPOSAL_TITLE,
  COVERAGE_REVIEW_WORKFLOW_ID,
  RULE_CREATION_WORKFLOW_ID,
} from './common';
import { listSpaceRules, type ListedRule } from './results';
import { ELSER_DOWNLOAD_TIMEOUT_MS, seedCoverageGap } from './seed';

/**
 * Covers every wait at its full budget, so a slow run fails in a wait and still cleans up: the
 * ELSER download, five review steps and the cleanup.
 */
export const COVERAGE_TEST_TIMEOUT_MS = ELSER_DOWNLOAD_TIMEOUT_MS + 5 * STEP_TIMEOUT_MS + 180_000;

export interface CoverageCaseResult {
  review: WorkflowExecutionDto;
  /** The rule the scripted draft agent returned. */
  drafted: DraftedRule;
  /** The rules of the space after the review ended. The space starts with none. */
  rules: ListedRule[];
  /** The id of the seeded gap indicator. */
  indicatorId: string;
  space: SpaceArgs;
}

export interface ScriptedCoverageCaseInput {
  /** Makes the case's space, gap and events unique, so cases do not share them. */
  name: string;
  adminHeaders: Record<string, string>;
  /**
   * In manual mode the review stops at the entry gate, which the analyst sees before the coverage
   * check, and then at the creation proposal. In assisted mode it stops only at the creation
   * proposal.
   */
  scenario: ReviewScenario;
  proxy: LlmProxy;
  /** Checks the ended review, before its status is asserted. */
  verifyReview?: (review: WorkflowExecutionDto) => void;
}

/**
 * Runs the Rule Coverage worker on one seeded coverage gap, with a scripted model that always finds
 * no coverage and drafts the same rule, so each review reaches rule creation. Besides `check`, it
 * checks that the coverage check and the draft ran exactly when the path reaches them, and that the
 * drafted rule exists when its proposal was approved and no rule exists otherwise.
 */
export const runScriptedCoverageCase = async (
  fixtures: ReviewCaseFixtures,
  { name, adminHeaders, scenario, proxy, verifyReview }: ScriptedCoverageCaseInput,
  check: (result: CoverageCaseResult) => Promise<void>
): Promise<void> => {
  const spaceId = `scout-coverage-e2e-${RUN}-${name}`;
  // Named before seeding, so cleanup finds the gap and its events even when seeding fails.
  const gapName = `${spaceId}-gap`;
  const scripted = scriptedReview({ proxy, log: fixtures.log });
  /** The agents the review asked for an answer. */
  const askedAgents = new Set<CoverageAgent>();

  await runWorkerReviewCase(
    fixtures,
    {
      spaceId,
      adminHeaders,
      workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
      reviewWorkflowId: COVERAGE_REVIEW_WORKFLOW_ID,
      entryProposalTitle: COVERAGE_ENTRY_PROPOSAL_TITLE,
      childWorkflowIds: [RULE_CREATION_WORKFLOW_ID],
      scenario,
      seed: async () => {
        const { indicatorId, eventsIndex } = await seedCoverageGap({
          esClient: fixtures.esClient,
          spaceId,
          name: gapName,
        });
        return { indicatorId, drafted: draftedRule({ name: gapName, eventsIndex }) };
      },
      setUpModel: async (space, { drafted }) => {
        // The coverage check runs on the efficient feature and the draft on the frontier one.
        await pinModelToProxy({
          ...space,
          proxyPort: proxy.getPort(),
          featureIds: [
            ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
            ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
          ],
        });
        return scripted.start((schemaProperties) => {
          if (schemaProperties.includes(COVERAGE_AGENTS.verdict)) {
            askedAgents.add('verdict');
            return NO_COVERAGE_VERDICT;
          }
          if (schemaProperties.includes(COVERAGE_AGENTS.draft)) {
            askedAgents.add('draft');
            return draftAnswer(drafted);
          }
          return undefined;
        });
      },
      cleanUpSteps: (space) =>
        coverageCleanUpSteps({ ...space, esClient: fixtures.esClient, gapName }),
      onPoll: scripted.onPoll,
      // The entry gate comes before the coverage check, so no agent must have been asked yet.
      beforeDecision: (gate) => {
        if (gate === 'entry_proposal') {
          expect(
            [...askedAgents],
            'The review checked the coverage before its entry gate was decided'
          ).toStrictEqual([]);
        }
      },
      verifyReview: (review) => {
        scripted.verifyModelCalls();
        verifyReview?.(review);
      },
    },
    async ({ review, seeded: { indicatorId, drafted }, space }) => {
      const { decisions } = scenario;
      // A dismissed entry gate ends the review before the coverage check.
      const checked = !isDecidedAs(decisions, 'entry_proposal', 'dismiss');
      expect([...askedAgents].sort()).toStrictEqual(checked ? ['draft', 'verdict'] : []);
      // An approved draft is created as one rule. A dismissed draft creates none.
      const rules = await listSpaceRules(space);
      const approved = isDecidedAs(decisions, 'creation_proposal', 'approve');
      expect(rules.map(({ name: ruleName }) => ruleName)).toStrictEqual(
        approved ? [drafted.name] : []
      );
      await check({ review, drafted, rules, indicatorId, space });
    }
  );
};
