/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { InvalidStartedAfterError } from '../services/watches/invalid_started_after_error';
import { alertDoc, createFakeTrailDeps } from './__fixtures__/fake_trail_deps';
import type { FakeDepsOptions } from './__fixtures__/fake_trail_deps';
import { listTrails, rangeToStart } from './list_trails';

const BATCH_WORKFLOW_ID = 'system-security-floor-alert-triage-batch';
const NOW = new Date('2026-11-20T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

const output = (alertIds: string[], extra: Record<string, unknown> = {}) => ({
  verdicts: alertIds.map((alertId) => ({
    alert_id: alertId,
    classification: 'false_positive',
    confidence_score: 0.9,
  })),
  missing_alert_ids: [],
  ...extra,
});

const setup = (options: FakeDepsOptions = {}) => {
  const fake = createFakeTrailDeps(options);
  const { management, esClient, spaceId, request, logger } = fake.deps;
  return { ...fake, listDeps: { management, esClient, spaceId, request, logger }, logger };
};

describe('rangeToStart', () => {
  it.each([
    ['24h', '2026-11-19T12:00:00.000Z'],
    ['7d', '2026-11-13T12:00:00.000Z'],
    ['30d', '2026-10-21T12:00:00.000Z'],
  ] as const)('%s is that long before now', (range, expected) => {
    expect(rangeToStart(range, NOW)).toBe(expected);
  });

  it('defaults to the current time', () => {
    const before = Date.now();
    const start = new Date(rangeToStart('24h')).getTime();
    expect(start).toBeGreaterThanOrEqual(before - 24 * HOUR_MS);
    expect(start).toBeLessThanOrEqual(Date.now() - 24 * HOUR_MS);
  });
});

describe('listTrails', () => {
  it('maps executions to rows with verdict counts from the step outputs', async () => {
    const { listDeps, management, esClient } = setup({
      executions: [
        {
          id: 'older',
          startedAt: '2026-11-20T09:00:00.000Z',
          duration: 1_000,
          classifyOutput: output(['x1']),
        },
        {
          id: 'newer',
          startedAt: '2026-11-20T10:00:00.000Z',
          duration: 42_000,
          classifyOutput: {
            verdicts: [
              { alert_id: 'a1', classification: 'false_positive' },
              { alert_id: 'a2', classification: 'true_positive' },
              { alert_id: 'a3', classification: 'inconclusive' },
              { alert_id: 'a4', classification: 'inconclusive' },
            ],
            missing_alert_ids: ['a5', 'a1'],
          },
        },
      ],
      alerts: [
        alertDoc('a1', { ruleName: 'Rule A', ruleId: 'rule-a' }),
        alertDoc('x1', { ruleName: 'Rule X', ruleId: 'rule-x' }),
      ],
    });

    const response = await listTrails({ range: '7d', page: 1, perPage: 10 }, listDeps);

    expect(response).toEqual({
      page: 1,
      perPage: 10,
      total: 2,
      items: [
        {
          batchExecutionId: 'newer',
          workflowId: BATCH_WORKFLOW_ID,
          ruleId: 'rule-a',
          startedAt: '2026-11-20T10:00:00.000Z',
          durationMs: 42_000,
          status: ExecutionStatus.COMPLETED,
          ruleName: 'Rule A',
          alertCount: 5,
          verdictCounts: {
            true_positive: 1,
            false_positive: 1,
            inconclusive: 2,
            no_verdict: 1,
          },
        },
        {
          batchExecutionId: 'older',
          workflowId: BATCH_WORKFLOW_ID,
          ruleId: 'rule-x',
          startedAt: '2026-11-20T09:00:00.000Z',
          durationMs: 1_000,
          status: ExecutionStatus.COMPLETED,
          ruleName: 'Rule X',
          alertCount: 1,
          verdictCounts: { true_positive: 0, false_positive: 1, inconclusive: 0 },
        },
      ],
    });
    expect(management.searchExecutions).toHaveBeenCalledTimes(1);
    expect(management.searchExecutions).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'system-security-floor-alert-triage-batch',
        sortOrder: 'desc',
        page: 1,
        size: 10,
        startedAfter: expect.any(String),
      }),
      'default',
      listDeps.request
    );
    expect(management.getExecutionInputs).not.toHaveBeenCalled();
    // A list row costs no per-row read of a proposal's creator run.
    expect(management.getExecutionsByIds).not.toHaveBeenCalled();
    expect(management.getWorkflowExecution).not.toHaveBeenCalled();
    expect(management.getStepOutputs).toHaveBeenCalledTimes(1);
    expect(esClient.search).toHaveBeenCalledTimes(1);
  });

  it('prefers the counts the output carries over counting verdicts', async () => {
    const { listDeps } = setup({
      executions: [
        {
          id: 'b1',
          classifyOutput: output(['a1', 'a2'], {
            true_positive_count: 7,
            false_positive_count: 2,
            inconclusive_count: 3,
          }),
        },
      ],
      alerts: [alertDoc('a1')],
    });

    const { items } = await listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps);

    expect(items[0].verdictCounts).toEqual({
      true_positive: 7,
      false_positive: 2,
      inconclusive: 3,
    });
    expect(items[0].alertCount).toBe(2);
  });

  it('reads the step outputs once for the page with narrow sourceIncludes', async () => {
    const { listDeps, management } = setup({
      executions: [
        { id: 'b1', classifyOutput: output(['a1']) },
        { id: 'b2', classifyOutput: output(['a2']) },
      ],
    });

    await listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps);

    const [params] = management.getStepOutputs.mock.calls[0] as unknown as [
      { workflowExecutionIds: string[]; stepId: string; sourceIncludes: string[] },
    ];
    expect(params.stepId).toBe('classify_alerts');
    expect(params.workflowExecutionIds.sort()).toEqual(['b1', 'b2']);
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

  it('reads the rule names with one deduplicated search of each run first alert id', async () => {
    const { listDeps, esClient } = setup({
      executions: [
        { id: 'b1', startedAt: '2026-11-20T10:00:00.000Z', classifyOutput: output(['a1', 'a9']) },
        { id: 'b2', startedAt: '2026-11-20T09:00:00.000Z', classifyOutput: output(['a1']) },
        {
          id: 'b3',
          startedAt: '2026-11-20T08:00:00.000Z',
          classifyOutput: { verdicts: [], missing_alert_ids: ['m1'] },
        },
      ],
      alerts: [alertDoc('a1', { ruleName: 'Rule A' }), alertDoc('m1', { ruleName: 'Rule M' })],
    });

    const { items } = await listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps);

    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({ query: { ids: { values: ['a1', 'm1'] } } })
    );
    expect(items.map(({ ruleName }) => ruleName)).toEqual(['Rule A', 'Rule A', 'Rule M']);
  });

  it('gives every row the batch workflow id, and the rule uuid of the first alert when it has one', async () => {
    const { listDeps } = setup({
      executions: [
        { id: 'b1', startedAt: '2026-11-20T10:00:00.000Z', classifyOutput: output(['a1']) },
        { id: 'b2', startedAt: '2026-11-20T09:00:00.000Z', classifyOutput: output(['a2']) },
        { id: 'b3', startedAt: '2026-11-20T08:00:00.000Z' },
      ],
      alerts: [alertDoc('a1', { ruleId: 'rule-1' }), alertDoc('a2')],
    });

    const { items } = await listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps);

    expect(items.map(({ workflowId }) => workflowId)).toEqual([
      BATCH_WORKFLOW_ID,
      BATCH_WORKFLOW_ID,
      BATCH_WORKFLOW_ID,
    ]);
    expect(items.map(({ ruleId }) => ruleId)).toEqual(['rule-1', undefined, undefined]);
  });

  it('a range with no executions returns items [] and total 0', async () => {
    const { listDeps, management, esClient } = setup({ executions: [] });

    await expect(listTrails({ range: '30d', page: 1, perPage: 20 }, listDeps)).resolves.toEqual({
      items: [],
      total: 0,
      page: 1,
      perPage: 20,
    });
    expect(management.getStepOutputs).not.toHaveBeenCalled();
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('a page beyond total returns an empty page', async () => {
    const { listDeps, management, esClient } = setup({
      executions: [
        { id: 'b1', startedAt: '2026-11-20T10:00:00.000Z', classifyOutput: output(['a1']) },
        { id: 'b2', startedAt: '2026-11-20T09:00:00.000Z', classifyOutput: output(['a2']) },
      ],
    });

    await expect(listTrails({ range: '7d', page: 5, perPage: 10 }, listDeps)).resolves.toEqual({
      items: [],
      total: 2,
      page: 5,
      perPage: 10,
    });
    expect(management.getStepOutputs).not.toHaveBeenCalled();
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('returns the requested page of a longer list', async () => {
    const { listDeps } = setup({
      executions: ['01', '02', '03'].map((n) => ({
        id: `b${n}`,
        startedAt: `2026-11-20T${n}:00:00.000Z`,
        classifyOutput: output([`a${n}`]),
      })),
    });

    const { items, total } = await listTrails({ range: '7d', page: 2, perPage: 2 }, listDeps);

    expect(total).toBe(3);
    expect(items.map(({ batchExecutionId }) => batchExecutionId)).toEqual(['b01']);
  });

  it('a row whose step output is missing still returns with undefined counts', async () => {
    const { listDeps } = setup({
      executions: [
        {
          id: 'running',
          status: ExecutionStatus.RUNNING,
          startedAt: '2026-11-20T10:00:00.000Z',
          duration: null,
        },
        {
          id: 'done',
          startedAt: '2026-11-20T09:00:00.000Z',
          classifyOutput: output(['a1']),
        },
      ],
      alerts: [alertDoc('a1', { ruleName: 'Rule A' })],
    });

    const { items } = await listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps);

    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      batchExecutionId: 'running',
      workflowId: BATCH_WORKFLOW_ID,
      ruleId: undefined,
      startedAt: '2026-11-20T10:00:00.000Z',
      durationMs: undefined,
      status: ExecutionStatus.RUNNING,
      ruleName: undefined,
      alertCount: undefined,
      verdictCounts: undefined,
    });
    expect(items[1].ruleName).toBe('Rule A');
  });

  it('a malformed step output is treated as no output', async () => {
    const { listDeps } = setup({
      executions: [{ id: 'b1', classifyOutput: 'not an object' }],
    });

    const { items } = await listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps);

    expect(items).toHaveLength(1);
    expect(items[0].alertCount).toBeUndefined();
    expect(items[0].verdictCounts).toBeUndefined();
  });

  it('a run that classified no alert has zero alerts and no rule name', async () => {
    const { listDeps, esClient } = setup({
      executions: [{ id: 'b1', classifyOutput: output([]) }],
    });

    const { items } = await listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps);

    expect(items[0]).toMatchObject({
      alertCount: 0,
      ruleName: undefined,
      verdictCounts: { true_positive: 0, false_positive: 0, inconclusive: 0 },
    });
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('a failing alerts read leaves the rule names undefined and logs a warning', async () => {
    const { listDeps, esClient, logger } = setup({
      executions: [{ id: 'b1', classifyOutput: output(['a1', 'a2']) }],
    });
    esClient.search.mockRejectedValue(new Error('alerts index unavailable'));

    const { items } = await listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ ruleName: undefined, alertCount: 2 });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('alerts index unavailable'));
  });

  it('rethrows an executions search error unchanged', async () => {
    const { listDeps, management } = setup();
    const error = new InvalidStartedAfterError('nope');
    management.searchExecutions.mockRejectedValue(error);

    await expect(listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps)).rejects.toBe(error);
  });

  it('rethrows a step output read error unchanged', async () => {
    const { listDeps, management } = setup({
      executions: [{ id: 'b1', classifyOutput: output(['a1']) }],
    });
    const error = new Error('step search failed');
    management.getStepOutputs.mockRejectedValue(error);

    await expect(listTrails({ range: '24h', page: 1, perPage: 10 }, listDeps)).rejects.toBe(error);
  });
});
