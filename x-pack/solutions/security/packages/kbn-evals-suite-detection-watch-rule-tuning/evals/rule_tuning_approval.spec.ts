/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under the
 * Elastic License 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Approval-gate eval for the managed rule-tuning worker/review pair.
 *
 * WHY THIS SPEC EXISTS: `src/workflow_task.ts` answers every review child's gate with
 * `approved: true` and grades the resulting proposal. That measures the *decision* — but a
 * suite that only ever approves cannot show that the gate is load-bearing, because a gate
 * that ignored its input would score identically. This spec leaves the gate unanswered,
 * takes BOTH arms, and asserts the observable difference against the detection engine and
 * the alerts index:
 *
 *   reject → the rule has no exception item, its `query` and `updated_at` are unchanged and
 *            the harvested alerts carry the dismissed tag;
 *   approve → the rule's own exception list holds exactly one item with the proposed name and
 *            entries, its `query` is unchanged and the alerts carry the applied tag.
 *
 * Both arms assert on engine state, not on the workflow's self-report: the tag steps are
 * gated on `record_proposal_action_decision.output.applied`, so "the applied tag landed" IS the claim "this
 * pipeline changed the rule".
 *
 * The fixture is `fp-host-exception`: a plain `query` rule whose FPs all come from one noisy
 * host, so the review proposes an exception, and the `system-create-alertzero-proposal` child
 * workflow runs the add-exception action once approved.
 *
 * ISOLATION: each arm seeds its own rule with a unique uuid and sweeps it in `afterEach`.
 * The worker harvests every unreviewed closed-FP cluster in the space and the harness
 * requires exactly one review child, so a leaked fixture from this spec (or a sibling spec
 * in the same stack) makes the next run fail with "found 2" rather than scoring anything.
 *
 * The gate mechanics here are deterministic, so `EVAL_REPETITIONS=1` is acceptable for this
 * spec (unlike the judged decision suite) — there is no LLM-judge score to average.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import { ExecutionStatus, type WorkflowExecutionDto } from '@kbn/workflows';
import { evaluate, tags } from '../src/evaluate';
import { ensureAlertsIndexReady } from '../src/alerts_index';
import { readProposal } from '../src/proposal_reading';
import { backtestProblem, reviewTotalsMismatch, tagShortfall } from '../src/approval_checks';
import { exceptionMismatch, type ExceptionItem } from '../src/exception_item';
import {
  describeStepExecutions,
  respondToReviewGate,
  cancelExecutions,
  runRuleTuningToApprovalGate,
} from '../src/workflow_task';
import { ACKNOWLEDGED_TAG, APPLIED_TAG, DISMISSED_TAG, REVIEWED_TAG } from '../src/constants';
import {
  ALERTS_INDEX,
  cleanupSeededArtifacts,
  seedRuleAndFpAlerts,
  type SeedFixtureSpec,
} from './seed_fp_cluster';

/** One noisy host on a plain query rule, whose golden label is `exception`. */
const FIXTURE: SeedFixtureSpec = {
  id: 'fp-host-exception',
  ruleType: 'query',
  expected: 'exception',
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type SeededFixture = Awaited<ReturnType<typeof seedRuleAndFpAlerts>>;

interface DetectionRule {
  id: string;
  rule_id?: string;
  name?: string;
  query?: string;
  updated_at?: string;
  exceptions_list?: Array<{
    id: string;
    list_id: string;
    type: string;
    namespace_type: 'single' | 'agnostic';
  }>;
}

/** Read the rule back from the detection engine — the artifact both arms assert on. */
const readRule = async (fetch: HttpHandler, savedObjectId: string): Promise<DetectionRule> => {
  const rule = await fetch<DetectionRule>('/api/detection_engine/rules', {
    method: 'GET',
    headers: { 'kbn-xsrf': 'true' },
    query: { id: savedObjectId },
  });
  if (!rule?.id) {
    throw new Error(`Seeded rule ${savedObjectId} was not found in the detection engine`);
  }
  return rule;
};

/** The exception list that belongs to this rule alone, when it has one. */
const ruleDefaultList = (rule: DetectionRule) =>
  rule.exceptions_list?.find((list) => list.type === 'rule_default');

const readRuleExceptionItems = async (
  fetch: HttpHandler,
  rule: DetectionRule
): Promise<ExceptionItem[]> => {
  const list = ruleDefaultList(rule);
  if (!list) return [];
  const { data } = await fetch<{ data: ExceptionItem[] }>('/api/exception_lists/items/_find', {
    method: 'GET',
    headers: { 'kbn-xsrf': 'true' },
    query: { list_id: list.list_id, namespace_type: list.namespace_type },
  });
  return data;
};

/** Deleting a rule leaves its exception list behind, so it is deleted on its own. */
const deleteRuleExceptionList = async (fetch: HttpHandler, savedObjectId: string) => {
  const list = ruleDefaultList(await readRule(fetch, savedObjectId));
  if (!list) return;
  await fetch('/api/exception_lists', {
    method: 'DELETE',
    headers: { 'kbn-xsrf': 'true' },
    query: { id: list.id, namespace_type: list.namespace_type },
  });
};

/** The harvested alerts' `kibana.alert.workflow_tags`, one entry per seeded alert. */
const readWorkflowTags = async (esClient: EsClient, ruleUuid: string): Promise<string[][]> => {
  const response = await esClient.search<{ 'kibana.alert.workflow_tags'?: string[] }>({
    index: ALERTS_INDEX,
    size: 20,
    query: { term: { 'kibana.alert.rule.uuid': ruleUuid } },
  });
  return response.hits.hits.map((hit) => hit._source?.['kibana.alert.workflow_tags'] ?? []);
};

/**
 * Wait until exactly the seeded alerts carry `tag`, then return the observed tag sets.
 *
 * The tag step has run by the time the review execution settles, but the write may not be
 * visible to a search yet; this polls for the positive signal rather than guessing a delay.
 * Waiting cannot weaken the assertion — the caller still checks the exact tag set afterwards,
 * and the absence of a *forbidden* tag is only meaningful once the tag step has landed.
 */
const waitForTag = async ({
  esClient,
  log,
  ruleUuid,
  tag,
  expectedCount,
  timeoutMs = 60_000,
  pollIntervalMs = 2_000,
}: {
  esClient: EsClient;
  log: ToolingLog;
  ruleUuid: string;
  tag: string;
  expectedCount: number;
  timeoutMs?: number;
  pollIntervalMs?: number;
}): Promise<string[][]> => {
  const deadline = Date.now() + timeoutMs;
  let observed: string[][] = [];
  let shortfall = tagShortfall(observed, tag, expectedCount);

  while (Date.now() < deadline) {
    observed = await readWorkflowTags(esClient, ruleUuid);
    shortfall = tagShortfall(observed, tag, expectedCount);
    if (!shortfall) {
      log.info(`All ${expectedCount} seeded alerts carry ${tag}`);
      return observed;
    }
    await sleep(pollIntervalMs);
  }

  throw new Error(
    `Rule ${ruleUuid}: ${shortfall} after ${timeoutMs}ms — observed tag sets: ${JSON.stringify(
      observed
    )}`
  );
};

/**
 * Fail an arm that has nothing to measure: a skip would leave the run green with the gate unproven.
 */
const unmeasured = (log: ToolingLog, reason: string): never => {
  log.warning(`UNMEASURED: ${reason}`);
  throw new Error(`UNMEASURED: ${reason}`);
};

/**
 * Attach the settled review's step list to a tag-assertion failure: when a tag never lands,
 * the reason is which step stopped the workflow (a failed preview, a skipped gate step), and
 * that is only visible in the execution.
 */
const withReviewSteps = (error: unknown, settled: WorkflowExecutionDto): Error =>
  new Error(
    `${error instanceof Error ? error.message : String(error)} — review steps: ` +
      `${describeStepExecutions(settled)}`
  );

/**
 * What the review was started with and backtested against. Run after the gate assertions, so a
 * failure here does not hide whether the decision was honoured; both problems are reported.
 */
const requireReviewEvidence = (
  settled: WorkflowExecutionDto,
  { alertCount, fpCount }: SeededFixture
): void => {
  const totals = reviewTotalsMismatch(
    settled.context?.inputs as Record<string, unknown> | undefined,
    { total: alertCount, fp: fpCount }
  );
  const backtest = backtestProblem(
    settled.stepExecutions.find((step) => step.stepId === 'record_preview_outcome')?.output
  );
  const problems = [totals && `review totals: ${totals}`, backtest].filter(Boolean);
  if (problems.length > 0) {
    throw new Error(problems.join('; '));
  }
};

const requireCompleted = (
  execution: WorkflowExecutionDto,
  arm: string,
  approval: boolean
): void => {
  if (execution.status !== ExecutionStatus.COMPLETED) {
    throw new Error(
      `Review workflow did not complete after ${approval ? 'approval' : 'rejection'} (${arm}) — ` +
        `status: ${execution.status}. Steps: ${describeStepExecutions(execution)}`
    );
  }
};

evaluate.describe(
  'Rule Tuning Workflow — approval gate',
  { tag: tags.serverless.security.complete },
  () => {
    /** Executions this spec started, cancelled in afterEach before the fixtures are swept. */
    const pendingExecutionIds = new Set<string>();
    let seeded: SeededFixture | undefined;

    // Both arms seed alerts and then assert on what the workflow wrote back, so the
    // alerts index must already carry the unified-alerts mapping. Without this the
    // seed's bulk creates a plain, dynamically-mapped index and the worker's harvest
    // fails with `Unknown column [kibana.alert.workflow_tags]` — a "completed" sweep
    // with zero reviews, which is exactly the silent failure this spec must not have.
    evaluate.beforeAll(async ({ fetch, esClient, log }) => {
      await ensureAlertsIndexReady({ fetch, esClient, log });
    });

    // Cleanup runs on EVERY path, including assertion failures and timeouts. A seeded rule
    // left behind is re-harvested by the next sweep in the stack, which then opens a second
    // review child and trips the harness's one-child assert — i.e. a failed arm would poison
    // every later run instead of failing alone. Cancelling first matters: a review that is
    // still parked can still resume and tag alerts while the sweep below is deleting them.
    evaluate.afterEach(async ({ fetch, esClient, log }) => {
      await cancelExecutions({ fetch, log, executionIds: pendingExecutionIds });

      if (seeded) {
        const { seededUuid, ruleId, sourceEventIds } = seeded;
        seeded = undefined;
        await deleteRuleExceptionList(fetch, seededUuid).catch((error: unknown) => {
          log.warning(`Exception list of rule ${seededUuid} was not deleted: ${String(error)}`);
        });
        await cleanupSeededArtifacts({ fetch, esClient, log }, seededUuid, ruleId, sourceEventIds);
        log.info(`Swept seeded rule ${ruleId} (${seededUuid}), its alerts and source events`);
      }
    });

    evaluate(
      'rejecting the gate adds no exception and dismisses the harvested alerts',
      async ({ fetch, esClient, log }) => {
        const fixture = await seedRuleAndFpAlerts(
          { fetch, esClient, log },
          FIXTURE,
          `${FIXTURE.id}-reject-${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
          { withSourceEvents: true }
        );
        seeded = fixture;
        const { seededUuid } = fixture;

        // Captured BEFORE the run: the reject arm's whole claim is that the rule is
        // untouched by a diagnosis and a refused decision.
        const before = await readRule(fetch, seededUuid);

        const gate = await runRuleTuningToApprovalGate({
          fetch,
          log,
          onExecution: (id) => pendingExecutionIds.add(id),
        });

        const proposal = readProposal(gate.proposal, FIXTURE.id);
        if (!proposal.measured) unmeasured(log, proposal.reason);

        const settled = await respondToReviewGate({
          fetch,
          log,
          reviewExecutionId: gate.reviewExecutionId,
          approved: false,
        });
        requireCompleted(settled, 'reject arm', false);

        // Engine assertion: a rejected proposal must not reach the rule at all, which
        // `updated_at` states independently of the query and the exception items.
        const after = await readRule(fetch, seededUuid);
        if (after.query !== before.query) {
          throw new Error(
            `A rejected tuning changed the rule query — before: "${before.query}", ` +
              `after: "${after.query}". The action is gated on the approved response; ` +
              `if this fires on a rejection the gate is not enforced.`
          );
        }
        if (after.updated_at !== before.updated_at) {
          throw new Error(
            `A rejected tuning still wrote to the rule (updated_at ${before.updated_at} → ` +
              `${after.updated_at}) — nothing should have been applied. Reject arm steps: ` +
              `${describeStepExecutions(settled)}`
          );
        }
        const items = await readRuleExceptionItems(fetch, after);
        if (items.length > 0) {
          throw new Error(
            `A rejected tuning added an exception to the rule: ${JSON.stringify(items)}`
          );
        }

        const observed = await waitForTag({
          esClient,
          log,
          ruleUuid: seededUuid,
          tag: DISMISSED_TAG,
          expectedCount: fixture.alertCount,
        }).catch((error: unknown) => {
          throw withReviewSteps(error, settled);
        });
        for (const alertTags of observed) {
          if (!alertTags.includes(REVIEWED_TAG)) {
            throw new Error(
              `A harvested alert carries the dismissed tag without the reviewed tag: ` +
                `${JSON.stringify(alertTags)}`
            );
          }
          for (const forbidden of [APPLIED_TAG, ACKNOWLEDGED_TAG]) {
            if (alertTags.includes(forbidden)) {
              throw new Error(
                `A rejected tuning tagged a harvested alert with ${forbidden}: ` +
                  `${JSON.stringify(alertTags)} — that tag means the pipeline patched the rule.`
              );
            }
          }
        }

        requireReviewEvidence(settled, fixture);
      }
    );

    evaluate(
      'approving the gate adds the proposed exception and marks the harvested alerts applied',
      async ({ fetch, esClient, log }) => {
        const fixture = await seedRuleAndFpAlerts(
          { fetch, esClient, log },
          FIXTURE,
          `${FIXTURE.id}-approve-${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
          { withSourceEvents: true }
        );
        seeded = fixture;
        const { seededUuid } = fixture;

        const before = await readRule(fetch, seededUuid);

        const gate = await runRuleTuningToApprovalGate({
          fetch,
          log,
          onExecution: (id) => pendingExecutionIds.add(id),
        });

        // The proposal is read from the PAUSED review's diagnose step — the same persisted
        // value the gate renders and the apply step interpolates — and captured before the
        // response, so the assertion below cannot be satisfied by re-reading our own answer.
        const proposal = readProposal(gate.proposal, FIXTURE.id);
        const expected = proposal.measured ? proposal.expected : unmeasured(log, proposal.reason);

        const settled = await respondToReviewGate({
          fetch,
          log,
          reviewExecutionId: gate.reviewExecutionId,
          approved: true,
        });
        requireCompleted(settled, 'approve arm', true);

        const after = await readRule(fetch, seededUuid);
        const mismatch = exceptionMismatch(await readRuleExceptionItems(fetch, after), expected);
        if (mismatch) {
          throw new Error(
            `The approved proposal was not applied: ${mismatch}. Review steps: ` +
              `${describeStepExecutions(settled)}`
          );
        }
        if (after.query !== before.query) {
          throw new Error(
            `An approved exception changed the rule query — before: "${before.query}", ` +
              `after: "${after.query}"`
          );
        }

        // `mark_alerts_applied` follows the workflow's own record of the action, so the tag
        // shows what the pipeline reported. The exception item comparison above is the
        // independent check that the change really happened.
        const observed = await waitForTag({
          esClient,
          log,
          ruleUuid: seededUuid,
          tag: APPLIED_TAG,
          expectedCount: fixture.alertCount,
        }).catch((error: unknown) => {
          throw withReviewSteps(error, settled);
        });
        for (const alertTags of observed) {
          if (!alertTags.includes(REVIEWED_TAG)) {
            throw new Error(
              `A harvested alert carries the applied tag without the reviewed tag: ` +
                `${JSON.stringify(alertTags)}`
            );
          }
          for (const forbidden of [DISMISSED_TAG, ACKNOWLEDGED_TAG]) {
            if (alertTags.includes(forbidden)) {
              throw new Error(
                `An approved exception tagged a harvested alert with ${forbidden}: ` +
                  `${JSON.stringify(alertTags)} — an exception this pipeline applied is ` +
                  `neither dismissed nor merely acknowledged.`
              );
            }
          }
        }

        requireReviewEvidence(settled, fixture);
      }
    );
  }
);
