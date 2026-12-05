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
  ALERT_ANALYSIS_WORKFLOW_ID,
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
  SEEDED_INVESTIGATION_ATTACHMENT_DESCRIPTION,
  SEEDED_INVESTIGATION_ENTITIES,
  SEEDED_INVESTIGATION_EVENT_COUNT,
  SEEDED_INVESTIGATION_NOTE,
  SEEDED_INVESTIGATION_SUMMARY,
  seedAlerts,
  seedBatchRun,
  seedClassifyRun,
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
const CLASSIFY_ID = randomUUID();
const PROPOSAL_ID = randomUUID();
const REVIEW_ID = randomUUID();
const CREATION_ID = randomUUID();

const FP_ALERT_1 = `fp-1-${RUN}`;
const FP_ALERT_2 = `fp-2-${RUN}`;
const BELOW_FLOOR_ALERT = `below-floor-${RUN}`;
const TP_ALERT = `tp-${RUN}`;

// Alerts no run lists, one per reason `GET trails/alert/{id}` gives for an alert it finds no run
// for. The summary tiles count the verdict and failed tags of the last 24 hours, so the failed
// ones are dated outside that range and the counts the summary test asserts stay exact.
const UNTAGGED_ALERT = `untagged-${RUN}`;
const NOT_A_CLAIM_ALERT = `not-a-claim-${RUN}`;
const PENDING_ALERT = `pending-${RUN}`;
const FAILED_ALERT = `failed-${RUN}`;
const PENDING_AND_FAILED_ALERT = `pending-and-failed-${RUN}`;
const NO_TIMESTAMP_ALERT = `no-timestamp-${RUN}`;
const OUTSIDE_SUMMARY_RANGE = new Date(RUN - 3 * 24 * 60 * 60 * 1000).toISOString();

const FP_HOST = 'gke-prod-cluster-billing-api-7f3a';
const FP_COMMAND_LINE = '/bin/sh -c cat /healthz';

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
      {
        id: FP_ALERT_1,
        ruleName: RULE_NAME,
        tags: ['az:false_positive', ...proposalTags],
        fields: { 'host.name': FP_HOST, 'process.command_line': FP_COMMAND_LINE },
      },
      { id: FP_ALERT_2, ruleName: RULE_NAME, tags: ['az:false_positive', ...proposalTags] },
      { id: BELOW_FLOOR_ALERT, ruleName: RULE_NAME, tags: ['az:inconclusive', 'az:model_fp'] },
      { id: TP_ALERT, ruleName: RULE_NAME, tags: ['az:true_positive'] },
      { id: UNTAGGED_ALERT, ruleName: RULE_NAME, tags: ['scout-user-tag'] },
      { id: NOT_A_CLAIM_ALERT, ruleName: RULE_NAME, tags: ['az:model_fp'] },
      { id: PENDING_ALERT, ruleName: RULE_NAME, tags: ['az:triage_pending'] },
      {
        id: FAILED_ALERT,
        ruleName: RULE_NAME,
        tags: ['az:triage_failed'],
        timestamp: OUTSIDE_SUMMARY_RANGE,
      },
      {
        id: PENDING_AND_FAILED_ALERT,
        ruleName: RULE_NAME,
        tags: ['az:triage_failed', 'az:triage_pending'],
        timestamp: OUTSIDE_SUMMARY_RANGE,
      },
      { id: NO_TIMESTAMP_ALERT, ruleName: RULE_NAME, tags: ['az:triage_pending'], timestamp: null },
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
      classifyExecutionId: CLASSIFY_ID,
    });
    await seedClassifyRun(esClient, {
      spaceId: SPACE,
      executionId: CLASSIFY_ID,
      workflowUid: await workflowUid(ALERT_ANALYSIS_WORKFLOW_ID),
      ruleId: RULE_ID,
      ruleName: RULE_NAME,
      alertIds: [FP_ALERT_1, FP_ALERT_2, BELOW_FLOOR_ALERT, TP_ALERT],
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

      const [candidate] = decisions.filter(
        ({ details }) => details.outcome === 'proposal_candidate'
      );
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
    'GET trails/batch/{id} carries what the Investigation conversation recorded: summary, update time, entities and activity',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, buildTrailBatchUrl(BATCH_ID));
      const trail = asTrail(response.body as TrailResolution);

      const [investigation] = nodesOfType(trail, 'investigation');
      const { details } = investigation;
      expect(details.summary).toBe(SEEDED_INVESTIGATION_SUMMARY);
      expect(Number.isNaN(Date.parse(details.updatedAt ?? ''))).toBe(false);
      expect(new Date(details.updatedAt ?? '').toISOString()).toBe(details.updatedAt);
      expect(details.detailsUnavailableReason).toBeUndefined();

      // The affected entities come from the current version of the hidden impact attachment.
      expect(details.entities).toStrictEqual(SEEDED_INVESTIGATION_ENTITIES);

      // The note and the visible attachment are the events a trail counts; the creation event is not.
      expect(details.activity?.eventCount).toBeGreaterThanOrEqual(SEEDED_INVESTIGATION_EVENT_COUNT);
      const events = details.activity?.events ?? [];
      expect(events.map(({ kind }) => kind)).toStrictEqual(
        expect.arrayContaining(['message', 'attachment'])
      );
      // The author is whoever ran the workflow (the step ignores `author_name` for a person).
      const note = events.find(({ kind }) => kind === 'message');
      expect(note?.text).toBe(SEEDED_INVESTIGATION_NOTE);
      expect(note?.author?.length).toBeGreaterThan(0);
      expect(events.find(({ kind }) => kind === 'attachment')).toMatchObject({
        attachmentType: 'text',
        text: SEEDED_INVESTIGATION_ATTACHMENT_DESCRIPTION,
      });
      for (const { time } of events) {
        expect(new Date(time).toISOString()).toBe(time);
      }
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
    'GET trails/batch/{id} draws the evidence the classifier was given as a note tied to the batch',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, buildTrailBatchUrl(BATCH_ID));
      const trail = asTrail(response.body as TrailResolution);

      const evidenceNodes = nodesOfType(trail, 'evidence');
      expect(evidenceNodes).toHaveLength(1);
      const [evidence] = evidenceNodes;
      expect(evidence.status).toBe('completed');
      expect(evidence.details).toMatchObject({
        rule: { name: RULE_NAME, severity: 'high', type: 'query' },
        prevalence: {
          totalAlerts: 4,
          uniqueSources: 1,
          uniqueActors: 1,
          topSources: [{ name: FP_HOST, alerts: 4 }],
        },
        noise: { totalAlerts: 4, uniqueSources: 1, uniqueActors: 1 },
        closeHistory: { totalClosed: 0, falsePositives: 0 },
        alertCount: 4,
      });
      expect(evidence.details.entities?.map(({ type }) => type)).toStrictEqual(['host', 'user']);

      // One entry per alert, in the batch's order, with what the run found related to it and the
      // curated fields of the alert document (an alert without them has none).
      expect(evidence.details.alerts).toHaveLength(4);
      const alertEvidence = new Map(
        evidence.details.alerts.map((alert) => [alert.alertId, alert] as const)
      );
      expect([...alertEvidence.keys()].sort()).toStrictEqual(
        [FP_ALERT_1, FP_ALERT_2, BELOW_FLOOR_ALERT, TP_ALERT].sort()
      );
      expect(alertEvidence.get(FP_ALERT_1)).toMatchObject({ relatedCount: 3 });
      expect(alertEvidence.get(FP_ALERT_1)?.fields).toStrictEqual(
        expect.arrayContaining([
          { key: 'host_name', value: FP_HOST },
          { key: 'process_command_line', value: FP_COMMAND_LINE },
        ])
      );
      expect(alertEvidence.get(FP_ALERT_2)?.fields).toStrictEqual([]);

      // The note hangs off the batch by one `context` edge and has no connector node of its own;
      // every classification comes from the batch.
      const [batch] = nodesOfType(trail, 'triage_batch');
      const contextEdges = trail.edges.filter(({ kind }) => kind === 'context');
      expect(contextEdges).toStrictEqual([
        expect.objectContaining({ source: batch.id, target: evidence.id, state: 'completed' }),
      ]);
      const connectors = nodesOfType(trail, 'connector').map(({ details }) => details);
      expect(
        connectors.some(({ sourceId, targetId }) => [sourceId, targetId].includes(evidence.id))
      ).toBe(false);
      const classifiedFrom = connectors
        .filter(({ linkKind }) => linkKind === 'classified_as')
        .map(({ sourceId }) => sourceId);
      expect(classifiedFrom.length).toBeGreaterThan(0);
      expect(new Set(classifiedFrom)).toStrictEqual(new Set([batch.id]));
    }
  );

  apiTest(
    'GET trails/alert/{id} finds the run that triaged the alert and focuses it',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(
        apiClient,
        headers,
        SPACE,
        buildTrailAlertUrl(FP_ALERT_1)
      );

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
    'GET trails/alert/{id} for an alert without an az tag returns kind unavailable not_triaged',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(
        apiClient,
        headers,
        SPACE,
        buildTrailAlertUrl(UNTAGGED_ALERT)
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailResolution).toStrictEqual({
        kind: 'unavailable',
        reason: 'not_triaged',
      });
    }
  );

  apiTest(
    'GET trails/alert/{id} for an az tagged alert that is not a triage claim and that no run lists returns not_found',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(
        apiClient,
        headers,
        SPACE,
        buildTrailAlertUrl(NOT_A_CLAIM_ALERT)
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailResolution).toStrictEqual({
        kind: 'unavailable',
        reason: 'not_found',
      });
    }
  );

  apiTest(
    'GET trails/alert/{id} for a claimed alert that no run lists returns pending',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(
        apiClient,
        headers,
        SPACE,
        buildTrailAlertUrl(PENDING_ALERT)
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailResolution).toStrictEqual({
        kind: 'unavailable',
        reason: 'pending',
      });
    }
  );

  apiTest(
    'GET trails/alert/{id} for a failed alert that no run lists returns failed',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(
        apiClient,
        headers,
        SPACE,
        buildTrailAlertUrl(FAILED_ALERT)
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailResolution).toStrictEqual({
        kind: 'unavailable',
        reason: 'failed',
      });
    }
  );

  apiTest(
    'GET trails/alert/{id} for an alert with both the pending and the failed tag returns pending',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(
        apiClient,
        headers,
        SPACE,
        buildTrailAlertUrl(PENDING_AND_FAILED_ALERT)
      );

      // A claim is newer than any failure, so the pending tag wins over the failed one.
      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailResolution).toStrictEqual({
        kind: 'unavailable',
        reason: 'pending',
      });
    }
  );

  apiTest(
    'GET trails/alert/{id} for an az tagged alert without a timestamp answers from its tags',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(
        apiClient,
        headers,
        SPACE,
        buildTrailAlertUrl(NO_TIMESTAMP_ALERT)
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailResolution).toStrictEqual({
        kind: 'unavailable',
        reason: 'pending',
      });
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
      const response = await getTrailRoute(
        apiClient,
        headers,
        SPACE,
        ALERTZERO_TRAILS_SUMMARY_URL,
        {
          range: '24h',
        }
      );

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
