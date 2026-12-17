/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { ALERTZERO_TRAILS_URL, type TrailListResponse } from '@kbn/alertzero-common';
import { expect } from '@kbn/scout-security/api';
import {
  apiTest,
  asRole,
  BATCH_WORKFLOW_ID,
  deleteAlertsIndex,
  deleteSpaceRuns,
  enableAlertZeroInSpace,
  getTrailRoute,
  readWorkflowUid,
  runCleanupSteps,
  SECURITY_READ_ONLY_ROLE,
  seedAlerts,
  seedBatchRun,
  TRAILS_FULL_READER_ROLE,
  withHuntHeaders,
  type ClassifyVerdictSeed,
} from '../fixtures';

const RUN = Date.now();
// A space of its own: the four runs below are the only ones in it, so every count is exact
// whatever other suites left behind.
const SPACE = `trails-verdict-${RUN}`;
const RULE_A_ID = `rule-a-${RUN}`;
const RULE_A_NAME = 'gcp processes';
const RULE_B_ID = `rule-b-${RUN}`;
const RULE_B_NAME = 'aws console logins';

const MIXED_RUN = randomUUID();
const FP_RUN = randomUUID();
const INCONCLUSIVE_RUN = randomUUID();
const NO_OUTPUT_RUN = randomUUID();

const TP_ALERT = `tp-${RUN}`;
const MIXED_FP_ALERT = `mixed-fp-${RUN}`;
const FP_ALERT = `fp-${RUN}`;
const INCONCLUSIVE_ALERT = `inconclusive-${RUN}`;
const NO_OUTPUT_ALERT = `no-output-${RUN}`;

const MINUTE_MS = 60 * 1000;
/** The runs start in the last minutes, oldest first, so the list order is known. */
const startedMinutesAgo = (minutes: number): string =>
  new Date(RUN - minutes * MINUTE_MS).toISOString();

const verdict = (
  alertId: string,
  classification: ClassifyVerdictSeed['classification']
): ClassifyVerdictSeed => ({
  alertId,
  classification,
  confidenceScore: 0.9,
  rationale: `${classification} for ${alertId}`,
  contributingFactors: ['seeded'],
});

const batchIds = (response: TrailListResponse): string[] =>
  response.items.map(({ batchExecutionId }) => batchExecutionId);

/**
 * The verdict filter of the trails list against a live Kibana and Elasticsearch, over four runs:
 * a mixed run (a true positive and a false positive), a false positive run, a run with only an
 * inconclusive alert and a failed run without a classification output. The mixed run is in the true
 * positive and the false positive group, the other two are in the other group.
 */
// Local stack only: the suite writes to system indexes, as the resolved trail suite does.
apiTest.describe('AlertZero trails - verdict filter', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.beforeAll(async ({ apiServices, samlAuth, apiClient, esClient }) => {
    await apiServices.spaces.create({ id: SPACE, name: SPACE });
    await apiServices.spaces.setSolutionView({ id: SPACE, solution: 'security' });
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    const adminHeaders = withHuntHeaders(cookieHeader);
    await enableAlertZeroInSpace({ apiClient, headers: adminHeaders, spaceId: SPACE });

    await seedAlerts(esClient, SPACE, [
      {
        id: TP_ALERT,
        ruleName: RULE_A_NAME,
        tags: ['az:true_positive'],
        fields: { 'kibana.alert.rule.uuid': RULE_A_ID },
      },
      {
        id: MIXED_FP_ALERT,
        ruleName: RULE_A_NAME,
        tags: ['az:false_positive'],
        fields: { 'kibana.alert.rule.uuid': RULE_A_ID },
      },
      {
        id: FP_ALERT,
        ruleName: RULE_B_NAME,
        tags: ['az:false_positive'],
        fields: { 'kibana.alert.rule.uuid': RULE_B_ID },
      },
      {
        id: INCONCLUSIVE_ALERT,
        ruleName: RULE_B_NAME,
        tags: ['az:inconclusive'],
        fields: { 'kibana.alert.rule.uuid': RULE_B_ID },
      },
      { id: NO_OUTPUT_ALERT, ruleName: RULE_B_NAME, tags: ['az:triage_failed'] },
    ]);

    const workflowUid = await readWorkflowUid({
      apiClient,
      headers: adminHeaders,
      spaceId: SPACE,
      workflowId: BATCH_WORKFLOW_ID,
    });
    const batch = {
      spaceId: SPACE,
      workflowUid,
      autonomy: 'manual',
      confidenceFloor: 0.5,
    };
    await seedBatchRun(esClient, {
      ...batch,
      executionId: MIXED_RUN,
      ruleId: RULE_A_ID,
      ruleName: RULE_A_NAME,
      verdicts: [verdict(TP_ALERT, 'true_positive'), verdict(MIXED_FP_ALERT, 'false_positive')],
      startedAt: startedMinutesAgo(4),
    });
    await seedBatchRun(esClient, {
      ...batch,
      executionId: FP_RUN,
      ruleId: RULE_B_ID,
      ruleName: RULE_B_NAME,
      verdicts: [verdict(FP_ALERT, 'false_positive')],
      startedAt: startedMinutesAgo(3),
    });
    await seedBatchRun(esClient, {
      ...batch,
      executionId: INCONCLUSIVE_RUN,
      ruleId: RULE_B_ID,
      ruleName: RULE_B_NAME,
      verdicts: [verdict(INCONCLUSIVE_ALERT, 'inconclusive')],
      startedAt: startedMinutesAgo(2),
    });
    await seedBatchRun(esClient, {
      ...batch,
      executionId: NO_OUTPUT_RUN,
      ruleId: RULE_B_ID,
      ruleName: RULE_B_NAME,
      verdicts: [verdict(NO_OUTPUT_ALERT, 'inconclusive')],
      startedAt: startedMinutesAgo(1),
      status: 'failed',
      withoutClassifyOutput: true,
    });
  });

  apiTest.afterAll(async ({ apiServices, esClient }) => {
    await runCleanupSteps([
      { name: 'delete the runs of the space', run: () => deleteSpaceRuns(esClient, SPACE) },
      { name: 'delete the alerts index', run: () => deleteAlertsIndex(esClient, SPACE) },
      { name: `delete space ${SPACE}`, run: () => apiServices.spaces.delete(SPACE) },
    ]);
  });

  apiTest(
    'GET trails?verdict=true_positive lists the mixed run with the number of runs per group',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL, {
        verdict: 'true_positive',
      });

      expect(response).toHaveStatusCode(200);
      const body = response.body as TrailListResponse;
      expect(batchIds(body)).toStrictEqual([MIXED_RUN]);
      expect(body.total).toBe(1);
      expect(body.verdictTotals).toStrictEqual({ true_positive: 1, false_positive: 2, other: 2 });
      expect(body.truncated).toBe(false);
      expect(body.items[0]).toMatchObject({
        batchExecutionId: MIXED_RUN,
        workflowId: BATCH_WORKFLOW_ID,
        ruleId: RULE_A_ID,
        ruleName: RULE_A_NAME,
        alertCount: 2,
        verdictCounts: { true_positive: 1, false_positive: 1, inconclusive: 0 },
      });
    }
  );

  apiTest(
    'GET trails?verdict=false_positive lists the false positive runs, newest first, the mixed run included',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL, {
        verdict: 'false_positive',
      });

      expect(response).toHaveStatusCode(200);
      const body = response.body as TrailListResponse;
      expect(batchIds(body)).toStrictEqual([FP_RUN, MIXED_RUN]);
      expect(body.total).toBe(2);
      expect(body.verdictTotals).toStrictEqual({ true_positive: 1, false_positive: 2, other: 2 });
      expect(body.items[0]).toMatchObject({
        batchExecutionId: FP_RUN,
        workflowId: BATCH_WORKFLOW_ID,
        ruleId: RULE_B_ID,
        ruleName: RULE_B_NAME,
      });
    }
  );

  apiTest(
    'GET trails?verdict=other lists the inconclusive run and the run without a classification output',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL, {
        verdict: 'other',
      });

      expect(response).toHaveStatusCode(200);
      const body = response.body as TrailListResponse;
      expect(batchIds(body)).toStrictEqual([NO_OUTPUT_RUN, INCONCLUSIVE_RUN]);
      expect(body.total).toBe(2);
      expect(body.verdictTotals).toStrictEqual({ true_positive: 1, false_positive: 2, other: 2 });
      const [noOutput, inconclusive] = body.items;
      expect(noOutput).toMatchObject({
        batchExecutionId: NO_OUTPUT_RUN,
        workflowId: BATCH_WORKFLOW_ID,
        status: 'failed',
      });
      expect(noOutput.alertCount).toBeUndefined();
      expect(noOutput.verdictCounts).toBeUndefined();
      expect(noOutput.ruleId).toBeUndefined();
      expect(inconclusive).toMatchObject({
        batchExecutionId: INCONCLUSIVE_RUN,
        ruleId: RULE_B_ID,
        alertCount: 1,
        verdictCounts: { true_positive: 0, false_positive: 0, inconclusive: 1 },
      });
    }
  );

  apiTest(
    'GET trails?verdict= pages within the group and a page beyond the end is empty with the group total',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const second = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL, {
        verdict: 'false_positive',
        page: 2,
        perPage: 1,
      });
      const beyond = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL, {
        verdict: 'other',
        page: 9,
        perPage: 10,
      });

      expect(second).toHaveStatusCode(200);
      expect(batchIds(second.body as TrailListResponse)).toStrictEqual([MIXED_RUN]);
      expect((second.body as TrailListResponse).total).toBe(2);
      expect(beyond).toHaveStatusCode(200);
      expect(beyond.body as TrailListResponse).toStrictEqual({
        items: [],
        total: 2,
        page: 9,
        perPage: 10,
        verdictTotals: { true_positive: 1, false_positive: 2, other: 2 },
        truncated: false,
      });
    }
  );

  apiTest('GET trails?verdict=bogus is a 400', async ({ apiClient, samlAuth }) => {
    const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
    const response = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL, {
      verdict: 'bogus',
    });

    expect(response).toHaveStatusCode(400);
    expect((response.body as { message?: string }).message).toContain('[request query.verdict]');
  });

  apiTest(
    'GET trails without a verdict still lists every run, with the new row fields and no group totals',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, TRAILS_FULL_READER_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL);

      expect(response).toHaveStatusCode(200);
      const body = response.body as TrailListResponse;
      expect(batchIds(body)).toStrictEqual([NO_OUTPUT_RUN, INCONCLUSIVE_RUN, FP_RUN, MIXED_RUN]);
      expect(body.total).toBe(4);
      // Neither the group totals nor the truncated flag: the unfiltered response keeps its shape.
      expect(Object.keys(body).sort()).toStrictEqual(['items', 'page', 'perPage', 'total']);
      for (const item of body.items) expect(item.workflowId).toBe(BATCH_WORKFLOW_ID);
    }
  );

  apiTest(
    'GET trails?verdict= without the alertzero read privilege is a 403',
    async ({ apiClient, samlAuth }) => {
      const headers = await asRole(samlAuth, SECURITY_READ_ONLY_ROLE);
      const response = await getTrailRoute(apiClient, headers, SPACE, ALERTZERO_TRAILS_URL, {
        verdict: 'other',
      });

      expect(response).toHaveStatusCode(403);
      expect((response.body as { message?: string }).message).toContain('alertzero_read');
    }
  );
});
