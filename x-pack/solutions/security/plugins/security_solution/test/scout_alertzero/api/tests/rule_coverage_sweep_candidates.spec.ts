/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { ApiClientFixture, EsClient } from '@kbn/scout-security';
import { ExecutionStatus } from '@kbn/workflows';
import {
  ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
  ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
} from '@kbn/alertzero-common';
import {
  apiTest,
  cancelReviews,
  COVERAGE_ENTRY_PROPOSAL_TITLE,
  COVERAGE_REVIEW_WORKFLOW_ID,
  COVERAGE_SWEEP_WORKFLOW_ID,
  COVERAGE_TEST_TIMEOUT_MS,
  createWorkerServiceAccount,
  deleteServiceAccount,
  deleteSpaceAlertsIndex,
  enableAlertZeroInSpace,
  enableContextEngineInSpace,
  findStepOutputObject,
  gapCleanUpSteps,
  gapIndicatorId,
  getPlaywrightTagsFor,
  listProposals,
  pinModelToProxy,
  pollFor,
  runCleanupSteps,
  seedCoverageGap,
  setWorker,
  spaceUrl,
  startReviewHarness,
  STEP_TIMEOUT_MS,
  waitForExecution,
  waitForGateProposal,
  waitForInvestigation,
  type SpaceArgs,
} from '../fixtures';

const SETUP_TIMEOUT_MS = 180_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const LOOKBACK_DAYS = 14;

// The sweep reads every gap of its space, so the suite gets a space of its own. Gap ids are named
// after it, and the sweep strips every `coverage-` from a review's key to read its gap id, as
// real ids (`ki-cov-<hash>`) never contain it, so neither does this name.
const SPACE_ID = `scout-gap-sweep-${Date.now()}`;

/**
 * Runs the Rule Coverage worker on gaps seeded in one space and checks which gaps the sweep starts
 * a review for, and the proposals those reviews open. The worker runs in manual mode, so each
 * review stops at its entry proposal and calls no model.
 */
apiTest.describe.serial(
  'Rule Coverage sweep - candidate gaps',
  { tag: [...getPlaywrightTagsFor('stateful', 'classic', 'local')] },
  () => {
    let space: SpaceArgs;
    let serviceAccountId: string | undefined;
    let stopHarness: (() => void) | undefined;
    const sweepIds = new Set<string>();
    let seededGaps: string[] = [];

    const seedGap = async (
      esClient: EsClient,
      scenario: string,
      {
        spaceId = SPACE_ID,
        ...options
      }: Partial<
        Pick<Parameters<typeof seedCoverageGap>[0], 'status' | 'createdAt' | 'spaceId'>
      > = {}
    ): Promise<string> => {
      const name = `${SPACE_ID}-${scenario}`;
      seededGaps.push(name);
      await seedCoverageGap({ esClient, name, spaceId, ...options });
      return gapIndicatorId(name);
    };

    /** The sweep runs the worker has started in the space. */
    const listSweeps = async (apiClient: ApiClientFixture) => {
      const response = await apiClient.get<{ results?: Array<{ id: string }> }>(
        spaceUrl(`api/workflows/workflow/${COVERAGE_SWEEP_WORKFLOW_ID}/executions`, SPACE_ID),
        { headers: space.headers, responseType: 'json' }
      );
      return response.body.results ?? [];
    };

    /**
     * Enables the worker, which starts one sweep at once, and returns what the sweep reports.
     * Disables it again, so the next call starts a sweep of its own.
     */
    const runSweep = async (apiClient: ApiClientFixture, maxGapsPerRun = 5) => {
      if (!serviceAccountId) {
        throw new Error('The worker service account was not created');
      }
      await setWorker({
        ...space,
        workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
        enabled: true,
        settings: {
          serviceAccountId,
          autonomy: 'manual',
          extras: { lookbackDays: LOOKBACK_DAYS, maxGapsPerRun },
        },
      });
      const sweepId = await pollFor(
        'the worker to start a sweep',
        async () =>
          (await listSweeps(apiClient)).map(({ id }) => id).find((id) => !sweepIds.has(id)),
        { timeoutMs: STEP_TIMEOUT_MS }
      );
      sweepIds.add(sweepId);
      const sweep = await waitForExecution(
        apiClient,
        space.headers,
        sweepId,
        STEP_TIMEOUT_MS,
        SPACE_ID
      );
      await setWorker({
        ...space,
        workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
        enabled: false,
      });
      return findStepOutputObject(sweep, 'emit_result');
    };

    /** Waits for `count` reviews of the test in the space, and returns the gap each one reviews, sorted. */
    const reviewedGaps = (count: number) =>
      pollFor(
        `${count} coverage reviews`,
        async () => {
          const response = await space.apiClient.get<{
            results?: Array<{ id: string; status: ExecutionStatus; concurrencyGroupKey?: string }>;
          }>(
            spaceUrl(`api/workflows/workflow/${COVERAGE_REVIEW_WORKFLOW_ID}/executions`, SPACE_ID),
            {
              headers: space.headers,
              responseType: 'json',
            }
          );
          // An earlier test's reviews are cancelled in its cleanup.
          const reviews = (response.body.results ?? []).filter(
            ({ status }) => status !== ExecutionStatus.CANCELLED
          );
          if (reviews.length < count) return undefined;
          return reviews
            .map(({ id, concurrencyGroupKey = '' }) => ({
              id,
              gap: concurrencyGroupKey.replace(/^coverage-/, ''),
            }))
            .sort((a, b) => a.gap.localeCompare(b.gap));
        },
        { timeoutMs: STEP_TIMEOUT_MS }
      );

    /** The titles of the proposals each review opened, once its entry proposal exists. */
    const proposalTitles = async (reviewIds: string[]) =>
      Promise.all(
        reviewIds.map(async (executionId) => {
          const conversationId = await waitForInvestigation({
            ...space,
            executionId,
            timeoutMs: STEP_TIMEOUT_MS,
          });
          await waitForGateProposal({
            ...space,
            executionId,
            conversationId,
            gate: 'entry_proposal',
            entryProposalTitle: COVERAGE_ENTRY_PROPOSAL_TITLE,
            timeoutMs: STEP_TIMEOUT_MS,
          });
          const proposals = await listProposals({
            ...space,
            conversationId,
            timeoutMs: STEP_TIMEOUT_MS,
          });
          return proposals.map(({ title }) => title);
        })
      );

    apiTest.beforeAll(async ({ apiClient, apiServices, samlAuth, log }) => {
      apiTest.setTimeout(SETUP_TIMEOUT_MS);
      const harness = await startReviewHarness({ samlAuth, log });
      stopHarness = harness.stop;
      space = { apiClient, headers: harness.adminHeaders, spaceId: SPACE_ID };

      await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });
      await enableAlertZeroInSpace(space);
      await enableContextEngineInSpace(space);
      // The worker can't be enabled without a model. In manual mode the reviews never call it.
      await pinModelToProxy({
        ...space,
        proxyPort: harness.proxy.getPort(),
        featureIds: [
          ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
          ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
        ],
      });
      serviceAccountId = await createWorkerServiceAccount({
        ...space,
        workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
      });
    });

    // Each test seeds its own gaps and removes them with their reviews, so the next test's sweep
    // finds none of them.
    apiTest.afterEach(async ({ esClient }) => {
      apiTest.setTimeout(SETUP_TIMEOUT_MS);
      const gaps = seededGaps;
      seededGaps = [];
      await runCleanupSteps([
        {
          name: 'disable the worker',
          run: () =>
            setWorker({
              ...space,
              workerId: SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
              enabled: false,
            }),
        },
        {
          name: 'cancel the reviews',
          run: () => cancelReviews({ ...space, workflowId: COVERAGE_REVIEW_WORKFLOW_ID }),
        },
        ...gaps.flatMap((name) => gapCleanUpSteps(esClient, name)),
      ]);
    });

    apiTest.afterAll(async ({ apiServices, esClient }) => {
      apiTest.setTimeout(SETUP_TIMEOUT_MS);
      stopHarness?.();
      await runCleanupSteps([
        {
          name: 'delete the worker service account',
          run: async () => {
            if (serviceAccountId) {
              await deleteServiceAccount({ ...space, serviceAccountId });
            }
          },
        },
        { name: `delete space ${SPACE_ID}`, run: () => apiServices.spaces.delete(SPACE_ID) },
        {
          name: 'delete the space alerts indices',
          run: () => deleteSpaceAlertsIndex(esClient, SPACE_ID),
        },
      ]);
    });

    apiTest(
      'starts a review only for pending gaps of its space inside the lookback window',
      async ({ apiClient, esClient }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        const first = await seedGap(esClient, 'pending-a');
        const second = await seedGap(esClient, 'pending-b');
        await seedGap(esClient, 'processed', { status: 'processed' });
        await seedGap(esClient, 'too-old', {
          createdAt: new Date(Date.now() - (LOOKBACK_DAYS + 6) * DAY_MS),
        });
        await seedGap(esClient, 'other-space', { spaceId: `${SPACE_ID}-other` });

        const result = await runSweep(apiClient);
        const reviews = await reviewedGaps(2);

        await apiTest.step('the sweep finds and starts two pending gaps', async () => {
          expect(result).toStrictEqual({
            pending: 2,
            started: 2,
            in_flight: 0,
            search_failed: false,
            lookup_failed: false,
          });
        });

        await apiTest.step(
          'only the two pending gaps get a review, not the processed, too old or other-space ones',
          async () => {
            expect(reviews.map(({ gap }) => gap)).toStrictEqual([first, second].sort());
          }
        );

        await apiTest.step('each review opens one proposal, its entry proposal', async () => {
          expect(await proposalTitles(reviews.map(({ id }) => id))).toStrictEqual([
            [COVERAGE_ENTRY_PROPOSAL_TITLE],
            [COVERAGE_ENTRY_PROPOSAL_TITLE],
          ]);
        });
      }
    );

    apiTest(
      'starts at most maxGapsPerRun reviews per run, oldest gaps first, and never a second review of a gap',
      async ({ apiClient, esClient }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        const hoursAgo = (hours: number) => ({
          createdAt: new Date(Date.now() - hours * HOUR_MS),
        });
        const oldest = await seedGap(esClient, 'oldest', hoursAgo(3));
        const older = await seedGap(esClient, 'older', hoursAgo(2));
        const newest = await seedGap(esClient, 'newest', hoursAgo(1));

        const firstRun = await runSweep(apiClient, 2);
        const firstReviews = await reviewedGaps(2);

        await apiTest.step('the first run finds three gaps and starts two', async () => {
          expect(firstRun).toMatchObject({ pending: 3, started: 2, in_flight: 0 });
        });

        await apiTest.step('the first run reviews the two oldest gaps', async () => {
          expect(firstReviews.map(({ gap }) => gap)).toStrictEqual([oldest, older].sort());
        });

        const secondRun = await runSweep(apiClient, 2);
        const allReviews = await reviewedGaps(3);

        await apiTest.step(
          'the second run skips the two gaps under review and starts the third',
          async () => {
            expect(secondRun).toMatchObject({ pending: 1, started: 1, in_flight: 2 });
          }
        );

        await apiTest.step('each gap has exactly one review', async () => {
          expect(allReviews.map(({ gap }) => gap)).toStrictEqual([oldest, older, newest].sort());
        });

        await apiTest.step('the three reviews open one entry proposal each', async () => {
          expect(await proposalTitles(allReviews.map(({ id }) => id))).toStrictEqual(
            Array(3).fill([COVERAGE_ENTRY_PROPOSAL_TITLE])
          );
        });
      }
    );
  }
);
