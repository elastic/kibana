/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import type { EsClient } from '@kbn/scout-security';
import type { ExecutionStatus, WorkflowExecutionDto } from '@kbn/workflows';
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
  draftedRule,
  draftScript,
  draftStepScript,
  NO_COVERAGE_VERDICT,
  VERDICT_ANSWER_FIELD,
  type DraftedRule,
  type DraftScript,
  type VerdictAnswer,
} from './answers';
import { coverageCleanUpSteps } from './cleanup';
import {
  COVERAGE_ENTRY_PROPOSAL_TITLE,
  COVERAGE_REVIEW_WORKFLOW_ID,
  COVERAGE_SWEEP_WORKFLOW_ID,
} from './common';
import { listSpaceRules, type ListedRule } from './results';
import {
  coveringRule,
  ELSER_DOWNLOAD_TIMEOUT_MS,
  enableContextEngineInSpace,
  seedCoverageGap,
  seedCoveringRule,
  seedPrebuiltRuleAsset,
  type CoveringRule,
} from './seed';

/** Covers every wait at its full budget, so a slow run fails in a wait and still cleans up. */
export const COVERAGE_TEST_TIMEOUT_MS =
  120_000 + ELSER_DOWNLOAD_TIMEOUT_MS + 5 * STEP_TIMEOUT_MS + 180_000;

export interface CoverageCaseResult {
  review: WorkflowExecutionDto;
  drafted: DraftedRule;
  rules: ListedRule[];
  indicatorId: string;
  space: SpaceArgs;
}

export interface ScriptedCoverageCaseInput {
  name: string;
  adminHeaders: Record<string, string>;
  scenario: ReviewScenario;
  proxy: LlmProxy;
  /** Installs a rule that covers the gap before the review starts, enabled or not. */
  installedRule?: { enabled: boolean };
  /** Offers the covering rule as a prebuilt rule, not installed. */
  prebuiltRule?: boolean;
  /** The `coverage_check` answer, given the covering rule's ids. Defaults to no coverage. */
  answerVerdict?: (rule: CoveringRule) => VerdictAnswer;
  /** Runs once the review's coverage proposal exists, before it is decided. */
  beforeCoverageDecision?: (
    space: SpaceArgs & { esClient: EsClient },
    rule: CoveringRule
  ) => Promise<void>;
  /** What the model answers to the draft step. Defaults to a complete draft. */
  scriptDraft?: (drafted: DraftedRule) => DraftScript;
  /** The status the review ends with. Defaults to completed. */
  reviewStatus?: ExecutionStatus;
}

/** Runs the Rule Coverage worker on one seeded gap, with a scripted model. */
export const runScriptedCoverageCase = async (
  fixtures: ReviewCaseFixtures,
  {
    name,
    adminHeaders,
    scenario,
    proxy,
    installedRule,
    prebuiltRule,
    answerVerdict = () => NO_COVERAGE_VERDICT,
    beforeCoverageDecision,
    scriptDraft = draftScript,
    reviewStatus,
  }: ScriptedCoverageCaseInput,
  check: (result: CoverageCaseResult) => Promise<void>
): Promise<void> => {
  const spaceId = `scout-coverage-e2e-${RUN}-${name}`;
  // The gap is named after the space before seeding, so cleanup finds it even when seeding fails.
  const gapName = spaceId;
  const scripted = scriptedReview({ proxy, log: fixtures.log });
  const asked = new Set<'verdict' | 'draft'>();
  const rule = coveringRule(gapName);
  const verdict = answerVerdict(rule);

  await runWorkerReviewCase(
    fixtures,
    {
      spaceId,
      adminHeaders,
      workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
      reviewWorkflowId: COVERAGE_REVIEW_WORKFLOW_ID,
      sweepWorkflowId: COVERAGE_SWEEP_WORKFLOW_ID,
      entryProposalTitle: COVERAGE_ENTRY_PROPOSAL_TITLE,
      scenario,
      seed: async (space) => {
        // Deleting the space resets the setting.
        await enableContextEngineInSpace(space);
        const { indicatorId, eventsIndex } = await seedCoverageGap({
          esClient: fixtures.esClient,
          spaceId,
          name: gapName,
        });
        if (installedRule) {
          await seedCoveringRule({ ...space, name: gapName, enabled: installedRule.enabled });
        }
        if (prebuiltRule) {
          await seedPrebuiltRuleAsset(fixtures.esClient, rule);
        }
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
        const draft = draftStepScript(scriptDraft(drafted));
        return scripted.start(
          (schemaProperties) => {
            if (!schemaProperties.includes(VERDICT_ANSWER_FIELD)) {
              return undefined;
            }
            asked.add('verdict');
            return verdict;
          },
          {
            toolArgs: (toolName) => {
              const args = draft.toolArgs?.(toolName);
              if (args) {
                asked.add('draft');
              }
              return args;
            },
            text: draft.text,
          }
        );
      },
      cleanUpSteps: (space) =>
        coverageCleanUpSteps({ ...space, esClient: fixtures.esClient, gapName }),
      onPoll: scripted.onPoll,
      beforeDecision: async (gate) => {
        if (gate === 'entry_proposal') {
          expect(
            [...asked],
            'The review checked the coverage before its entry gate was decided'
          ).toStrictEqual([]);
          return;
        }
        await beforeCoverageDecision?.(
          {
            apiClient: fixtures.apiClient,
            headers: adminHeaders,
            spaceId,
            esClient: fixtures.esClient,
          },
          rule
        );
      },
      verifyReview: () => scripted.verifyModelCalls(),
      reviewStatus,
    },
    async ({ review, seeded: { indicatorId, drafted }, space }) => {
      const { decisions } = scenario;
      const checked = !isDecidedAs(decisions, 'entry_proposal', 'dismiss');
      // Only the no_coverage verdict drafts a rule.
      const expected = verdict.verdict === 'no_coverage' ? ['draft', 'verdict'] : ['verdict'];
      expect([...asked].sort()).toStrictEqual(checked ? expected : []);
      await check({ review, drafted, rules: await listSpaceRules(space), indicatorId, space });
    }
  );
};
