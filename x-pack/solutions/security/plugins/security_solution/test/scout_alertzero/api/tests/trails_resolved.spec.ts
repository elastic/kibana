/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import {
  ALERTZERO_TRAILS_SUMMARY_URL,
  ALERTZERO_TRAILS_URL,
  buildTrailAlertUrl,
  buildTrailBatchUrl,
  type Trail,
  type TrailListResponse,
  type TrailNode,
  type TrailResolution,
  type TrailSummary,
} from '@kbn/alertzero-common';
import { expect } from '@kbn/scout-security/api';
import {
  apiTest,
  asRole,
  BATCH_WORKFLOW_ID,
  CLOSE_ALERTS_ACTION_WORKFLOW_ID,
  CREATE_PROPOSAL_WORKFLOW_ID,
  createInvestigation,
  deleteAlertsIndex,
  deleteProposals,
  deleteSpaceRuns,
  enableAlertZeroInSpace,
  ensureProposalsIndex,
  getTrailRoute,
  readWorkflowUid,
  REVIEW_WORKFLOW_ID,
  runCleanupSteps,
  seedAlerts,
  seedBatchRun,
  seedPendingProposal,
  TRAILS_FULL_READER_ROLE,
  withHuntHeaders,
  type ClassifyVerdictSeed,
} from '../fixtures';

const RUN = Date.now();
// A space of its own: the runs, alerts and proposal below are the only ones in it, so every
// count is exact whatever other suites left behind.
const SPACE = `trails-resolved-${RUN}`;
const RULE_ID = `rule-${RUN}`;
const RULE_NAME = 'gcp processes';
const FLOOR = 0.5;

const BATCH_ID = randomUUID();
const PROPOSAL_ID = randomUUID();
const REVIEW_ID = randomUUID();
const CREATION_ID = randomUUID();

const FP_ALERT_1 = `fp-1-${RUN}`;
const FP_ALERT_2 = `fp-2-${RUN}`;
const BELOW_FLOOR_ALERT = `below-floor-${RUN}`;
const TP_ALERT = `tp-${RUN}`;

const FP_RATIONALE = 'The liveness-probe account checks the health endpoint.';

const verdicts = (): ClassifyVerdictSeed[] => [
  {
    alertId: FP_ALERT_1,
    classification: 'false_positive',
    confidenceScore: 0.92,
    rationale: FP_RATIONALE,
    contributingFactors: ['liveness-probe service account', 'routine health read'],
  },
  {
    alertId: FP_ALERT_2,
    classification: 'false_positive',
    confidenceScore: 0.95,
    rationale: FP_RATIONALE,
    contributingFactors: ['liveness-probe service account'],
  },
  {
    alertId: BELOW_FLOOR_ALERT,
    classification: 'false_positive',
    confidenceScore: 0.4,
    rationale: 'Looks routine, but the evidence is thin.',
    contributingFactors: ['single occurrence'],
  },
  {
    alertId: TP_ALERT,
    classification: 'true_positive',
    confidenceScore: 0.88,
    rationale: 'A shell spawned from an unexpected parent.',
    contributingFactors: ['unexpected parent process'],
  },
];

const nodesOfType = <T extends TrailNode['type']>(
  { nodes }: Trail,
  type: T
): Array<Extract<TrailNode, { type: T }>> =>
  nodes.filter((node): node is Extract<TrailNode, { type: T }> => node.type === type);

const asTrail = (resolution: TrailResolution): Trail => {
  if (resolution.kind !== 'trail') {
    throw new Error(`Expected a trail, got an unavailable result: ${resolution.reason}`);
  }
  return resolution.trail;
};

/**
 * The trail routes against a batch run that has everything a trail reads: a real Investigation
 * conversation, a pending proposal with its review and creator runs, tagged alerts, and the batch
 * run with its classification. Three groups come out of it: false positives with a proposal, a
 * false positive below the floor, and a true positive. See `fixtures/trail_seed.ts` for what is
 * real and what is written by hand.
 */
// Local stack only: the suite writes to system indexes and relies on the plugins this config set
// turns on, as the proposals plugin's own Scout suite does.
apiTest.describe('AlertZero trails - resolved trail', { tag: ['@local-stateful-classic'] }, () => {
  let conversationId: string;
  let investigationWorkflowId: string;

  apiTest.beforeAll(async ({ apiServices, samlAuth, apiClient, kbnClient, esClient }) => {
    await apiServices.spaces.create({ id: SPACE, name: SPACE });
    await apiServices.spaces.setSolutionView({ id: SPACE, solution: 'security' });
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    const adminHeaders = withHuntHeaders(cookieHeader);
    await enableAlertZeroInSpace({ apiClient, headers: adminHeaders, spaceId: SPACE });

    const investigation = await createInvestigation({
      kbnClient,
      apiClient,
      headers: adminHeaders,
      spaceId: SPACE,
    });
    conversationId = investigation.conversationId;
    investigationWorkflowId = investigation.workflowId;

    const proposalTags = [
      `az:triage_investigation:${conversationId}`,
      `az:proposal:${PROPOSAL_ID}`,
    ];
    await seedAlerts(esClient, SPACE, [
      { id: FP_ALERT_1, ruleName: RULE_NAME, tags: ['az:false_positive', ...proposalTags] },
      { id: FP_ALERT_2, ruleName: RULE_NAME, tags: ['az:false_positive', ...proposalTags] },
      { id: BELOW_FLOOR_ALERT, ruleName: RULE_NAME, tags: ['az:inconclusive', 'az:model_fp'] },
      { id: TP_ALERT, ruleName: RULE_NAME, tags: ['az:true_positive'] },
    ]);
    const workflowUid = (workflowId: string) =>
      readWorkflowUid({ apiClient, headers: adminHeaders, spaceId: SPACE, workflowId });
    await seedBatchRun(esClient, {
      spaceId: SPACE,
      executionId: BATCH_ID,
      workflowUid: await workflowUid(BATCH_WORKFLOW_ID),
      ruleId: RULE_ID,
      ruleName: RULE_NAME,
      autonomy: 'manual',
      confidenceFloor: FLOOR,
      verdicts: verdicts(),
    });
    await ensureProposalsIndex(esClient);
    await seedPendingProposal(esClient, {
      spaceId: SPACE,
      reviewWorkflowUid: await workflowUid(REVIEW_WORKFLOW_ID),
      creationWorkflowUid: await workflowUid(CREATE_PROPOSAL_WORKFLOW_ID),
      proposalId: PROPOSAL_ID,
      conversationId,
      alertIds: [FP_ALERT_1, FP_ALERT_2],
      reviewExecutionId: REVIEW_ID,
      creationExecutionId: CREATION_ID,
    });
  });

  apiTest.afterAll(async ({ apiServices, esClient, kbnClient }) => {
    await runCleanupSteps([
      { name: 'delete the proposals', run: () => deleteProposals(esClient, [PROPOSAL_ID]) },
      { name: 'delete the runs of the space', run: () => deleteSpaceRuns(esClient, SPACE) },
      { name: 'delete the alerts index', run: () => deleteAlertsIndex(esClient, SPACE) },
      {
        name: 'delete the investigation',
        run: () =>
          kbnClient.request({
            method: 'DELETE',
            path: `/s/${SPACE}/api/agent_builder/conversations/${conversationId}`,
            headers: { 'elastic-api-version': '2023-10-31' },
            ignoreErrors: [404],
          }),
      },
      {
        name: 'delete the investigation workflow',
        run: () =>
          kbnClient.request({
            method: 'DELETE',
            path: `/s/${SPACE}/api/workflows/workflow/${investigationWorkflowId}`,
            ignoreErrors: [404],
          }),
      },
      { name: `delete space ${SPACE}`, run: () => apiServices.spaces.delete(SPACE) },
    ]);
  });

  apiTest(
    'GET trails/batch/{id} resolves the run into its three groups',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, buildTrailBatchUrl(BATCH_ID));

      expect(response).toHaveStatusCode(200);
      const trail = asTrail(response.body as TrailResolution);
      expect(trail.batchExecutionId).toBe(BATCH_ID);

      const [rule] = nodesOfType(trail, 'detection_rule');
      expect(rule.details).toStrictEqual({ ruleId: RULE_ID, ruleName: RULE_NAME, alertCount: 4 });

      const [batch] = nodesOfType(trail, 'triage_batch');
      expect(batch).toMatchObject({
        status: 'completed',
        details: { executionId: BATCH_ID, confidenceFloor: FLOOR, autonomy: 'manual' },
      });

      // One decision per group, each with the outcome the group's alerts reached.
      const decisions = nodesOfType(trail, 'triage_decision');
      expect(
        decisions.map(({ details: { outcome, alertCount } }) => ({ outcome, alertCount }))
      ).toStrictEqual(
        expect.arrayContaining([
          { outcome: 'proposal_candidate', alertCount: 2 },
          { outcome: 'below_floor', alertCount: 1 },
          { outcome: 'not_a_false_positive', alertCount: 1 },
        ])
      );
      expect(decisions).toHaveLength(3);

      const [candidate] = decisions.filter(({ details }) => details.outcome === 'proposal_candidate');
      expect(candidate.details).toMatchObject({
        confidenceFloor: FLOOR,
        confidenceMin: 0.92,
        proposalId: PROPOSAL_ID,
      });
      expect(candidate.details.alerts.map(({ id }) => id).sort()).toStrictEqual(
        [FP_ALERT_1, FP_ALERT_2].sort()
      );
    }
  );

  apiTest(
    'GET trails/batch/{id} follows the proposal group to its Investigation, proposal and review',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, buildTrailBatchUrl(BATCH_ID));
      const trail = asTrail(response.body as TrailResolution);

      // The Investigation is the real conversation, read as the caller.
      const [investigation] = nodesOfType(trail, 'investigation');
      expect(investigation).toMatchObject({
        status: 'completed',
        details: { conversationId, alertCount: 2, investigationStatus: 'open' },
      });

      const [proposal] = nodesOfType(trail, 'proposal');
      expect(proposal).toMatchObject({
        status: 'in_progress',
        details: {
          proposalId: PROPOSAL_ID,
          rootProposalId: PROPOSAL_ID,
          proposalStatus: 'pending',
          category: 'investigate',
          confidence: 'high',
          actionWorkflowId: CLOSE_ALERTS_ACTION_WORKFLOW_ID,
        },
      });

      // The run that created the proposal is the review run's parent.
      const [creation] = nodesOfType(trail, 'proposal_creation');
      expect(creation).toMatchObject({
        status: 'in_progress',
        details: {
          executionId: CREATION_ID,
          workflowId: CREATE_PROPOSAL_WORKFLOW_ID,
          executionStatus: 'waiting_for_child',
        },
      });
      const [review] = nodesOfType(trail, 'review');
      expect(review).toMatchObject({
        status: 'in_progress',
        details: {
          executionId: REVIEW_ID,
          workflowId: REVIEW_WORKFLOW_ID,
          executionStatus: 'waiting_for_input',
        },
      });

      // No outcome while the decision is awaited; the groups without a proposal have theirs.
      const outcomes = nodesOfType(trail, 'outcome').map(({ details }) => details.outcome);
      expect(outcomes).not.toContain('awaiting_decision');
    }
  );

  apiTest(
    'GET trails/batch/{id} returns a graph whose links all join nodes it contains',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, buildTrailBatchUrl(BATCH_ID));
      const trail = asTrail(response.body as TrailResolution);

      const nodeIds = new Set(trail.nodes.map(({ id }) => id));
      expect(nodeIds.size).toBe(trail.nodes.length);
      for (const { source, target } of trail.edges) {
        expect(nodeIds.has(source)).toBe(true);
        expect(nodeIds.has(target)).toBe(true);
      }
      // Every link is drawn through a connector node.
      for (const node of trail.nodes.filter(({ type }) => type === 'connector')) {
        const incoming = trail.edges.filter(({ target }) => target === node.id);
        const outgoing = trail.edges.filter(({ source }) => source === node.id);
        expect([incoming.length, outgoing.length]).toStrictEqual([1, 1]);
      }
    }
  );

  apiTest(
    'GET trails/alert/{id} finds the run that triaged the alert and focuses it',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, buildTrailAlertUrl(FP_ALERT_1));

      expect(response).toHaveStatusCode(200);
      const trail = asTrail(response.body as TrailResolution);
      expect(trail.batchExecutionId).toBe(BATCH_ID);
      expect(trail.focusAlertId).toBe(FP_ALERT_1);

      const focused = nodesOfType(trail, 'classification').flatMap(({ details }) =>
        details.alerts.filter(({ isFocus }) => isFocus).map(({ id }) => id)
      );
      expect(focused).toStrictEqual([FP_ALERT_1]);
    }
  );

  apiTest(
    'GET trails lists the run with its alert and verdict counts',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL);

      expect(response).toHaveStatusCode(200);
      const { items, total } = response.body as TrailListResponse;
      expect(total).toBe(1);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        batchExecutionId: BATCH_ID,
        status: 'completed',
        ruleName: RULE_NAME,
        alertCount: 4,
        verdictCounts: { true_positive: 1, false_positive: 3, inconclusive: 0 },
      });
    }
  );

  apiTest(
    'GET trails/summary counts the alerts by the outcome their tags record',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_SUMMARY_URL, {
        range: '24h',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailSummary).toMatchObject({
        truePositive: 1,
        falsePositive: 2,
        inconclusive: 1,
        failed: 0,
      });
    }
  );
});
