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
import { deleteSpaceAlertsIndex, enableAlertZeroInSpace, runCleanupSteps } from '../helpers';
import type { PollHook, SpaceArgs, WorkerId } from './api';
import { cancelReviews } from './executions';
import { driveReview, type GateDecision, type ReviewGate } from './drive_review';
import { createWorkerServiceAccount, deleteServiceAccount, setWorker } from './setup';

/** Budget of each wait for the review: its start, its investigation, each decision and its end. */
export const STEP_TIMEOUT_MS = 180_000;

export const RUN = Date.now();

export interface ReviewCaseFixtures {
  apiClient: ApiClientFixture;
  apiServices: ApiServicesFixture;
  esClient: EsClient;
  samlAuth: SamlAuth;
  log: ToolingLog;
}

export interface CleanupStep {
  name: string;
  run: () => Promise<unknown>;
}

/**
 * The worker's autonomy and the analyst's decision at each gate the review opens, in order.
 * Manual mode opens an entry gate before the review's first model call, which ends the review
 * when dismissed. Assisted mode skips it.
 */
export interface ReviewScenario {
  autonomy: 'manual' | 'assisted';
  decisions: readonly GateDecision[];
}

export interface WorkerReviewCase<TSeeded> {
  /** Unique per case, so cases do not share a space. */
  spaceId: string;
  /** Provisions the space and reads the review. The proposals are decided as an analyst. */
  adminHeaders: Record<string, string>;
  workerId: WorkerId;
  /** The review workflow the worker starts. */
  reviewWorkflowId: string;
  /** Workflows the review starts, cancelled with it. */
  childWorkflowIds?: readonly string[];
  /** The title the review gives its entry proposal, which the other proposals do not have. */
  entryProposalTitle: string;
  scenario: ReviewScenario;
  /** Budget of each decision, which waits for the proposal to exist. Defaults to a step. */
  decisionTimeoutMs?: number;
  /** Seeds what the worker finds in the space. */
  seed: (space: SpaceArgs) => Promise<TSeeded>;
  /** Points the space at a model, and returns what stops it. */
  setUpModel: (space: SpaceArgs, seeded: TSeeded) => Promise<(() => void) | undefined>;
  /**
   * Removes what `seed` and the review created in the space. Runs before the space is deleted,
   * and also when seeding failed, so it works from names chosen before seeding.
   */
  cleanUpSteps: (space: SpaceArgs) => CleanupStep[];
  /** Runs before each poll of every wait. */
  onPoll?: PollHook;
  /** Runs once the proposal at `gate` exists, before it is decided. */
  beforeDecision?: (gate: ReviewGate) => void | Promise<void>;
  /** Checks the ended review, before its status is asserted. */
  verifyReview?: (review: WorkflowExecutionDto) => void;
}

/**
 * An analyst of one space: full access to it and to its alerts, and nothing else. The review's
 * proposals are listed and decided as this user, so the tests show an analyst can act on them
 * without admin rights.
 */
export const analystRole = (spaceId: string): KibanaRole => ({
  elasticsearch: {
    cluster: [],
    indices: [
      { names: ['.alerts-security.alerts-*'], privileges: ['read', 'write', 'maintenance'] },
    ],
  },
  kibana: [{ base: ['all'], feature: {}, spaces: [spaceId] }],
});

/**
 * Runs a worker end to end in a new space, as a customer does: seeds what the worker finds, enables
 * the worker with its own service account, decides the review's proposals in order as an analyst
 * of the space, and hands the ended review to `check`. Removes everything it created, whatever
 * `check` does.
 */
export const runWorkerReviewCase = async <TSeeded>(
  { apiClient, apiServices, esClient, samlAuth }: ReviewCaseFixtures,
  {
    spaceId,
    adminHeaders,
    workerId,
    reviewWorkflowId,
    childWorkflowIds = [],
    entryProposalTitle,
    scenario: { autonomy, decisions },
    decisionTimeoutMs,
    seed,
    setUpModel,
    cleanUpSteps,
    onPoll,
    beforeDecision,
    verifyReview,
  }: WorkerReviewCase<TSeeded>,
  check: (result: {
    review: WorkflowExecutionDto;
    seeded: TSeeded;
    space: SpaceArgs;
  }) => Promise<void>
): Promise<void> => {
  const space = { apiClient, headers: adminHeaders, spaceId };
  let stopModel: (() => void) | undefined;
  let serviceAccountId: string | undefined;
  const executionIds: string[] = [];

  try {
    await apiServices.spaces.create({ id: spaceId, name: spaceId });
    await enableAlertZeroInSpace(space);
    const seeded = await seed(space);
    stopModel = await setUpModel(space, seeded);
    serviceAccountId = await createWorkerServiceAccount({ ...space, workerId });
    const { cookieHeader } = await samlAuth.asInteractiveUser(analystRole(spaceId));
    const decisionHeaders = {
      ...cookieHeader,
      'kbn-xsrf': 'true',
      'x-elastic-internal-origin': 'kibana',
    };

    // Enabling the worker starts its first run, which finds what was seeded.
    await setWorker({
      ...space,
      workerId,
      enabled: true,
      settings: { serviceAccountId, autonomy },
    });
    const review = await driveReview({
      ...space,
      workflowId: reviewWorkflowId,
      entryProposalTitle,
      decisionHeaders,
      decisions,
      stepTimeoutMs: STEP_TIMEOUT_MS,
      decisionTimeoutMs,
      onPoll,
      beforeDecision,
      onExecutionId: (executionId) => executionIds.push(executionId),
    });

    verifyReview?.(review);
    expect(review.status, JSON.stringify(review.error)).toBe(ExecutionStatus.COMPLETED);
    await check({ review, seeded, space });
  } finally {
    stopModel?.();
    await runCleanupSteps([
      {
        name: 'cancel the reviews',
        run: () => cancelReviews({ ...space, workflowId: reviewWorkflowId, executionIds }),
      },
      ...childWorkflowIds.map((workflowId) => ({
        // A review parked at a gate of a workflow it started waits in that workflow's run.
        name: `cancel the ${workflowId} runs`,
        run: () => cancelReviews({ ...space, workflowId }),
      })),
      {
        name: `disable the ${workerId} worker`,
        run: () => setWorker({ ...space, workerId, enabled: false }),
      },
      ...cleanUpSteps(space),
      {
        name: 'delete the worker service account',
        run: async () => {
          if (serviceAccountId) {
            await deleteServiceAccount({ apiClient, headers: adminHeaders, serviceAccountId });
          }
        },
      },
      { name: `delete space ${spaceId}`, run: () => apiServices.spaces.delete(spaceId) },
      {
        name: 'delete the space alerts indices',
        run: () => deleteSpaceAlertsIndex(esClient, spaceId),
      },
    ]);
  }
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
