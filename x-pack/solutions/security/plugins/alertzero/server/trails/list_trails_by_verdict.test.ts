/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_TRAIL_VERDICT_SCAN, type TrailListResponse } from '@kbn/alertzero-common';
import { ExecutionStatus } from '@kbn/workflows';
import { InvalidStartedAfterError } from '../services/watches/invalid_started_after_error';
import { alertDoc, createFakeTrailDeps } from './__fixtures__/fake_trail_deps';
import type { FakeDepsOptions, FakeExecution } from './__fixtures__/fake_trail_deps';
import { listTrailsByVerdict } from './list_trails_by_verdict';

const BATCH_WORKFLOW_ID = 'system-security-floor-alert-triage-batch';

type Classification = 'true_positive' | 'false_positive' | 'inconclusive';

const classified = (
  verdicts: Array<[alertId: string, classification: Classification]>,
  missingAlertIds: string[] = []
) => ({
  verdicts: verdicts.map(([alertId, classification]) => ({
    alert_id: alertId,
    classification,
    confidence_score: 0.9,
  })),
  missing_alert_ids: missingAlertIds,
});

/** The ISO start of the nth run: a higher number is a newer run. */
const startedAt = (index: number): string =>
  new Date(Date.UTC(2026, 10, 1) + index * 60_000).toISOString();

const setup = (options: FakeDepsOptions = {}) => {
  const fake = createFakeTrailDeps(options);
  const { management, esClient, spaceId, request, logger } = fake.deps;
  return { ...fake, listDeps: { management, esClient, spaceId, request, logger } };
};

const ids = ({ items }: TrailListResponse): string[] =>
  items.map(({ batchExecutionId }) => batchExecutionId);

/** The cases of the group rules, oldest first: one run per way of landing in a group. */
const GROUP_CASES: FakeExecution[] = [
  { id: 'only-tp', classifyOutput: classified([['a1', 'true_positive']]) },
  { id: 'only-fp', classifyOutput: classified([['a2', 'false_positive']]) },
  {
    id: 'mixed',
    classifyOutput: classified([
      ['a3', 'true_positive'],
      ['a4', 'false_positive'],
    ]),
  },
  { id: 'inconclusive-only', classifyOutput: classified([['a5', 'inconclusive']]) },
  { id: 'no-verdict-only', classifyOutput: classified([], ['a6']) },
  { id: 'all-zero', classifyOutput: classified([]) },
  {
    id: 'tp-and-inconclusive',
    classifyOutput: classified([
      ['a7', 'true_positive'],
      ['a8', 'inconclusive'],
    ]),
  },
  { id: 'failed', status: ExecutionStatus.FAILED },
  { id: 'in-progress', status: ExecutionStatus.RUNNING, duration: null },
].map((execution, index) => ({ ...execution, startedAt: startedAt(index) }));

const runs = (count: number): FakeExecution[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `run-${String(index).padStart(4, '0')}`,
    startedAt: startedAt(index),
    classifyOutput: classified([[`alert-${index}`, 'false_positive']]),
  }));

describe('listTrailsByVerdict', () => {
  describe('the groups', () => {
    it('lists the runs with true positives, newest first, with the number of runs per group', async () => {
      const { listDeps } = setup({ executions: GROUP_CASES });

      const response = await listTrailsByVerdict(
        { range: '7d', verdict: 'true_positive', page: 1, perPage: 20 },
        listDeps
      );

      expect(ids(response)).toEqual(['tp-and-inconclusive', 'mixed', 'only-tp']);
      expect(response.total).toBe(3);
      expect(response.verdictTotals).toEqual({ true_positive: 3, false_positive: 2, other: 6 });
      expect(response.truncated).toBe(false);
      expect(response.page).toBe(1);
      expect(response.perPage).toBe(20);
    });

    it('lists the runs with false positives', async () => {
      const { listDeps } = setup({ executions: GROUP_CASES });

      const response = await listTrailsByVerdict(
        { range: '7d', verdict: 'false_positive', page: 1, perPage: 20 },
        listDeps
      );

      expect(ids(response)).toEqual(['mixed', 'only-fp']);
      expect(response.total).toBe(2);
    });

    it('a mixed run is in the true positive and the false positive group with its full verdict counts', async () => {
      const { listDeps } = setup({ executions: GROUP_CASES });

      const [tp, fp] = await Promise.all([
        listTrailsByVerdict(
          { range: '7d', verdict: 'true_positive', page: 1, perPage: 20 },
          listDeps
        ),
        listTrailsByVerdict(
          { range: '7d', verdict: 'false_positive', page: 1, perPage: 20 },
          listDeps
        ),
      ]);

      const inTp = tp.items.find(({ batchExecutionId }) => batchExecutionId === 'mixed');
      const inFp = fp.items.find(({ batchExecutionId }) => batchExecutionId === 'mixed');
      expect(inTp).toBeDefined();
      expect(inTp).toEqual(inFp);
      expect(inTp?.verdictCounts).toEqual({
        true_positive: 1,
        false_positive: 1,
        inconclusive: 0,
      });
    });

    it('other holds the inconclusive, no verdict, all zero, failed and in progress runs, and the true positive run that also has an inconclusive alert', async () => {
      const { listDeps } = setup({ executions: GROUP_CASES });

      const response = await listTrailsByVerdict(
        { range: '7d', verdict: 'other', page: 1, perPage: 20 },
        listDeps
      );

      expect(ids(response)).toEqual([
        'in-progress',
        'failed',
        'tp-and-inconclusive',
        'all-zero',
        'no-verdict-only',
        'inconclusive-only',
      ]);
      expect(response.total).toBe(6);
    });

    it('a run without a readable output is an item with unknown counts', async () => {
      const { listDeps } = setup({ executions: GROUP_CASES });

      const { items } = await listTrailsByVerdict(
        { range: '7d', verdict: 'other', page: 1, perPage: 2 },
        listDeps
      );

      expect(items.map(({ status }) => status)).toEqual([
        ExecutionStatus.RUNNING,
        ExecutionStatus.FAILED,
      ]);
      for (const item of items) {
        expect(item.alertCount).toBeUndefined();
        expect(item.verdictCounts).toBeUndefined();
      }
    });

    it('every run is in at least one group', async () => {
      const { listDeps } = setup({ executions: GROUP_CASES });

      const seen = new Set<string>();
      for (const verdict of ['true_positive', 'false_positive', 'other'] as const) {
        const response = await listTrailsByVerdict(
          { range: '7d', verdict, page: 1, perPage: 50 },
          listDeps
        );
        ids(response).forEach((id) => seen.add(id));
      }

      expect([...seen].sort()).toEqual(GROUP_CASES.map(({ id }) => id).sort());
    });

    it('verdictTotals are the same whatever the verdict asked for, and count a mixed run in each of its groups', async () => {
      const { listDeps } = setup({ executions: GROUP_CASES });

      const totals = await Promise.all(
        (['true_positive', 'false_positive', 'other'] as const).map(async (verdict) => {
          const response = await listTrailsByVerdict(
            { range: '7d', verdict, page: 1, perPage: 1 },
            listDeps
          );
          return response.verdictTotals;
        })
      );

      expect(totals[1]).toEqual(totals[0]);
      expect(totals[2]).toEqual(totals[0]);
      expect(totals[0]).toEqual({ true_positive: 3, false_positive: 2, other: 6 });
    });
  });

  describe('paging', () => {
    it('slices the page out of the group and reports the group total', async () => {
      const { listDeps } = setup({ executions: GROUP_CASES });

      const second = await listTrailsByVerdict(
        { range: '7d', verdict: 'other', page: 2, perPage: 4 },
        listDeps
      );

      expect(ids(second)).toEqual(['no-verdict-only', 'inconclusive-only']);
      expect(second.total).toBe(6);
      expect(second.page).toBe(2);
      expect(second.perPage).toBe(4);
    });

    it('a page beyond the end is empty and still reports the group total and the totals', async () => {
      const { listDeps, esClient } = setup({ executions: GROUP_CASES });

      const response = await listTrailsByVerdict(
        { range: '7d', verdict: 'true_positive', page: 9, perPage: 10 },
        listDeps
      );

      expect(response).toEqual({
        items: [],
        total: 3,
        page: 9,
        perPage: 10,
        verdictTotals: { true_positive: 3, false_positive: 2, other: 6 },
        truncated: false,
      });
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('a range with no runs is an empty response with zero totals and no read of outputs or alerts', async () => {
      const { listDeps, management, esClient } = setup({ executions: [] });

      await expect(
        listTrailsByVerdict({ range: '24h', verdict: 'other', page: 1, perPage: 20 }, listDeps)
      ).resolves.toEqual({
        items: [],
        total: 0,
        page: 1,
        perPage: 20,
        verdictTotals: { true_positive: 0, false_positive: 0, other: 0 },
        truncated: false,
      });
      expect(management.getStepOutputs).not.toHaveBeenCalled();
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('a group with no run is an empty response and the other groups still count', async () => {
      const { listDeps } = setup({ executions: runs(2) });

      const response = await listTrailsByVerdict(
        { range: '24h', verdict: 'true_positive', page: 1, perPage: 20 },
        listDeps
      );

      expect(response.items).toEqual([]);
      expect(response.total).toBe(0);
      expect(response.verdictTotals).toEqual({ true_positive: 0, false_positive: 2, other: 0 });
    });
  });

  describe('the scan', () => {
    it('is not truncated at exactly the cap, and scans every run', async () => {
      const { listDeps } = setup({ executions: runs(MAX_TRAIL_VERDICT_SCAN) });

      const response = await listTrailsByVerdict(
        { range: '30d', verdict: 'false_positive', page: 1, perPage: 50 },
        listDeps
      );

      expect(response.truncated).toBe(false);
      expect(response.total).toBe(MAX_TRAIL_VERDICT_SCAN);
      expect(response.verdictTotals?.false_positive).toBe(MAX_TRAIL_VERDICT_SCAN);
    });

    it('is truncated at one run more than the cap, and scans only the newest runs up to the cap', async () => {
      const { listDeps } = setup({ executions: runs(MAX_TRAIL_VERDICT_SCAN + 1) });

      const response = await listTrailsByVerdict(
        { range: '30d', verdict: 'false_positive', page: 1, perPage: 50 },
        listDeps
      );

      expect(response.truncated).toBe(true);
      expect(response.total).toBe(MAX_TRAIL_VERDICT_SCAN);
      expect(response.verdictTotals?.false_positive).toBe(MAX_TRAIL_VERDICT_SCAN);
      // The oldest run is the one left out.
      expect(ids(response)[0]).toBe(`run-${String(MAX_TRAIL_VERDICT_SCAN).padStart(4, '0')}`);
    });

    it('reads pages of at most 100 runs and one batch of outputs per page, never more than the cap', async () => {
      const { listDeps, management } = setup({ executions: runs(MAX_TRAIL_VERDICT_SCAN + 1) });

      await listTrailsByVerdict(
        { range: '30d', verdict: 'false_positive', page: 1, perPage: 50 },
        listDeps
      );

      expect(management.searchExecutions).toHaveBeenCalledTimes(5);
      const searched = management.searchExecutions.mock.calls.map(([params]) => params);
      expect(searched.map(({ page }) => page)).toEqual([1, 2, 3, 4, 5]);
      for (const params of searched) {
        expect(params.size).toBeLessThanOrEqual(100);
        expect(params).toEqual(
          expect.objectContaining({
            workflowId: BATCH_WORKFLOW_ID,
            sortOrder: 'desc',
            startedAfter: expect.any(String),
          })
        );
      }
      expect(management.getStepOutputs).toHaveBeenCalledTimes(5);
      const read = management.getStepOutputs.mock.calls.map(
        ([params]) => params.workflowExecutionIds
      );
      for (const executionIds of read) expect(executionIds.length).toBeLessThanOrEqual(100);
      expect(read.flat()).toHaveLength(MAX_TRAIL_VERDICT_SCAN);
    });

    it('stops at the end of the range without asking for an empty page', async () => {
      const { listDeps, management } = setup({ executions: runs(250) });

      await listTrailsByVerdict(
        { range: '30d', verdict: 'false_positive', page: 1, perPage: 50 },
        listDeps
      );

      expect(management.searchExecutions).toHaveBeenCalledTimes(3);
      expect(management.getStepOutputs).toHaveBeenCalledTimes(3);
    });

    it('asks for no more runs per page than a cap below the page size', async () => {
      const { listDeps, management } = setup({ executions: runs(10) });

      await listTrailsByVerdict(
        { range: '24h', verdict: 'false_positive', page: 1, perPage: 20 },
        listDeps,
        { maxScan: 4 }
      );

      expect(management.searchExecutions).toHaveBeenCalledTimes(1);
      expect(management.searchExecutions.mock.calls[0][0].size).toBe(4);
    });

    it('reads the outputs with the narrow sourceIncludes of the unfiltered list', async () => {
      const { listDeps, management } = setup({ executions: runs(2) });

      await listTrailsByVerdict(
        { range: '24h', verdict: 'false_positive', page: 1, perPage: 20 },
        listDeps
      );

      const [params] = management.getStepOutputs.mock.calls[0];
      expect(params.stepId).toBe('classify_alerts');
      expect(params.sourceIncludes).toEqual(
        expect.arrayContaining([
          'output.verdicts.alert_id',
          'output.verdicts.classification',
          'output.missing_alert_ids',
          'output.true_positive_count',
          'output.false_positive_count',
          'output.inconclusive_count',
        ])
      );
      expect(params.sourceIncludes).not.toContain('output');
    });

    it('takes the cap as a parameter: a smaller cap scans fewer runs and truncates', async () => {
      const { listDeps, management } = setup({ executions: runs(5) });

      const atCap = await listTrailsByVerdict(
        { range: '24h', verdict: 'false_positive', page: 1, perPage: 20 },
        listDeps,
        { maxScan: 5 }
      );
      const overCap = await listTrailsByVerdict(
        { range: '24h', verdict: 'false_positive', page: 1, perPage: 20 },
        listDeps,
        { maxScan: 4 }
      );

      expect(atCap.truncated).toBe(false);
      expect(atCap.total).toBe(5);
      expect(overCap.truncated).toBe(true);
      expect(overCap.total).toBe(4);
      expect(ids(overCap)).toEqual(['run-0004', 'run-0003', 'run-0002', 'run-0001']);
      const lastRead = management.getStepOutputs.mock.calls.at(-1)?.[0].workflowExecutionIds;
      expect(lastRead).toEqual(expect.not.arrayContaining(['run-0000']));
    });

    it('a cap that is not a multiple of the page size never reads more runs than the cap', async () => {
      const { listDeps, management } = setup({ executions: runs(300) });

      const response = await listTrailsByVerdict(
        { range: '24h', verdict: 'false_positive', page: 1, perPage: 50 },
        listDeps,
        { maxScan: 150 }
      );

      expect(response.truncated).toBe(true);
      expect(response.total).toBe(150);
      const read = management.getStepOutputs.mock.calls.flatMap(
        ([params]) => params.workflowExecutionIds
      );
      expect(read).toHaveLength(150);
    });
  });

  describe('the rows', () => {
    it('reads the rule only for the alerts of the returned page, once, deduplicated', async () => {
      const { listDeps, esClient } = setup({
        executions: [
          {
            id: 'b1',
            startedAt: startedAt(1),
            classifyOutput: classified([['a1', 'false_positive']]),
          },
          {
            id: 'b2',
            startedAt: startedAt(2),
            classifyOutput: classified([['a2', 'false_positive']]),
          },
          {
            id: 'b3',
            startedAt: startedAt(3),
            classifyOutput: classified([['a1', 'false_positive']]),
          },
          {
            id: 'tp',
            startedAt: startedAt(4),
            classifyOutput: classified([['a9', 'true_positive']]),
          },
        ],
        alerts: [alertDoc('a1', { ruleName: 'Rule A', ruleId: 'rule-a' }), alertDoc('a2')],
      });

      const { items } = await listTrailsByVerdict(
        { range: '24h', verdict: 'false_positive', page: 1, perPage: 2 },
        listDeps
      );

      expect(ids({ items } as TrailListResponse)).toEqual(['b3', 'b2']);
      expect(esClient.search).toHaveBeenCalledTimes(1);
      expect(esClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ query: { ids: { values: ['a1', 'a2'] } } })
      );
    });

    it('builds the rows as the unfiltered list does: workflow id, rule id and name, counts, status, start and duration', async () => {
      const { listDeps } = setup({
        executions: [
          {
            id: 'b1',
            startedAt: '2026-11-20T10:00:00.000Z',
            duration: 42_000,
            classifyOutput: {
              verdicts: [
                { alert_id: 'a1', classification: 'true_positive' },
                { alert_id: 'a2', classification: 'inconclusive' },
              ],
              missing_alert_ids: ['a3'],
            },
          },
        ],
        alerts: [alertDoc('a1', { ruleName: 'Rule A', ruleId: 'rule-a' })],
      });

      const { items } = await listTrailsByVerdict(
        { range: '24h', verdict: 'true_positive', page: 1, perPage: 20 },
        listDeps
      );

      expect(items).toEqual([
        {
          batchExecutionId: 'b1',
          workflowId: BATCH_WORKFLOW_ID,
          ruleId: 'rule-a',
          startedAt: '2026-11-20T10:00:00.000Z',
          durationMs: 42_000,
          status: ExecutionStatus.COMPLETED,
          ruleName: 'Rule A',
          alertCount: 3,
          verdictCounts: { true_positive: 1, false_positive: 0, inconclusive: 1, no_verdict: 1 },
        },
      ]);
    });

    it('a run whose first alert has no rule uuid has none, and a failing alerts read leaves the rules unknown and logs a warning', async () => {
      const { listDeps, esClient } = setup({
        executions: [
          {
            id: 'b1',
            startedAt: startedAt(1),
            classifyOutput: classified([['a1', 'false_positive']]),
          },
        ],
        alerts: [alertDoc('a1', { ruleName: 'Rule A' })],
      });

      const withoutId = await listTrailsByVerdict(
        { range: '24h', verdict: 'false_positive', page: 1, perPage: 20 },
        listDeps
      );
      expect(withoutId.items[0]).toMatchObject({ ruleName: 'Rule A', ruleId: undefined });

      esClient.search.mockRejectedValue(new Error('alerts index unavailable'));
      const failing = await listTrailsByVerdict(
        { range: '24h', verdict: 'false_positive', page: 1, perPage: 20 },
        listDeps
      );

      expect(failing.items).toHaveLength(1);
      expect(failing.items[0]).toMatchObject({ ruleName: undefined, ruleId: undefined });
      expect(listDeps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('alerts index unavailable')
      );
    });
  });

  describe('errors', () => {
    it('rethrows an executions search error unchanged', async () => {
      const { listDeps, management } = setup();
      const error = new InvalidStartedAfterError('nope');
      management.searchExecutions.mockRejectedValue(error);

      await expect(
        listTrailsByVerdict({ range: '24h', verdict: 'other', page: 1, perPage: 20 }, listDeps)
      ).rejects.toBe(error);
    });

    it('rethrows a step output read error unchanged', async () => {
      const { listDeps, management } = setup({ executions: runs(1) });
      const error = new Error('step search failed');
      management.getStepOutputs.mockRejectedValue(error);

      await expect(
        listTrailsByVerdict({ range: '24h', verdict: 'other', page: 1, perPage: 20 }, listDeps)
      ).rejects.toBe(error);
    });
  });
});
