/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailResolution } from '@kbn/alertzero-common';
import { ExecutionStatus } from '@kbn/workflows';
import {
  alertDoc,
  conversationRecord,
  createFakeTrailDeps,
  proposalRecord,
} from './__fixtures__/fake_trail_deps';
import type { FakeDepsOptions, FakeExecution } from './__fixtures__/fake_trail_deps';
import { MAX_ALERT_SCAN_PAGES, findBatchForAlert } from './find_batch_for_alert';

const ALERT_TIMESTAMP = '2026-11-20T09:00:00.000Z';

const verdictOutput = (alertIds: string[], missingAlertIds: string[] = []) => ({
  verdicts: alertIds.map((alert_id) => ({
    alert_id,
    classification: 'true_positive',
    confidence_score: 0.9,
  })),
  missing_alert_ids: missingAlertIds,
  true_positive_count: alertIds.length,
  false_positive_count: 0,
  inconclusive_count: 0,
});

const run = (
  id: string,
  startedAt: string,
  alertIds: string[],
  missingAlertIds: string[] = []
): FakeExecution => ({
  id,
  startedAt,
  inputs: { rule_name: 'R', rule_id: 'rule-1', confidence_floor: 0.85, alert_ids: alertIds },
  classifyOutput: verdictOutput(alertIds, missingAlertIds),
});

const trailOf = (resolution: TrailResolution): Trail => {
  if (resolution.kind !== 'trail') {
    throw new Error(`Expected a trail, got unavailable (${resolution.reason})`);
  }
  return resolution.trail;
};

const TP_TAGS = ['az:true_positive', 'az:triage_investigation:conv-home'];

const scenario = (overrides: FakeDepsOptions = {}): FakeDepsOptions => ({
  executions: [
    run('batch-0', '2026-11-20T09:10:00.000Z', ['other-1']),
    run('batch-1', '2026-11-20T09:20:00.000Z', ['t1', 't2']),
  ],
  alerts: [
    alertDoc('t1', { tags: TP_TAGS, timestamp: ALERT_TIMESTAMP }),
    alertDoc('t2', { tags: TP_TAGS }),
  ],
  conversations: [
    conversationRecord('conv-home', { metadata: { workflow_execution_ids: ['batch-1'] } }),
  ],
  ...overrides,
});

describe('findBatchForAlert', () => {
  it('finds the run whose classify_alerts output contains the alert', async () => {
    const fake = createFakeTrailDeps(scenario());

    const trail = trailOf(await findBatchForAlert({ alertId: 't1' }, fake.deps));

    expect(trail.batchExecutionId).toBe('batch-1');
    expect(trail.focusAlertId).toBe('t1');
    expect(fake.management.searchExecutions).toHaveBeenCalledWith(
      {
        workflowId: 'system-security-floor-alert-triage-batch',
        startedAfter: ALERT_TIMESTAMP,
        sortOrder: 'asc',
        page: 1,
        size: 25,
      },
      'default',
      fake.deps.request
    );
    expect(fake.management.getStepOutputs).toHaveBeenCalledWith(
      expect.objectContaining({
        stepId: 'classify_alerts',
        workflowExecutionIds: ['batch-0', 'batch-1'],
      }),
      'default',
      fake.deps.request
    );
  });

  it('scans with narrow sourceIncludes, then reads the matched run in full', async () => {
    const fake = createFakeTrailDeps(scenario());

    const trail = trailOf(await findBatchForAlert({ alertId: 't1' }, fake.deps));

    expect(trail.batchExecutionId).toBe('batch-1');
    const [scanCall, resolveCall] = fake.management.getStepOutputs.mock.calls;
    // The scan only needs which alerts a run lists: no rationales, no confidence scores.
    expect(scanCall[0].workflowExecutionIds).toEqual(['batch-0', 'batch-1']);
    expect(scanCall[0].sourceIncludes).toEqual([
      'output.verdicts.alert_id',
      'output.verdicts.classification',
      'output.missing_alert_ids',
      'output.true_positive_count',
      'output.false_positive_count',
      'output.inconclusive_count',
    ]);
    // The trail of the matched run keeps the default (the whole output) for the rationales.
    expect(resolveCall[0].workflowExecutionIds).toEqual(['batch-1']);
    expect(resolveCall[0].sourceIncludes).toBeUndefined();
  });

  it('matches an alert listed in missing_alert_ids', async () => {
    const fake = createFakeTrailDeps(
      scenario({ executions: [run('batch-1', '2026-11-20T09:20:00.000Z', ['t2'], ['t1'])] })
    );

    const trail = trailOf(await findBatchForAlert({ alertId: 't1' }, fake.deps));

    expect(trail.batchExecutionId).toBe('batch-1');
  });

  it('a joined alert is matched by its own batch, not the owner investigation batch', async () => {
    // j1 joined the proposal of an earlier batch: its tags name the owner's Investigation, whose
    // workflow_execution_ids names batch-owner, but j1 was triaged by batch-own.
    const joinedTags = [
      'az:false_positive',
      'az:proposal:p-owner',
      'az:triage_investigation:conv-owner',
    ];
    const fake = createFakeTrailDeps({
      executions: [
        {
          ...run('batch-owner', '2026-11-20T09:05:00.000Z', ['o1', 'o2']),
          classifyOutput: verdictOutput(['o1', 'o2']),
        },
        {
          id: 'batch-own',
          startedAt: '2026-11-20T09:30:00.000Z',
          inputs: { rule_name: 'R', rule_id: 'rule-1', confidence_floor: 0.85, alert_ids: ['j1'] },
          classifyOutput: {
            verdicts: [
              { alert_id: 'j1', classification: 'false_positive', confidence_score: 0.92 },
            ],
            missing_alert_ids: [],
          },
        },
        { id: 'review-owner', status: ExecutionStatus.WAITING_FOR_INPUT },
      ],
      alerts: [alertDoc('j1', { tags: joinedTags })],
      conversations: [
        conversationRecord('conv-owner', {
          metadata: { status: 'open', workflow_execution_ids: ['batch-owner'] },
        }),
      ],
      proposals: [
        proposalRecord({
          id: 'p-owner',
          rootProposalId: 'p-owner',
          conversationId: 'conv-owner',
          workflowExecutionId: 'review-owner',
          actionInput: { alertIds: ['o1', 'o2', 'j1'] },
        }),
      ],
    });

    const trail = trailOf(await findBatchForAlert({ alertId: 'j1' }, fake.deps));

    expect(trail.batchExecutionId).toBe('batch-own');
    // The owner's batch is not named anywhere as this alert's batch.
    const batchNode = trail.nodes.find(({ type }) => type === 'triage_batch');
    expect(batchNode?.details).toEqual(expect.objectContaining({ executionId: 'batch-own' }));
    // The batch of the Investigation metadata is never read to pick the batch: the conversation is
    // read by resolveTrail only, as hops of the trail (the bulk read, then its details, once).
    expect(fake.conversations.bulkGet).toHaveBeenCalledTimes(1);
    expect(fake.conversations.get.mock.calls).toEqual([['conv-owner']]);
    const requestedBatchExecutions = fake.management.getWorkflowExecution.mock.calls.map(
      ([id]) => id
    );
    expect(requestedBatchExecutions).not.toContain('batch-owner');
    // The joined alert is drawn as a join of the owner's proposal.
    expect(trail.nodes.find(({ type }) => type === 'triage_decision')?.details).toEqual(
      expect.objectContaining({ mode: 'join' })
    );
  });

  it('no match → unavailable not_found', async () => {
    const fake = createFakeTrailDeps(
      scenario({
        executions: [run('batch-0', '2026-11-20T09:10:00.000Z', ['other-1'])],
        // Tagged as triaged, but no run lists it (older than retention, for example).
        alerts: [alertDoc('t1', { tags: TP_TAGS, timestamp: ALERT_TIMESTAMP })],
      })
    );

    expect(await findBatchForAlert({ alertId: 't1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'not_found',
    });
    // The Investigation is not used to guess a batch.
    expect(fake.conversations.bulkGet).not.toHaveBeenCalled();
    expect(fake.conversations.get).not.toHaveBeenCalled();
  });

  it('an alert that is not found → unavailable not_found', async () => {
    const fake = createFakeTrailDeps(scenario({ alerts: [] }));

    expect(await findBatchForAlert({ alertId: 'ghost' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'not_found',
    });
    expect(fake.management.searchExecutions).not.toHaveBeenCalled();
  });

  it('untagged alert → not_triaged', async () => {
    const fake = createFakeTrailDeps(
      scenario({ alerts: [alertDoc('u1', { tags: ['reviewed', 'customer:acme'] })] })
    );

    expect(await findBatchForAlert({ alertId: 'u1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'not_triaged',
    });
    expect(fake.management.searchExecutions).not.toHaveBeenCalled();
  });

  it('pending alert → pending', async () => {
    const fake = createFakeTrailDeps(
      scenario({
        alerts: [alertDoc('p1', { tags: ['az:triage_pending', 'az:triage_exec:running-1'] })],
      })
    );

    expect(await findBatchForAlert({ alertId: 'p1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'pending',
    });
  });

  it('failed alert with no run listing it → failed', async () => {
    const fake = createFakeTrailDeps(
      scenario({ alerts: [alertDoc('f1', { tags: ['az:triage_failed'] })] })
    );

    expect(await findBatchForAlert({ alertId: 'f1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'failed',
    });
  });

  it('a pending alert that an earlier run lists still gets that run trail', async () => {
    const fake = createFakeTrailDeps(
      scenario({
        alerts: [
          alertDoc('t1', { tags: [...TP_TAGS, 'az:triage_pending'], timestamp: ALERT_TIMESTAMP }),
        ],
      })
    );

    const trail = trailOf(await findBatchForAlert({ alertId: 't1' }, fake.deps));

    expect(trail.batchExecutionId).toBe('batch-1');
  });

  it('two matching runs → latest chosen and earlierAttempts 1', async () => {
    const fake = createFakeTrailDeps(
      scenario({
        executions: [
          run('batch-old', '2026-11-20T09:10:00.000Z', ['t1']),
          run('batch-new', '2026-11-20T09:50:00.000Z', ['t1', 't2']),
        ],
      })
    );

    const trail = trailOf(await findBatchForAlert({ alertId: 't1' }, fake.deps));

    expect(trail.batchExecutionId).toBe('batch-new');
    const alertsNode = trail.nodes.find(({ type }) => type === 'alerts');
    expect(alertsNode?.details).toEqual(expect.objectContaining({ earlierAttempts: 1 }));
  });

  it('counts matches across pages: the latest is on the last page', async () => {
    const filler = Array.from({ length: 25 }, (_, index) =>
      run(`filler-${index}`, `2026-11-20T09:${String(10 + index).padStart(2, '0')}:00.000Z`, [
        `x${index}`,
      ])
    );
    const fake = createFakeTrailDeps(
      scenario({
        executions: [
          run('batch-first', '2026-11-20T09:05:00.000Z', ['t1']),
          ...filler,
          run('batch-last', '2026-11-20T11:00:00.000Z', ['t1']),
        ],
      })
    );

    const trail = trailOf(await findBatchForAlert({ alertId: 't1' }, fake.deps));

    expect(trail.batchExecutionId).toBe('batch-last');
    expect(fake.management.searchExecutions).toHaveBeenCalledTimes(2);
    // One read per scanned page (25 and 2 runs), then the one resolveTrail makes for the batch.
    expect(
      fake.management.getStepOutputs.mock.calls.map(
        ([{ workflowExecutionIds }]) => workflowExecutionIds.length
      )
    ).toEqual([25, 2, 1]);
  });

  it('stops after MAX_ALERT_SCAN_PAGES pages', async () => {
    const runs = Array.from({ length: 25 * (MAX_ALERT_SCAN_PAGES + 3) }, (_, index) =>
      run(`run-${index}`, new Date(Date.UTC(2026, 10, 20, 9, 10 + index)).toISOString(), [
        `x${index}`,
      ])
    );
    const fake = createFakeTrailDeps(scenario({ executions: runs }));

    expect(await findBatchForAlert({ alertId: 't1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'not_found',
    });
    expect(MAX_ALERT_SCAN_PAGES).toBe(4);
    expect(fake.management.searchExecutions).toHaveBeenCalledTimes(MAX_ALERT_SCAN_PAGES);
    expect(fake.management.getStepOutputs).toHaveBeenCalledTimes(MAX_ALERT_SCAN_PAGES);
    expect(fake.management.searchExecutions.mock.calls.map(([{ page }]) => page)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it('does not scan past the last page of results', async () => {
    const fake = createFakeTrailDeps(
      scenario({ executions: [run('batch-0', '2026-11-20T09:10:00.000Z', ['other-1'])] })
    );

    await findBatchForAlert({ alertId: 't1' }, fake.deps);

    expect(fake.management.searchExecutions).toHaveBeenCalledTimes(1);
  });

  it('an alert without a usable @timestamp is not scanned and gives not_found, never a guessed batch', async () => {
    const fake = createFakeTrailDeps(
      scenario({ alerts: [alertDoc('t1', { tags: TP_TAGS, timestamp: 'garbage' })] })
    );

    expect(await findBatchForAlert({ alertId: 't1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'not_found',
    });
    expect(fake.management.searchExecutions).not.toHaveBeenCalled();
  });

  it('a batch run that cannot be read after the scan → unavailable not_found', async () => {
    const fake = createFakeTrailDeps(scenario());
    fake.management.getWorkflowExecution.mockResolvedValue(null);

    expect(await findBatchForAlert({ alertId: 't1' }, fake.deps)).toEqual({
      kind: 'unavailable',
      reason: 'not_found',
    });
  });

  describe('read errors', () => {
    const esForbidden = Object.assign(new Error('security_exception'), { statusCode: 403 });
    const boomForbidden = Object.assign(new Error('Forbidden'), { output: { statusCode: 403 } });
    const indexNotFound = Object.assign(new Error('index_not_found_exception'), {
      statusCode: 404,
      meta: { body: { error: { type: 'index_not_found_exception' } } },
    });
    const forbidden = { kind: 'unavailable', reason: 'forbidden' };

    it.each([
      ['an Elasticsearch-shaped 403', esForbidden],
      ['a Boom-shaped 403', boomForbidden],
    ])('alert read with %s → unavailable forbidden', async (_name, error) => {
      const fake = createFakeTrailDeps(scenario());
      fake.esClient.search.mockRejectedValue(error);

      expect(await findBatchForAlert({ alertId: 't1' }, fake.deps)).toEqual(forbidden);
      expect(fake.management.searchExecutions).not.toHaveBeenCalled();
    });

    it('a missing alerts index → unavailable not_found', async () => {
      const fake = createFakeTrailDeps(scenario());
      fake.esClient.search.mockRejectedValue(indexNotFound);

      expect(await findBatchForAlert({ alertId: 't1' }, fake.deps)).toEqual({
        kind: 'unavailable',
        reason: 'not_found',
      });
    });

    it('scan searchExecutions 403 → unavailable forbidden, even for a pending alert', async () => {
      const fake = createFakeTrailDeps(
        scenario({
          alerts: [alertDoc('p1', { tags: ['az:triage_pending'], timestamp: ALERT_TIMESTAMP })],
        })
      );
      fake.management.searchExecutions.mockRejectedValue(boomForbidden);

      expect(await findBatchForAlert({ alertId: 'p1' }, fake.deps)).toEqual(forbidden);
    });

    it('scan getStepOutputs 403 → unavailable forbidden', async () => {
      const fake = createFakeTrailDeps(scenario());
      fake.management.getStepOutputs.mockRejectedValue(esForbidden);

      expect(await findBatchForAlert({ alertId: 't1' }, fake.deps)).toEqual(forbidden);
    });

    it('an unrelated error from the alert read, searchExecutions or getStepOutputs is rethrown', async () => {
      const alertRead = createFakeTrailDeps(scenario());
      alertRead.esClient.search.mockRejectedValue(new Error('boom'));
      await expect(findBatchForAlert({ alertId: 't1' }, alertRead.deps)).rejects.toThrow('boom');

      const search = createFakeTrailDeps(scenario());
      search.management.searchExecutions.mockRejectedValue(new Error('boom'));
      await expect(findBatchForAlert({ alertId: 't1' }, search.deps)).rejects.toThrow('boom');

      const outputs = createFakeTrailDeps(scenario());
      outputs.management.getStepOutputs.mockRejectedValue(new Error('boom'));
      await expect(findBatchForAlert({ alertId: 't1' }, outputs.deps)).rejects.toThrow('boom');
    });
  });
});
