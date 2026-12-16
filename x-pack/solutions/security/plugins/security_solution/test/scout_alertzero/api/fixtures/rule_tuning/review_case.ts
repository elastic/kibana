/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type {
  ApiClientFixture,
  ApiServicesFixture,
  EsClient,
  KibanaRole,
  SamlAuth,
} from '@kbn/scout-security';
import { createLlmProxy, type LlmProxy } from '@kbn/ftr-llm-proxy';
import type { ToolingLog } from '@kbn/tooling-log';
import { ExecutionStatus, type WorkflowExecutionDto } from '@kbn/workflows';
import { enableAlertZeroInSpace } from '../helpers';
import { startScriptedModel, type ScriptedModel } from '../scripted_model';
import { cleanUpReviewCase } from './cleanup';
import type { TuningProposal } from './proposals';
import { readRule, type RuleState } from './results';
import { driveReview, type GateDecision, type ReviewAction, type ReviewGate } from './review';
import { seedRuleWithFalsePositives, type SeededRule } from './seed';
import { createWorkerServiceAccount, pinModelToProxy, setRuleTuningWorker } from './setup';

/** Budget of each wait for the review: its start, its investigation, each decision and its end. */
export const STEP_TIMEOUT_MS = 180_000;
/**
 * Covers every wait at its full budget, so a slow run fails in a wait and still cleans up: the
 * alerts alias (2 minutes), five review steps, the alert tags (1 minute) and the cleanup.
 */
export const TEST_TIMEOUT_MS = 120_000 + 5 * STEP_TIMEOUT_MS + 60_000 + 180_000;

export const RUN = Date.now();

export interface ReviewCaseFixtures {
  apiClient: ApiClientFixture;
  apiServices: ApiServicesFixture;
  esClient: EsClient;
  samlAuth: SamlAuth;
  log: ToolingLog;
}

/**
 * The worker's autonomy and the analyst's decision at each gate the review opens, in order.
 * Assisted mode has the tuning gate only. Manual mode adds an entry gate before diagnosis, which
 * ends the review when dismissed.
 */
export interface ReviewScenario {
  autonomy: 'manual' | 'assisted';
  decisions: readonly GateDecision[];
}

export interface ReviewCaseResult {
  review: WorkflowExecutionDto;
  rule: SeededRule;
  /** The rule as the detection engine has it after the review ended. */
  ruleAfter: RuleState;
  space: { apiClient: ApiClientFixture; headers: Record<string, string>; spaceId: string };
}

export interface ReviewCaseInput {
  /** Makes the case's space, rule and events unique, so cases do not share them. */
  name: string;
  /** Provisions the space and reads the review. The proposals are decided as an analyst. */
  adminHeaders: Record<string, string>;
  /** The query of the seeded rule. */
  query: string;
  scenario: ReviewScenario;
  /** Budget of each decision, which waits for the proposal to exist. Defaults to a step. */
  decisionTimeoutMs?: number;
  /** Points the space at a model, and returns what stops it. */
  setUpModel: (space: {
    apiClient: ApiClientFixture;
    headers: Record<string, string>;
    spaceId: string;
  }) => Promise<(() => void) | undefined>;
  /** Runs before each poll of every wait. */
  onPoll?: () => void | Promise<void>;
  /** Runs once the proposal at `gate` exists, before it is decided. */
  beforeDecision?: (gate: ReviewGate) => void | Promise<void>;
  /** Checks the ended review, before its status is asserted. */
  verifyReview?: (review: WorkflowExecutionDto) => void;
}

export interface ScriptedReviewCaseInput extends Pick<
  ReviewCaseInput,
  'name' | 'adminHeaders' | 'query' | 'scenario' | 'verifyReview'
> {
  proxy: LlmProxy;
  /** What the scripted model answers when the agent asks for a proposal. */
  proposal: TuningProposal;
}

/**
 * An analyst of one space: full access to it and to its alerts, and nothing else. The review's
 * proposals are listed and decided as this user, so the tests show an analyst can act on them
 * without admin rights.
 */
const analystRole = (spaceId: string): KibanaRole => ({
  elasticsearch: {
    cluster: [],
    indices: [
      { names: ['.alerts-security.alerts-*'], privileges: ['read', 'write', 'maintenance'] },
    ],
  },
  kibana: [{ base: ['all'], feature: {}, spaces: [spaceId] }],
});

/**
 * Sets up a space with one rule, runs the worker in it, decides the review's proposals in order
 * as an analyst of the space, and hands the outcome to `check`. Removes everything it created,
 * whatever `check` does. It knows nothing of the model: `setUpModel` points the space at one and
 * returns what stops it.
 */
export const runReviewCase = async (
  { apiClient, apiServices, esClient, samlAuth }: ReviewCaseFixtures,
  {
    name,
    adminHeaders,
    query,
    scenario,
    decisionTimeoutMs,
    setUpModel,
    onPoll,
    beforeDecision,
    verifyReview,
  }: ReviewCaseInput,
  check: (result: ReviewCaseResult) => Promise<void>
): Promise<void> => {
  const spaceId = `scout-tuning-e2e-${RUN}-${name}`;
  const space = { apiClient, headers: adminHeaders, spaceId };
  // Named before seeding, so cleanup finds the rule and its events even when seeding fails.
  const ruleName = `${spaceId}-rule`;
  let stopModel: (() => void) | undefined;
  let serviceAccountId: string | undefined;
  const executionIds: string[] = [];

  try {
    await apiServices.spaces.create({ id: spaceId, name: spaceId });
    await enableAlertZeroInSpace(space);
    stopModel = await setUpModel(space);
    serviceAccountId = await createWorkerServiceAccount(space);
    const rule = await seedRuleWithFalsePositives({ ...space, esClient, name: ruleName, query });
    const { cookieHeader } = await samlAuth.asInteractiveUser(analystRole(spaceId));
    const decisionHeaders = {
      ...cookieHeader,
      'kbn-xsrf': 'true',
      'x-elastic-internal-origin': 'kibana',
    };

    // Enabling the worker starts its first run, which finds the seeded rule.
    await setRuleTuningWorker({
      ...space,
      enabled: true,
      settings: { serviceAccountId, autonomy: scenario.autonomy },
    });
    const review = await driveReview({
      ...space,
      decisionHeaders,
      decisions: scenario.decisions,
      stepTimeoutMs: STEP_TIMEOUT_MS,
      decisionTimeoutMs,
      onPoll,
      beforeDecision,
      onExecutionId: (executionId) => executionIds.push(executionId),
    });

    verifyReview?.(review);
    expect(review.status, JSON.stringify(review.error)).toBe(ExecutionStatus.COMPLETED);
    const ruleAfter = await readRule({ ...space, id: rule.id });
    await check({ review, rule, ruleAfter, space });
  } finally {
    stopModel?.();
    await cleanUpReviewCase({
      ...space,
      apiServices,
      esClient,
      ruleName,
      serviceAccountId,
      executionIds,
    });
  }
};

/**
 * `runReviewCase` on a scripted model that always returns `proposal`, so each test reaches the path
 * it targets. It also checks what only a scripted model can: that no model call went unanswered,
 * that the diagnosis ran exactly when the path reaches it, and that the rule gained one version
 * when the proposal was approved and none otherwise.
 */
export const runScriptedReviewCase = async (
  fixtures: ReviewCaseFixtures,
  { proxy, proposal, scenario, ...rest }: ScriptedReviewCaseInput,
  check: (result: ReviewCaseResult) => Promise<void>
): Promise<void> => {
  let model: ScriptedModel | undefined;
  const scriptedModel = (): ScriptedModel => {
    if (!model) {
      throw new Error('The scripted model has not started');
    }
    return model;
  };
  const unansweredMessage =
    'The review forced tool calls the scripted model has no reply for. Add a reply to FIXED_TOOL_ARGS in fixtures/scripted_model.ts.';
  const decidedAs = (gate: ReviewGate, action: ReviewAction): boolean =>
    scenario.decisions.some(
      (gateDecision) => gateDecision.gate === gate && gateDecision.action === action
    );

  await runReviewCase(
    fixtures,
    {
      ...rest,
      scenario,
      setUpModel: async (space) => {
        await pinModelToProxy({ ...space, proxyPort: proxy.getPort() });
        model = startScriptedModel({ proxy, log: fixtures.log, structuredAnswer: proposal });
        return () => model?.stop();
      },
      // A forced tool call without a reply fails the review, so stop waiting for its proposal.
      onPoll: () => {
        expect(scriptedModel().unansweredToolCalls, unansweredMessage).toStrictEqual([]);
      },
      // The entry gate comes before the diagnosis, so the agent must not have been asked yet.
      beforeDecision: (gate) => {
        if (gate === 'entry_proposal') {
          expect(
            scriptedModel().answeredToolCalls,
            'The review diagnosed the rule before its entry gate was decided'
          ).not.toContain('structured_answer');
        }
      },
      verifyReview: (review) => {
        // Checked before the review status: a model call the scripted model could not answer
        // fails the review, and these messages say what to change.
        expect(scriptedModel().unansweredToolCalls, unansweredMessage).toStrictEqual([]);
        expect(
          scriptedModel().unmatchedRequestCount(),
          'Model calls arrived while every scripted model interceptor was busy. Raise CONCURRENT_REQUESTS in fixtures/scripted_model.ts.'
        ).toBe(0);
        rest.verifyReview?.(review);
      },
    },
    async (result) => {
      // A dismissed entry gate ends the review before the agent is asked for a proposal.
      const diagnosed = !decidedAs('entry_proposal', 'dismiss');
      expect(scriptedModel().answeredToolCalls.includes('structured_answer')).toBe(diagnosed);
      // An approved change is saved as one new rule version. A dismissed proposal never saves.
      const approved = decidedAs('tuning_proposal', 'approve');
      expect(result.ruleAfter.revision).toBe(result.rule.revision + (approved ? 1 : 0));
      await check(result);
    }
  );
};

/**
 * What a spec of scripted reviews starts once: the admin that provisions its spaces, and the model
 * proxy. `stop` closes the proxy.
 */
export const startReviewHarness = async ({
  samlAuth,
  log,
}: Pick<ReviewCaseFixtures, 'samlAuth' | 'log'>): Promise<{
  adminHeaders: Record<string, string>;
  proxy: LlmProxy;
  stop: () => void;
}> => {
  const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
  const proxy = await createLlmProxy(log);
  return {
    adminHeaders: { ...cookieHeader, 'kbn-xsrf': 'true', 'x-elastic-internal-origin': 'kibana' },
    proxy,
    stop: () => proxy.close(),
  };
};
