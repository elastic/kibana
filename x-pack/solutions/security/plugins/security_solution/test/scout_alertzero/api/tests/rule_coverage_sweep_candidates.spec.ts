/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { EsClient } from '@kbn/scout-security';
import {
  ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
  ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID as WORKER_ID,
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
  getWorker,
  listProposals,
  pinModelToProxy,
  pollFor,
  runCleanupSteps,
  runWorkflow,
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
const LOOKBACK_DAYS = 14;
const MAX_GAPS_PER_RUN = 2;

// The sweep reads every gap of its space, so the suite gets a space of its own. Gap ids are named
// after it, and the sweep strips every `coverage-` from a review's key to read its gap id, as
// real ids (`ki-cov-<hash>`) never contain it, so neither does this name.
const SPACE_ID = `scout-gap-sweep-${Date.now()}`;

/**
 * Runs the Rule Coverage worker on gaps seeded in one space and checks which gaps the sweep starts
 * a review for, and the proposals those reviews open. The worker runs in manual mode, so each
 * review stops at its entry proposal and calls no model.
 */
apiTest.describe(
  'Rule Coverage sweep - candidate gaps',
  { tag: [...getPlaywrightTagsFor('stateful', 'classic', 'local')] },
  () => {
    let space: SpaceArgs;
    let serviceAccountId: string | undefined;
    let stopHarness: (() => void) | undefined;
    const seededGaps: string[] = [];
    const sweepIds = new Set<string>();

    const seedGap = async (
      esClient: EsClient,
      scenario: string,
      {
        hoursAgo = 1,
        ...options
      }: { hoursAgo?: number } & Partial<
        Pick<Parameters<typeof seedCoverageGap>[0], 'status' | 'spaceId'>
      > = {}
    ): Promise<string> => {
      const name = `${SPACE_ID}-${scenario}`;
      seededGaps.push(name);
      await seedCoverageGap({
        esClient,
        name,
        spaceId: SPACE_ID,
        createdAt: new Date(Date.now() - hoursAgo * HOUR_MS),
        ...options,
      });
      return gapIndicatorId(name);
    };

    /** Enables the worker, which starts its first run at once. */
    const enableWorker = async () => {
      if (!serviceAccountId) {
        throw new Error('The worker service account was not created');
      }
      await setWorker({
        ...space,
        workerId: WORKER_ID,
        enabled: true,
        settings: {
          serviceAccountId,
          autonomy: 'manual',
          extras: { lookbackDays: LOOKBACK_DAYS, maxGapsPerRun: MAX_GAPS_PER_RUN },
        },
      });
    };

    /** Runs the enabled worker again, as its schedule does. */
    const runWorkerAgain = async () => {
      const worker = await getWorker({ ...space, workerId: WORKER_ID });
      if (!worker?.workflowId) {
        throw new Error(`Worker ${WORKER_ID} has no workflow in the space`);
      }
      await runWorkflow(space.apiClient, space.headers, worker.workflowId, {}, SPACE_ID);
    };

    /** Waits for the worker's next sweep to end, and returns what it reports. */
    const nextSweepResult = async () => {
      const sweepId = await pollFor(
        'the worker to start a sweep',
        async () => {
          const response = await space.apiClient.get<{ results?: Array<{ id: string }> }>(
            spaceUrl(`api/workflows/workflow/${COVERAGE_SWEEP_WORKFLOW_ID}/executions`, SPACE_ID),
            { headers: space.headers, responseType: 'json' }
          );
          return response.body.results?.map(({ id }) => id).find((id) => !sweepIds.has(id));
        },
        { timeoutMs: STEP_TIMEOUT_MS }
      );
      sweepIds.add(sweepId);
      const sweep = await waitForExecution(
        space.apiClient,
        space.headers,
        sweepId,
        STEP_TIMEOUT_MS,
        SPACE_ID
      );
      return findStepOutputObject(sweep, 'emit_result');
    };

    /** Waits for `count` reviews in the space, and returns the gap each one reviews, sorted. */
    const reviewedGaps = (count: number) =>
      pollFor(
        `${count} coverage reviews`,
        async () => {
          const response = await space.apiClient.get<{
            results?: Array<{ id: string; concurrencyGroupKey?: string }>;
          }>(
            spaceUrl(`api/workflows/workflow/${COVERAGE_REVIEW_WORKFLOW_ID}/executions`, SPACE_ID),
            { headers: space.headers, responseType: 'json' }
          );
          const reviews = response.body.results ?? [];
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
    const proposalTitles = (reviewIds: string[]) =>
      Promise.all(
        reviewIds.map(async (executionId) => {
          const wait = { ...space, executionId, timeoutMs: STEP_TIMEOUT_MS };
          const conversationId = await waitForInvestigation(wait);
          await waitForGateProposal({
            ...wait,
            conversationId,
            gate: 'entry_proposal',
            entryProposalTitle: COVERAGE_ENTRY_PROPOSAL_TITLE,
          });
          const proposals = await listProposals({ ...wait, conversationId });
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
      serviceAccountId = await createWorkerServiceAccount({ ...space, workerId: WORKER_ID });
    });

    apiTest.afterAll(async ({ apiServices, esClient }) => {
      apiTest.setTimeout(SETUP_TIMEOUT_MS);
      stopHarness?.();
      await runCleanupSteps([
        {
          name: 'disable the worker',
          run: () => setWorker({ ...space, workerId: WORKER_ID, enabled: false }),
        },
        {
          name: 'cancel the reviews',
          run: () => cancelReviews({ ...space, workflowId: COVERAGE_REVIEW_WORKFLOW_ID }),
        },
        ...seededGaps.flatMap((name) => gapCleanUpSteps(esClient, name)),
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
      'reviews pending gaps of its space in the window, oldest first, up to maxGapsPerRun per run, once each',
      async ({ esClient }) => {
        apiTest.setTimeout(COVERAGE_TEST_TIMEOUT_MS);
        const oldest = await seedGap(esClient, 'oldest', { hoursAgo: 3 });
        const older = await seedGap(esClient, 'older', { hoursAgo: 2 });
        const newest = await seedGap(esClient, 'newest');
        await seedGap(esClient, 'processed', { status: 'processed' });
        await seedGap(esClient, 'too-old', { hoursAgo: (LOOKBACK_DAYS + 6) * 24 });
        await seedGap(esClient, 'other-space', { spaceId: `${SPACE_ID}-other` });

        await enableWorker();
        const firstRun = await nextSweepResult();
        const firstReviews = await reviewedGaps(2);

        await apiTest.step(
          'the first run finds the 3 pending gaps, not the processed, too old or other-space ones, and starts 2',
          async () => {
            expect(firstRun).toStrictEqual({
              pending: 3,
              started: 2,
              in_flight: 0,
              search_failed: false,
              lookup_failed: false,
            });
          }
        );

        await apiTest.step('the first run reviews the 2 oldest gaps', async () => {
          expect(firstReviews.map(({ gap }) => gap)).toStrictEqual([oldest, older].sort());
        });

        await runWorkerAgain();
        const secondRun = await nextSweepResult();
        const allReviews = await reviewedGaps(3);

        await apiTest.step(
          'the second run skips the 2 gaps under review and starts the third',
          async () => {
            expect(secondRun).toMatchObject({ pending: 1, started: 1, in_flight: 2 });
          }
        );

        await apiTest.step('each pending gap has exactly one review', async () => {
          expect(allReviews.map(({ gap }) => gap)).toStrictEqual([oldest, older, newest].sort());
        });

        await apiTest.step('each review opens one proposal, its entry proposal', async () => {
          expect(await proposalTitles(allReviews.map(({ id }) => id))).toStrictEqual(
            Array(3).fill([COVERAGE_ENTRY_PROPOSAL_TITLE])
          );
        });
      }
    );
  }
);
