/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import type { WorkflowExecutionDto, WorkflowStepExecutionDto } from '@kbn/workflows';
import {
  analysisUsageOf,
  collectReviewArtifact,
  collectWorkerArtifacts,
  countIndexedAttacks,
  extractStepTimings,
  generationUsageOf,
  isParkedAtGate,
  isReviewSettled,
  MAX_STEP_TIMINGS,
  readGenerationCalls,
  readGenerationFault,
  splitFingerprintMatch,
  toInsights,
  wallTimeOf,
} from './collect';
import { BATCHED_GENERATION_WORKFLOW_ID, attackDiscoveryIndexForSpace } from './constants';
import type { WorkerOutcomeEvent } from './worker_types';
import type { AttackDiscoveryWorkerClient } from './worker_client';

const step = (
  stepId: string,
  status: string,
  output?: Record<string, unknown>
): WorkflowStepExecutionDto =>
  ({ id: `${stepId}-1`, stepId, status, output }) as unknown as WorkflowStepExecutionDto;

const review = (status: string, steps: WorkflowStepExecutionDto[]): WorkflowExecutionDto =>
  ({ id: 'review-1', status, stepExecutions: steps }) as unknown as WorkflowExecutionDto;

const escalate = step('resolve_escalation', 'completed', { escalate: true });
const openGate = step('escalation_gate', 'waiting_for_input');

describe('isParkedAtGate', () => {
  it('is parked when the analysis escalated and the gate is open', () => {
    expect(isParkedAtGate(review('waiting_for_input', [escalate, openGate]))).toBe(true);
  });

  it('accepts escalate rendered as the string "true"', () => {
    const stringly = step('resolve_escalation', 'completed', { escalate: 'true' });
    expect(isParkedAtGate(review('waiting_for_input', [stringly, openGate]))).toBe(true);
  });

  it('is not parked when the analysis did not escalate', () => {
    const noEscalate = step('resolve_escalation', 'completed', { escalate: false });
    expect(isParkedAtGate(review('waiting_for_input', [noEscalate, openGate]))).toBe(false);
  });

  it('is not parked when there is no escalation decision at all', () => {
    expect(isParkedAtGate(review('waiting_for_input', [openGate]))).toBe(false);
  });

  it('is not parked when the gate step has already ended', () => {
    const endedGate = step('escalation_gate', 'completed');
    expect(isParkedAtGate(review('waiting_for_input', [escalate, endedGate]))).toBe(false);
  });

  it('is not parked when the gate errored and recorded record_gate_failed', () => {
    const failed = step('record_gate_failed', 'completed');
    expect(isParkedAtGate(review('waiting_for_input', [escalate, openGate, failed]))).toBe(false);
  });

  it('is not parked when the review is merely waiting for another reason', () => {
    expect(isParkedAtGate(review('waiting', [step('resolve_analysis', 'completed')]))).toBe(false);
  });

  it('is not parked once the review ended', () => {
    expect(isParkedAtGate(review('completed', [escalate, openGate]))).toBe(false);
  });
});

describe('readGenerationCalls', () => {
  const log = { warning: jest.fn() } as unknown as ToolingLog;
  // The read sleeps between attempts; fake timers keep the retry tests instant.
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const read = async (args: Parameters<typeof readGenerationCalls>[0]) => {
    const pending = readGenerationCalls(args);
    await jest.runAllTimersAsync();
    return pending;
  };
  const spanDoc = (id: string, outcome: string, errors = 0) => ({
    _source: {
      name: 'attack_discovery.graph',
      attributes: {
        'attack_discovery.execution_uuid': id,
        'attack_discovery.outcome': outcome,
        'attack_discovery.errors_count': errors,
      },
    },
  });

  it('joins spans to the run by execution id, not by time', async () => {
    const search = jest.fn().mockResolvedValue({ hits: { hits: [spanDoc('a', 'ok', 2)] } });
    const result = await read({
      traceEsClient: { search } as never,
      executionIds: ['a'],
      expected: 1,
      log,
    });
    expect(result.records).toEqual([{ executionId: 'a', outcome: 'ok', parseErrors: 2 }]);
    const body = JSON.stringify(search.mock.calls[0][0]);
    expect(body).toContain('attributes.attack_discovery.execution_uuid');
    expect(body).not.toContain('@timestamp');
  });

  it('retries while records are short of expected, then succeeds', async () => {
    const search = jest
      .fn()
      .mockResolvedValueOnce({ hits: { hits: [spanDoc('a', 'ok')] } })
      .mockResolvedValueOnce({ hits: { hits: [spanDoc('a', 'ok'), spanDoc('b', 'refused')] } });
    const result = await read({
      traceEsClient: { search } as never,
      executionIds: ['a', 'b'],
      expected: 2,
      log,
      attempts: 3,
    });
    expect(search).toHaveBeenCalledTimes(2);
    expect(result.records.map(({ outcome }) => outcome)).toEqual(['ok', 'refused']);
  });

  it('retries a single thrown search, then succeeds', async () => {
    const search = jest
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ hits: { hits: [spanDoc('a', 'ok')] } });
    const result = await read({
      traceEsClient: { search } as never,
      executionIds: ['a'],
      expected: 1,
      log,
      attempts: 3,
    });
    expect(search).toHaveBeenCalledTimes(2);
    expect(result.records).toHaveLength(1);
    expect(result.unavailable).toBeUndefined();
  });

  it('reports unavailable when every attempt throws', async () => {
    const search = jest.fn().mockRejectedValue(new Error('down'));
    const result = await read({
      traceEsClient: { search } as never,
      executionIds: ['a'],
      expected: 1,
      log,
      attempts: 2,
    });
    expect(search).toHaveBeenCalledTimes(2);
    expect(result.unavailable).toBe('down');
  });

  it('gives up after the attempt budget and returns what it has', async () => {
    const search = jest.fn().mockResolvedValue({ hits: { hits: [spanDoc('a', 'ok')] } });
    const result = await read({
      traceEsClient: { search } as never,
      executionIds: ['a', 'b'],
      expected: 2,
      log,
      attempts: 3,
    });
    expect(search).toHaveBeenCalledTimes(3);
    expect(result.records).toHaveLength(1);
  });

  it('says tracing may not be exported when no span is found', async () => {
    const search = jest.fn().mockResolvedValue({ hits: { hits: [] } });
    const result = await read({
      traceEsClient: { search } as never,
      executionIds: ['a'],
      expected: 1,
      log,
      attempts: 2,
    });
    expect(result.unavailable).toMatch(/is tracing exported \(TRACING_ES_URL/);
  });

  it('reports unavailable without a trace client or when the query throws', async () => {
    expect((await read({ executionIds: ['a'], expected: 1, log })).unavailable).toBe(
      'no trace client'
    );
    const search = jest.fn().mockRejectedValue(new Error('boom'));
    const failed = await read({
      traceEsClient: { search } as never,
      executionIds: ['a'],
      expected: 1,
      log,
    });
    expect(failed.unavailable).toBe('boom');
  });
});

describe('collectReviewArtifact', () => {
  const log = { info: jest.fn(), warning: jest.fn(), debug: jest.fn() };
  const collect = (execution: WorkflowExecutionDto, fetch: HttpHandler = jest.fn()) =>
    collectReviewArtifact({
      client: {} as AttackDiscoveryWorkerClient,
      review: execution,
      fetch,
      spaceId: 'space',
      log: log as unknown as ToolingLog,
    });

  const reviewWithEmit = (output: Record<string, unknown>): WorkflowExecutionDto =>
    ({
      id: 'review-1',
      status: 'completed',
      stepExecutions: [step('emit_result', 'completed', output)],
    }) as unknown as WorkflowExecutionDto;

  const conversationFetch = (conversation: unknown): HttpHandler => {
    const fetch = jest.fn();
    if (conversation instanceof Error) fetch.mockRejectedValue(conversation);
    else fetch.mockResolvedValue(conversation);
    return fetch as unknown as HttpHandler;
  };

  it('carries the execution error message of a failed review', async () => {
    const failed = {
      ...review('failed', []),
      error: { type: 'Error', message: 'analyze step failed' },
    } as unknown as WorkflowExecutionDto;
    expect(await collect(failed)).toMatchObject({ status: 'failed', error: 'analyze step failed' });
  });

  it('carries no error for a review that did not fail', async () => {
    expect(await collect(review('waiting_for_input', []))).not.toHaveProperty('error');
  });

  it('counts an opened investigation when the conversation lookup finds it', async () => {
    const artifacts = await collect(
      reviewWithEmit({ investigation_id: 'inv-1', investigation_opened: true }),
      conversationFetch({ id: 'inv-1' })
    );
    expect(artifacts.investigationOpened).toBe(true);
  });

  it('does not count the self-reported flag when the conversation lookup 404s', async () => {
    const artifacts = await collect(
      reviewWithEmit({ investigation_id: 'inv-1', investigation_opened: true }),
      conversationFetch(Object.assign(new Error('not found'), { status: 404 }))
    );
    expect(artifacts.investigationOpened).toBe(false);
  });

  it('keeps the artifact and warns when the conversation lookup fails with a non-404 error', async () => {
    const artifacts = await collect(
      reviewWithEmit({ investigation_id: 'inv-1', investigation_opened: true, verdict: 'benign' }),
      conversationFetch(Object.assign(new Error('boom'), { status: 500 }))
    );
    expect(artifacts).toMatchObject({
      executionId: 'review-1',
      investigationId: 'inv-1',
      investigationLookupFailed: true,
    });
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('inv-1'));
  });

  it('counts the self-reported flag when there was no id to look up', async () => {
    const fetch = jest.fn();
    const artifacts = await collect(
      reviewWithEmit({ investigation_opened: true }),
      fetch as unknown as HttpHandler
    );
    expect(artifacts.investigationOpened).toBe(true);
    expect(artifacts).not.toHaveProperty('investigationLookupFailed');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('isReviewSettled', () => {
  it('settles on a terminal status', () => {
    expect(isReviewSettled(review('failed', []))).toBe(true);
  });

  it('settles when parked at the gate', () => {
    expect(isReviewSettled(review('waiting_for_input', [escalate, openGate]))).toBe(true);
  });

  it('does not settle on a waiting review with a completed analysis but no escalation', () => {
    const analysis = step('resolve_analysis', 'completed', { verdict: 'true_positive' });
    expect(isReviewSettled(review('waiting_for_input', [analysis]))).toBe(false);
  });
});

describe('analysisUsageOf', () => {
  const child = (stepUsage: unknown): WorkflowExecutionDto =>
    ({ id: 'child-1', stepExecutions: [], stepUsage }) as unknown as WorkflowExecutionDto;

  it('reads the connector and tokens from the analyze step usage', () => {
    expect(
      analysisUsageOf(
        'child-1',
        child([
          { stepId: 'other', connectorId: 'x', inputTokens: 9, outputTokens: 9, totalTokens: 18 },
          {
            stepId: 'analyze',
            connectorId: 'review-model',
            inputTokens: 100,
            outputTokens: 20,
            cachedTokens: 40,
            totalTokens: 120,
          },
        ])
      )
    ).toEqual({
      childExecutionId: 'child-1',
      connectorIds: ['review-model'],
      inputTokens: 100,
      outputTokens: 20,
      cachedTokens: 40,
    });
  });

  it('leaves a token field no analyze entry reported undefined, not 0', () => {
    const usage = analysisUsageOf(
      'child-1',
      child([
        { stepId: 'analyze', connectorId: 'review-model', inputTokens: 5, outputTokens: 2 },
        { stepId: 'analyze', connectorId: 'review-model', inputTokens: 7, outputTokens: 3 },
      ])
    );
    expect(usage).toMatchObject({ inputTokens: 12, outputTokens: 5 });
    expect(usage.cachedTokens).toBeUndefined();
  });

  it('sums a token field that only some analyze entries reported', () => {
    const usage = analysisUsageOf(
      'child-1',
      child([
        { stepId: 'analyze', connectorId: 'review-model', inputTokens: 5, cachedTokens: 4 },
        { stepId: 'analyze', connectorId: 'review-model', inputTokens: 7 },
      ])
    );
    expect(usage.cachedTokens).toBe(4);
  });

  it('retains the child status and error even when it reported usage', () => {
    const failed = {
      ...child([{ stepId: 'analyze', connectorId: 'review-model', inputTokens: 5 }]),
      status: 'failed',
      error: { message: 'analyze step errored: boom' },
    } as unknown as WorkflowExecutionDto;
    expect(analysisUsageOf('child-1', failed)).toMatchObject({
      status: 'failed',
      error: 'analyze step errored: boom',
      connectorIds: ['review-model'],
    });
    expect(
      analysisUsageOf('child-1', { ...failed, stepUsage: undefined } as WorkflowExecutionDto)
    ).toMatchObject({ status: 'failed', error: 'analyze step errored: boom' });
  });

  it('is unresolved when the engine reported the connector as unknown', () => {
    const usage = analysisUsageOf(
      'child-1',
      child([
        {
          stepId: 'analyze',
          connectorId: 'unknown',
          inputTokens: 1,
          outputTokens: 1,
          totalTokens: 2,
        },
      ])
    );
    expect(usage.connectorIds).toEqual([]);
    expect(usage.unresolvedReason).toContain('no connector id');
  });

  it('is unresolved when the child reported no usage for analyze', () => {
    expect(analysisUsageOf('child-1', child(undefined)).unresolvedReason).toContain('no usage');
  });

  it('is unresolved when the child execution id or execution is missing', () => {
    expect(analysisUsageOf(undefined, undefined).unresolvedReason).toContain(
      'no analysis execution id'
    );
    expect(analysisUsageOf('child-1', undefined, 'boom').unresolvedReason).toContain('boom');
  });
});

describe('generationUsageOf', () => {
  it('reads distinct connector ids and counts discoveries without one', () => {
    expect(
      generationUsageOf([
        {
          'kibana.alert.attack_discovery.api_config': { connector_id: 'gen', model: 'm' },
        },
        { 'kibana.alert.attack_discovery.api_config.connector_id': 'gen' },
        {},
      ])
    ).toEqual({
      discoveryCount: 3,
      connectorIds: ['gen'],
      models: ['m'],
      discoveriesWithoutConnector: 1,
    });
  });
});

describe('toInsights', () => {
  const base = {
    'kibana.alert.uuid': 'attack-1',
    'kibana.alert.attack_discovery.alert_ids': ['seeded-1'],
  };
  const noGold = new Map([['seeded-1', 'gold-1']]);

  it('reads the stored _with_replacements narrative so real entity names are scanned', () => {
    const { insights } = toInsights(
      [
        {
          ...base,
          'kibana.alert.attack_discovery.title': 'Activity by tok-user',
          'kibana.alert.attack_discovery.title_with_replacements': 'Activity by alice',
          'kibana.alert.attack_discovery.summary_markdown': 'tok-host ran it',
          'kibana.alert.attack_discovery.summary_markdown_with_replacements': 'web-1 ran it',
          'kibana.alert.attack_discovery.details_markdown_with_replacements': 'alice on web-1',
          'kibana.alert.attack_discovery.entity_summary_markdown_with_replacements': 'alice',
        },
      ],
      noGold
    );
    expect(insights[0]).toMatchObject({
      title: 'Activity by alice',
      summaryMarkdown: 'web-1 ran it',
      detailsMarkdown: 'alice on web-1',
      entitySummaryMarkdown: 'alice',
      alertIds: ['gold-1'],
    });
  });

  it('applies the document replacements when no _with_replacements field is stored', () => {
    const { insights } = toInsights(
      [
        {
          ...base,
          'kibana.alert.attack_discovery.title': 'Activity by tok-user',
          'kibana.alert.attack_discovery.summary_markdown': 'tok-host ran it',
          'kibana.alert.attack_discovery.replacements': [
            { uuid: 'tok-user', value: 'alice' },
            { uuid: 'tok-host', value: 'web-1' },
          ],
        },
      ],
      noGold
    );
    expect(insights[0].title).toBe('Activity by alice');
    expect(insights[0].summaryMarkdown).toBe('web-1 ran it');
  });

  it('leaves text without replacements untouched', () => {
    const { insights } = toInsights(
      [{ ...base, 'kibana.alert.attack_discovery.title': 'Plain' }],
      noGold
    );
    expect(insights[0].title).toBe('Plain');
    expect(insights[0].entitySummaryMarkdown).toBeUndefined();
  });
});

describe('countIndexedAttacks', () => {
  const log = { warning: jest.fn() } as unknown as ToolingLog;
  const esCounting = (count: jest.Mock): Client => ({ count }) as unknown as Client;

  it('counts the space index by the run generation uuids, read separately from the runner', async () => {
    const count = jest.fn(async () => ({ count: 2 }));
    await expect(
      countIndexedAttacks({
        esClient: esCounting(count),
        spaceId: 'space-a',
        executionUuids: 'u1,u2',
        log,
      })
    ).resolves.toBe(2);
    expect(count).toHaveBeenCalledWith({
      index: attackDiscoveryIndexForSpace('space-a'),
      query: { terms: { 'kibana.alert.rule.execution.uuid': ['u1', 'u2'] } },
    });
  });

  it('trims the comma-separated uuids it queries with and drops blank ones', async () => {
    const count = jest.fn(async () => ({ count: 2 }));
    await countIndexedAttacks({
      esClient: esCounting(count),
      spaceId: 's',
      executionUuids: 'a, b, ,',
      log,
    });
    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { terms: { 'kibana.alert.rule.execution.uuid': ['a', 'b'] } },
      })
    );
  });

  it('trims and drops blank entries of an array of uuids too', async () => {
    const count = jest.fn(async () => ({ count: 2 }));
    await countIndexedAttacks({
      esClient: esCounting(count),
      spaceId: 's',
      executionUuids: [' a', 'b ', ' '],
      log,
    });
    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { terms: { 'kibana.alert.rule.execution.uuid': ['a', 'b'] } },
      })
    );
  });

  it('is zero without searching when the runner reported an empty uuid list', async () => {
    const count = jest.fn();
    await expect(
      countIndexedAttacks({
        esClient: esCounting(count),
        spaceId: 's',
        executionUuids: [],
        log,
      })
    ).resolves.toBe(0);
    expect(count).not.toHaveBeenCalled();
  });

  it('is undefined when the runner reported no uuid field', async () => {
    await expect(
      countIndexedAttacks({
        esClient: esCounting(jest.fn()),
        spaceId: 's',
        executionUuids: undefined,
        log,
      })
    ).resolves.toBeUndefined();
  });

  it('is undefined when the index cannot be read', async () => {
    const count = jest.fn().mockRejectedValue(new Error('forbidden'));
    await expect(
      countIndexedAttacks({
        esClient: esCounting(count),
        spaceId: 's',
        executionUuids: ['u1'],
        log,
      })
    ).resolves.toBeUndefined();
  });
});

describe('splitFingerprintMatch', () => {
  const attach = (id: string) => ({ attack_discovery_id: id });

  it('counts an attachment a review declared as a sibling, and any other as an existing attach', () => {
    expect(
      splitFingerprintMatch({
        reviews: [{ attack_discovery_id: 'a', sibling_attack_discovery_ids: ['b'] }],
        attachments: [attach('b'), attach('c')],
      })
    ).toEqual({
      reviewedAttackIds: ['a'],
      siblingAttackIds: ['b'],
      existingAttachCount: 1,
      attachCount: 2,
    });
  });

  it('is undefined when the output carries no reviews or attachments list', () => {
    expect(splitFingerprintMatch(undefined)).toBeUndefined();
    expect(splitFingerprintMatch({ reviews: [] })).toBeUndefined();
  });
});

const timedStep = (
  stepId: string,
  startedAt: string,
  extra: Record<string, unknown> = {}
): WorkflowStepExecutionDto =>
  ({ id: `${stepId}-1`, stepId, startedAt, ...extra }) as unknown as WorkflowStepExecutionDto;

const timedRun = (overrides: Record<string, unknown>): WorkflowExecutionDto =>
  ({
    id: 'run-t',
    status: 'completed',
    stepExecutions: [],
    ...overrides,
  }) as unknown as WorkflowExecutionDto;

describe('extractStepTimings', () => {
  it('returns the steps in start order with only the fields the engine recorded', () => {
    const run = timedRun({
      stepExecutions: [
        timedStep('late', '2026-01-01T00:00:05.000Z', {
          stepType: 'workflow.execute',
          finishedAt: '2026-01-01T00:00:09.000Z',
          executionTimeMs: 4000,
        }),
        timedStep('early', '2026-01-01T00:00:01.000Z'),
      ],
    });
    expect(extractStepTimings(run)).toEqual([
      { stepId: 'early', startedAt: '2026-01-01T00:00:01.000Z' },
      {
        stepId: 'late',
        stepType: 'workflow.execute',
        startedAt: '2026-01-01T00:00:05.000Z',
        finishedAt: '2026-01-01T00:00:09.000Z',
        executionTimeMs: 4000,
      },
    ]);
  });

  it('breaks start-time ties by the engine execution index', () => {
    const at = '2026-01-01T00:00:00.000Z';
    const run = timedRun({
      stepExecutions: [
        timedStep('second', at, { globalExecutionIndex: 2 }),
        timedStep('first', at, { globalExecutionIndex: 1 }),
      ],
    });
    expect(extractStepTimings(run).map(({ stepId }) => stepId)).toEqual(['first', 'second']);
  });

  it('keeps at most MAX_STEP_TIMINGS steps', () => {
    const run = timedRun({
      stepExecutions: Array.from({ length: MAX_STEP_TIMINGS + 25 }, (_, i) =>
        timedStep(`s${i}`, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString())
      ),
    });
    const timings = extractStepTimings(run);
    expect(MAX_STEP_TIMINGS).toBe(200);
    expect(timings).toHaveLength(MAX_STEP_TIMINGS);
    expect(timings[0].stepId).toBe('s0');
  });
});

describe('wallTimeOf', () => {
  it('uses the execution timestamps when both are readable', () => {
    const run = timedRun({
      startedAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:01:30.000Z',
    });
    expect(wallTimeOf(run, 5)).toEqual({ wallTimeMs: 90_000, wallTimeSource: 'execution' });
  });

  it.each([
    ['missing', { startedAt: '2026-01-01T00:00:00.000Z' }],
    ['empty', { startedAt: '', finishedAt: '' }],
    ['invalid', { startedAt: 'nope', finishedAt: '2026-01-01T00:00:00.000Z' }],
    ['inverted', { startedAt: '2026-01-01T00:00:10.000Z', finishedAt: '2026-01-01T00:00:00.000Z' }],
  ])('falls back to the client timing when the execution timestamps are %s', (_, timestamps) => {
    expect(wallTimeOf(timedRun(timestamps), 1234)).toEqual({
      wallTimeMs: 1234,
      wallTimeSource: 'client',
    });
  });

  it('reports no wall time when neither source has one', () => {
    expect(wallTimeOf(timedRun({}))).toEqual({});
  });
});

describe('collectWorkerArtifacts', () => {
  it('carries step timings, wall time and the chain ids into the artifacts', async () => {
    const run = timedRun({
      startedAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:00:02.000Z',
      stepExecutions: [timedStep('emit_result', '2026-01-01T00:00:01.000Z')],
    });
    const artifacts = await collectWorkerArtifacts({
      client: { track: jest.fn() } as unknown as AttackDiscoveryWorkerClient,
      esClient: {} as Client,
      run,
      clientWallTimeMs: 99,
      chainAlertIds: ['c1', 'c2'],
      spaceId: 'space',
      seeded: {
        runMarker: 'marker',
        spaceId: 'space',
        goldIdBySeededId: new Map(),
        alertCount: 0,
        openAlertIds: [],
        worldDocs: [],
      },
      fetch: jest.fn() as unknown as HttpHandler,
      log: { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as unknown as ToolingLog,
    });

    expect(artifacts).toMatchObject({
      stepTimings: [{ stepId: 'emit_result', startedAt: '2026-01-01T00:00:01.000Z' }],
      wallTimeMs: 2000,
      wallTimeSource: 'execution',
      chainAlertIds: ['c1', 'c2'],
    });
  });

  it('wires the fingerprint split into the artifacts', async () => {
    const run = {
      id: 'run-1',
      status: 'completed',
      stepExecutions: [
        step('match_fingerprints', 'completed', {
          reviews: [{ attack_discovery_id: 'a', sibling_attack_discovery_ids: ['b'] }],
          attachments: [{ attack_discovery_id: 'b' }, { attack_discovery_id: 'c' }],
        }),
      ],
    } as unknown as WorkflowExecutionDto;

    const artifacts = await collectWorkerArtifacts({
      client: { track: jest.fn() } as unknown as AttackDiscoveryWorkerClient,
      esClient: {} as Client,
      run,
      spaceId: 'space',
      seeded: {
        runMarker: 'marker',
        spaceId: 'space',
        goldIdBySeededId: new Map(),
        alertCount: 0,
        openAlertIds: [],
        worldDocs: [],
      },
      fetch: jest.fn() as unknown as HttpHandler,
      log: { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as unknown as ToolingLog,
    });

    expect(artifacts).toMatchObject({
      fingerprintReviewedAttackIds: ['a'],
      fingerprintSiblingAttackIds: ['b'],
      fingerprintAttachCount: 2,
      fingerprintExistingAttachCount: 1,
    });
  });
  it('reads the persisted attacks from the index when the generation output carries none', async () => {
    const search = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _source: {
              'kibana.alert.uuid': 'a',
              'kibana.alert.attack_discovery.alert_ids': ['seeded-1'],
              'kibana.alert.attack_discovery.title': 'Chain',
            },
          },
        ],
      },
    });
    const run = {
      id: 'run-2',
      status: 'completed',
      stepExecutions: [
        step('run_generation', 'completed', { execution_uuids: ['u1'] }),
        step('match_fingerprints', 'completed', {
          reviews: [{ attack_discovery_id: 'a' }],
          attachments: [],
        }),
      ],
    } as unknown as WorkflowExecutionDto;

    const artifacts = await collectWorkerArtifacts({
      client: { track: jest.fn() } as unknown as AttackDiscoveryWorkerClient,
      esClient: { search, count: jest.fn().mockResolvedValue({ count: 1 }) } as unknown as Client,
      run,
      spaceId: 'space',
      seeded: {
        runMarker: 'marker',
        spaceId: 'space',
        goldIdBySeededId: new Map([['seeded-1', 'gold-1']]),
        alertCount: 0,
        openAlertIds: [],
        worldDocs: [],
      },
      fetch: jest.fn() as unknown as HttpHandler,
      log: { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as unknown as ToolingLog,
    });

    expect(artifacts.insights).toHaveLength(1);
    expect(artifacts.insights[0]).toMatchObject({ id: 'a', alertIds: ['gold-1'], title: 'Chain' });
    expect(search).toHaveBeenCalledTimes(1);
  });

  const evictedRun = (extra: unknown[], reviews: unknown[] = [{ attack_discovery_id: 'a' }]) =>
    ({
      id: 'run-3',
      status: 'completed',
      stepExecutions: [
        { id: 'g', stepId: 'run_generation', status: 'completed' },
        step('match_fingerprints', 'completed', { reviews, attachments: [] }),
        ...extra,
      ],
    }) as unknown as WorkflowExecutionDto;

  const collectEvicted = async (
    run: WorkflowExecutionDto,
    count: jest.Mock,
    search: jest.Mock = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _source: {
              'kibana.alert.uuid': 'a',
              'kibana.alert.rule.execution.uuid': 'u-doc',
            },
          },
        ],
      },
    })
  ) =>
    collectWorkerArtifacts({
      client: { track: jest.fn() } as unknown as AttackDiscoveryWorkerClient,
      esClient: {
        search,
        count,
      } as unknown as Client,
      run,
      spaceId: 'space',
      seeded: {
        runMarker: 'marker',
        spaceId: 'space',
        goldIdBySeededId: new Map(),
        alertCount: 0,
        openAlertIds: [],
        worldDocs: [],
      },
      fetch: jest.fn() as unknown as HttpHandler,
      log: { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as unknown as ToolingLog,
    });

  it('scopes the indexed count by the emit_result uuids when run_generation output was evicted', async () => {
    const count = jest.fn().mockResolvedValue({ count: 1 });
    const artifacts = await collectEvicted(
      evictedRun([step('emit_result', 'completed', { execution_uuids: 'u1, u2' })]),
      count
    );
    expect(artifacts.indexedAttackCount).toBe(1);
    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { terms: { 'kibana.alert.rule.execution.uuid': ['u1', 'u2'] } },
      })
    );
  });

  it('reads the persisted attacks by the emit_result uuids when the matcher returned no attack ids', async () => {
    const search = jest.fn().mockResolvedValue({
      hits: {
        hits: [
          {
            _source: {
              'kibana.alert.uuid': 'a',
              'kibana.alert.rule.execution.uuid': 'u1',
            },
          },
        ],
      },
    });
    const artifacts = await collectEvicted(
      evictedRun([step('emit_result', 'completed', { execution_uuids: 'u1, u2' })], []),
      jest.fn().mockResolvedValue({ count: 1 }),
      search
    );
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            should: [{ terms: { 'kibana.alert.rule.execution.uuid': ['u1', 'u2'] } }],
            minimum_should_match: 1,
          },
        },
      })
    );
    expect(artifacts.insights).toHaveLength(1);
    expect(artifacts.insights[0]).toMatchObject({ id: 'a' });
  });

  it('falls back to the uuids the persisted documents carry when no runner output has them', async () => {
    const count = jest.fn().mockResolvedValue({ count: 1 });
    const artifacts = await collectEvicted(evictedRun([]), count);
    expect(artifacts.indexedAttackCount).toBe(1);
    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { terms: { 'kibana.alert.rule.execution.uuid': ['u-doc'] } },
      })
    );
  });

  it.each(['', ' , '])(
    'falls back to the persisted documents uuids when the runner reported %p',
    async (reported) => {
      const count = jest.fn().mockResolvedValue({ count: 1 });
      const artifacts = await collectEvicted(
        evictedRun([step('emit_result', 'completed', { execution_uuids: reported })]),
        count
      );
      expect(artifacts.indexedAttackCount).toBe(1);
      expect(count).toHaveBeenCalledWith(
        expect.objectContaining({
          query: { terms: { 'kibana.alert.rule.execution.uuid': ['u-doc'] } },
        })
      );
    }
  );

  it.each([[[]], ['']])(
    'counts 0 when the runner reported an empty uuid list %p and nothing was persisted',
    async (reported) => {
      const count = jest.fn();
      const search = jest.fn().mockResolvedValue({ hits: { hits: [] } });
      const artifacts = await collectEvicted(
        evictedRun([step('emit_result', 'completed', { execution_uuids: reported })], []),
        count,
        search
      );
      expect(artifacts.indexedAttackCount).toBe(0);
      expect(count).not.toHaveBeenCalled();
    }
  );

  it('keeps the count unreadable when no runner output reported uuids and nothing was persisted', async () => {
    const count = jest.fn();
    const search = jest.fn().mockResolvedValue({ hits: { hits: [] } });
    const artifacts = await collectEvicted(evictedRun([], []), count, search);
    expect(artifacts.indexedAttackCount).toBeUndefined();
  });

  const emptySearch = () =>
    jest.fn().mockResolvedValue({ hits: { hits: [] } }) as unknown as jest.Mock;
  const collectGeneration = async (
    generationOutput: Record<string, unknown> | undefined,
    log: ToolingLog
  ) => {
    const run = {
      id: 'run-w',
      status: 'completed',
      stepExecutions: [
        generationOutput === undefined
          ? { id: 'g', stepId: 'run_generation', status: 'completed' }
          : step('run_generation', 'completed', generationOutput),
      ],
    } as unknown as WorkflowExecutionDto;
    return collectWorkerArtifacts({
      client: { track: jest.fn() } as unknown as AttackDiscoveryWorkerClient,
      esClient: { search: emptySearch() } as unknown as Client,
      run,
      spaceId: 'space',
      seeded: {
        runMarker: 'marker',
        spaceId: 'space',
        goldIdBySeededId: new Map(),
        alertCount: 0,
        openAlertIds: [],
        worldDocs: [],
      },
      fetch: jest.fn() as unknown as HttpHandler,
      log,
    });
  };

  it('does not warn when run_generation carried an empty attack_discoveries array', async () => {
    const log = { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as unknown as ToolingLog;
    await collectGeneration({ attack_discoveries: [] }, log);
    expect(log.warning).not.toHaveBeenCalledWith(expect.stringContaining('no attack_discoveries'));
  });

  it('warns when run_generation output carried no attack_discoveries field', async () => {
    const log = { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as unknown as ToolingLog;
    await collectGeneration({ execution_uuids: ['u1'] }, log);
    expect(log.warning).toHaveBeenCalledWith(
      expect.stringContaining('run_generation output carried no attack_discoveries')
    );
  });
});

describe('readGenerationFault', () => {
  const REFUSAL =
    'The model (.anthropic-claude-5.5-opus-chat_completion) refused to complete the response';
  const run = {
    id: 'run-1',
    status: 'completed',
    stepExecutions: [],
  } as unknown as WorkflowExecutionDto;
  const log = { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as unknown as ToolingLog;

  const runCompleted = (input: Record<string, unknown>): WorkerOutcomeEvent[] => [
    {
      stepId: 'report_run_completed',
      status: 'completed',
      runOutcome: String(input.run_outcome),
      input,
    },
  ];
  const allFailed = runCompleted({
    run_outcome: 'failed_all_batches',
    alerts_analyzed: 0,
    batches_total: 1,
    batches_failed: 1,
  });
  const batchChild = (
    errors: Array<string | undefined>,
    workflowId = BATCHED_GENERATION_WORKFLOW_ID
  ) => ({
    workflowId,
    executionId: 'child-1',
    status: 'completed',
    stepExecutions: errors.map((message) => ({
      stepId: 'run_batch',
      status: message ? 'failed' : 'completed',
      ...(message ? { error: { type: 'Error', message } } : {}),
    })),
  });
  const clientWith = (getChildren: jest.Mock) =>
    ({ getChildren }) as unknown as AttackDiscoveryWorkerClient;
  const read = (outcomes: WorkerOutcomeEvent[], getChildren = jest.fn()) =>
    readGenerationFault({ client: clientWith(getChildren), run, spaceId: 'space', outcomes, log });

  it('is refused when every failed batch was refused by the model', async () => {
    const getChildren = jest.fn().mockResolvedValue([batchChild([REFUSAL])]);
    await expect(read(allFailed, getChildren)).resolves.toEqual({
      kind: 'refused',
      message: REFUSAL,
    });
    expect(getChildren).toHaveBeenCalledWith('space', 'run-1');
  });

  describe('when every failed batch is the generation graph giving up on model output', () => {
    // The real run_batch error: the run step surfaces the generation execution's error, which
    // `extractGenerationWorkflowResult` prefixes with "Generation workflow failed: ".
    const HALLUCINATION_EXHAUSTED =
      'Generation workflow failed: Maximum hallucination failures (5) reached.';
    const ATTEMPTS_EXHAUSTED =
      'Maximum generation attempts (3) reached. Try sending fewer alerts to this model.';
    const twoFailed = () =>
      runCompleted({
        run_outcome: 'failed_all_batches',
        alerts_analyzed: 0,
        batches_total: 2,
        batches_failed: 2,
      });

    it('is exhausted when every failed batch was a hallucination-exhaustion error', async () => {
      const getChildren = jest.fn().mockResolvedValue([batchChild([HALLUCINATION_EXHAUSTED])]);
      await expect(read(allFailed, getChildren)).resolves.toEqual({
        kind: 'exhausted',
        message: HALLUCINATION_EXHAUSTED,
      });
    });

    it('is exhausted when the batch error carries the graph errors after the exhaustion line', async () => {
      // The producer appends the accumulated errors after the exhaustion message.
      const withErrors = `${HALLUCINATION_EXHAUSTED}\nError: alert batch 2 produced no attacks`;
      const getChildren = jest.fn().mockResolvedValue([batchChild([withErrors])]);
      await expect(read(allFailed, getChildren)).resolves.toMatchObject({ kind: 'exhausted' });
    });

    it('is failed when hallucination exhaustion is mixed with a refusal', async () => {
      const getChildren = jest
        .fn()
        .mockResolvedValue([batchChild([HALLUCINATION_EXHAUSTED, REFUSAL])]);
      await expect(read(twoFailed(), getChildren)).resolves.toMatchObject({ kind: 'failed' });
    });

    it('cites the mix when all readable batch errors mix refusal and hallucination exhaustion', async () => {
      const getChildren = jest
        .fn()
        .mockResolvedValue([batchChild([HALLUCINATION_EXHAUSTED]), batchChild([REFUSAL])]);
      await expect(read(twoFailed(), getChildren)).resolves.toEqual({
        kind: 'failed',
        message: 'mixed model refusal and hallucination exhaustion',
      });
    });

    it('is failed when hallucination exhaustion is mixed with an infrastructure error', async () => {
      const getChildren = jest
        .fn()
        .mockResolvedValue([batchChild([HALLUCINATION_EXHAUSTED, 'connector timed out'])]);
      await expect(read(twoFailed(), getChildren)).resolves.toMatchObject({ kind: 'failed' });
    });

    it('is failed, and still gates, when every batch hit the generation-attempt limit', async () => {
      // The attempt limit is deliberately not exhaustion-classified: `generationAttempts` also
      // counts connector exceptions raised before any model response, so reaching the limit does
      // not establish a model-output failure. An infra outage can produce exactly this run.
      const getChildren = jest.fn().mockResolvedValue([batchChild([ATTEMPTS_EXHAUSTED])]);
      await expect(read(allFailed, getChildren)).resolves.toEqual({
        kind: 'failed',
        message: ATTEMPTS_EXHAUSTED,
      });
    });

    it('does not classify a batch as exhausted when the hallucination phrase appears only in appended details', async () => {
      // The attempt-limit producer appends the accumulated errors after its headline; a phrase
      // echoed there must not classify the batch. The headline decides.
      const withDetail = `Generation workflow failed: Maximum generation attempts (3) reached. Try sending fewer alerts to this model.\nEarlier: Maximum hallucination failures (5) reached.`;
      const getChildren = jest.fn().mockResolvedValue([batchChild([withDetail])]);
      await expect(read(allFailed, getChildren)).resolves.toEqual({
        kind: 'failed',
        message: withDetail,
      });
    });

    it('classifies an unprefixed hallucination headline too', async () => {
      // The prefix is what the run step surfaces today; the unprefixed headline is the producer's
      // own text, so it still classifies if the wrapping ever changes.
      const getChildren = jest
        .fn()
        .mockResolvedValue([batchChild(['Maximum hallucination failures (5) reached.'])]);
      await expect(read(allFailed, getChildren)).resolves.toMatchObject({ kind: 'exhausted' });
    });

    it('is failed when a hallucination-exhaustion error is edited or truncated away from the producer text', async () => {
      const getChildren = jest
        .fn()
        .mockResolvedValue([batchChild(['Maximum hallucination failures reached'])]);
      await expect(read(allFailed, getChildren)).resolves.toMatchObject({ kind: 'failed' });
    });
  });

  it('is failed when a batch failed for another reason, citing that reason', async () => {
    const getChildren = jest.fn().mockResolvedValue([batchChild([REFUSAL, 'connector timed out'])]);
    await expect(read(allFailed, getChildren)).resolves.toEqual({
      kind: 'failed',
      message: 'connector timed out',
    });
  });

  it('ignores steps of children that are not the generation workflow', async () => {
    const getChildren = jest
      .fn()
      .mockResolvedValue([batchChild(['unrelated'], 'other-workflow'), batchChild([REFUSAL])]);
    await expect(read(allFailed, getChildren)).resolves.toMatchObject({ kind: 'refused' });
  });

  it('is failed, citing the missing count, when the children cannot be read', async () => {
    const getChildren = jest.fn().mockRejectedValue(new Error('404'));
    await expect(read(allFailed, getChildren)).resolves.toEqual({
      kind: 'failed',
      message: '0 of 1 batch errors readable',
    });
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('404'));
  });

  it('is failed, citing the missing count, when no batch error was readable', async () => {
    const getChildren = jest.fn().mockResolvedValue([batchChild([undefined])]);
    await expect(read(allFailed, getChildren)).resolves.toEqual({
      kind: 'failed',
      message: '0 of 1 batch errors readable',
    });
  });

  describe('when more than one batch failed', () => {
    const twoFailed = runCompleted({
      run_outcome: 'failed_all_batches',
      alerts_analyzed: 0,
      batches_total: 2,
      batches_failed: 2,
    });

    it('is refused when every failed batch has a readable refusal', async () => {
      const getChildren = jest.fn().mockResolvedValue([batchChild([REFUSAL, REFUSAL])]);
      await expect(read(twoFailed, getChildren)).resolves.toEqual({
        kind: 'refused',
        message: REFUSAL,
      });
    });

    it('is failed when one failed batch carries no readable error, citing the missing count', async () => {
      const getChildren = jest.fn().mockResolvedValue([batchChild([REFUSAL, undefined])]);
      await expect(read(twoFailed, getChildren)).resolves.toEqual({
        kind: 'failed',
        message: '1 of 2 batch errors readable',
      });
    });

    it('is failed when one failed batch is missing from the children, citing the missing count', async () => {
      const getChildren = jest.fn().mockResolvedValue([batchChild([REFUSAL])]);
      await expect(read(twoFailed, getChildren)).resolves.toEqual({
        kind: 'failed',
        message: '1 of 2 batch errors readable',
      });
    });

    it('is failed when a refusal is mixed with another failure, citing the other failure', async () => {
      const getChildren = jest
        .fn()
        .mockResolvedValue([batchChild([REFUSAL, 'connector timed out'])]);
      await expect(read(twoFailed, getChildren)).resolves.toEqual({
        kind: 'failed',
        message: 'connector timed out',
      });
    });
  });

  describe('when only some batches failed', () => {
    const partial = runCompleted({
      run_outcome: 'degraded_partial',
      alerts_analyzed: 56,
      batches_total: 2,
      batches_failed: 1,
    });

    it('is refused when every failed batch was refused by the model, naming the share', async () => {
      const getChildren = jest.fn().mockResolvedValue([batchChild([undefined, REFUSAL])]);
      await expect(read(partial, getChildren)).resolves.toEqual({
        kind: 'refused',
        message: `1 of 2 batches: ${REFUSAL}`,
      });
    });

    it.each([
      ['another failure', [undefined, 'connector timed out']],
      ['an unreadable failure', [undefined, undefined]],
      ['the generation-attempt limit', [undefined, 'Maximum generation attempts (3) reached.']],
    ])('is undefined when the failed batch was %s', async (_case, errors) => {
      const getChildren = jest.fn().mockResolvedValue([batchChild(errors)]);
      await expect(read(partial, getChildren)).resolves.toBeUndefined();
    });

    it('is undefined when the children cannot be read', async () => {
      const getChildren = jest.fn().mockRejectedValue(new Error('404'));
      await expect(read(partial, getChildren)).resolves.toBeUndefined();
    });
  });

  it('is empty when every batch succeeded over the alerts and found no attack', async () => {
    const getChildren = jest.fn();
    await expect(
      read(
        runCompleted({
          run_outcome: 'empty_no_attacks',
          alerts_analyzed: 10,
          batches_total: 1,
          batches_failed: 0,
        }),
        getChildren
      )
    ).resolves.toEqual({ kind: 'empty' });
    expect(getChildren).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a healthy run',
      { run_outcome: 'completed', alerts_analyzed: 10, batches_total: 1, batches_failed: 0 },
    ],
    [
      'some batches failed',
      { run_outcome: 'failed_all_batches', batches_total: 2, batches_failed: 1 },
    ],
    ['no batches ran', { run_outcome: 'failed_all_batches', batches_total: 0, batches_failed: 0 }],
    [
      'nothing was analyzed',
      { run_outcome: 'empty_no_attacks', alerts_analyzed: 0, batches_total: 1, batches_failed: 0 },
    ],
    [
      'an empty run with a failed batch',
      { run_outcome: 'empty_no_attacks', alerts_analyzed: 10, batches_total: 2, batches_failed: 1 },
    ],
  ])('is undefined for %s', async (_case, input) => {
    const getChildren = jest.fn();
    await expect(read(runCompleted(input), getChildren)).resolves.toBeUndefined();
    expect(getChildren).not.toHaveBeenCalled();
  });

  it('is undefined when the runner reported no outcome', async () => {
    await expect(read([])).resolves.toBeUndefined();
  });

  it('is wired into the collected artifacts', async () => {
    const reportStep = {
      ...step('report_run_completed', 'completed'),
      input: { run_outcome: 'failed_all_batches', batches_total: 1, batches_failed: 1 },
    } as unknown as WorkflowStepExecutionDto;
    const artifacts = await collectWorkerArtifacts({
      client: {
        track: jest.fn(),
        getChildren: jest.fn().mockResolvedValue([batchChild([REFUSAL])]),
      } as unknown as AttackDiscoveryWorkerClient,
      esClient: {} as Client,
      run: {
        id: 'run-1',
        status: 'completed',
        stepExecutions: [reportStep],
      } as unknown as WorkflowExecutionDto,
      spaceId: 'space',
      seeded: {
        runMarker: 'marker',
        spaceId: 'space',
        goldIdBySeededId: new Map(),
        alertCount: 0,
        openAlertIds: [],
        worldDocs: [],
      },
      fetch: jest.fn() as unknown as HttpHandler,
      log,
    });
    expect(artifacts.generationFault).toEqual({ kind: 'refused', message: REFUSAL });
  });
});

describe('collectWorkerArtifacts detached attachments', () => {
  it('tracks and settles run_attach executions so teardown cannot leave one running', async () => {
    const run = {
      id: 'run-1',
      status: 'completed',
      stepExecutions: [
        step('run_review', 'completed', { executionId: 'review-1' }),
        step('run_attach', 'completed', { executionId: 'attach-1' }),
        step('run_attach', 'completed', { executionId: 'attach-2' }),
        step('run_attach', 'failed'),
      ],
    } as unknown as WorkflowExecutionDto;
    const track = jest.fn();
    const poll = jest.fn().mockResolvedValue({
      execution: { id: 'x', status: 'completed', stepExecutions: [] },
    });

    await collectWorkerArtifacts({
      client: {
        track,
        poll,
        getChildren: jest.fn().mockResolvedValue([]),
      } as unknown as AttackDiscoveryWorkerClient,
      esClient: {} as Client,
      run,
      spaceId: 'space',
      seeded: {
        runMarker: 'marker',
        spaceId: 'space',
        goldIdBySeededId: new Map(),
        alertCount: 0,
        openAlertIds: [],
        worldDocs: [],
      },
      fetch: jest.fn() as unknown as HttpHandler,
      log: { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as unknown as ToolingLog,
    });

    expect(track.mock.calls.map(([, id]) => id)).toEqual(['review-1', 'attach-1', 'attach-2']);
    expect(poll.mock.calls.map(([arg]) => arg.executionId).sort()).toEqual([
      'attach-1',
      'attach-2',
      'review-1',
    ]);
  });

  describe('when an attach poll does not settle cleanly', () => {
    const collectWith = async (attachPoll: () => Promise<unknown>) => {
      const run = {
        id: 'run-1',
        status: 'completed',
        stepExecutions: [step('run_attach', 'completed', { executionId: 'attach-1' })],
      } as unknown as WorkflowExecutionDto;
      const warning = jest.fn();
      const artifacts = await collectWorkerArtifacts({
        client: {
          track: jest.fn(),
          poll: jest.fn(attachPoll),
          getChildren: jest.fn().mockResolvedValue([]),
        } as unknown as AttackDiscoveryWorkerClient,
        esClient: {} as Client,
        run,
        spaceId: 'space',
        seeded: {
          runMarker: 'marker',
          spaceId: 'space',
          goldIdBySeededId: new Map(),
          alertCount: 0,
          openAlertIds: [],
          worldDocs: [],
        },
        fetch: jest.fn() as unknown as HttpHandler,
        log: { info: jest.fn(), warning, debug: jest.fn() } as unknown as ToolingLog,
      });
      return { artifacts, warning };
    };

    it('does not fail collection when the poll rejects, and warns about it', async () => {
      const { artifacts, warning } = await collectWith(() =>
        Promise.reject(new Error('execution not found (404)'))
      );
      expect(artifacts.runnerExecutionId).toBe('run-1');
      expect(warning).toHaveBeenCalledWith(
        expect.stringMatching(/attach-1.*execution not found \(404\)/)
      );
    });

    it('does not fail collection when the poll times out, and warns about it', async () => {
      const { artifacts, warning } = await collectWith(() =>
        Promise.resolve({ execution: { id: 'attach-1', status: 'running' }, timedOutAfterMs: 5 })
      );
      expect(artifacts.runnerExecutionId).toBe('run-1');
      expect(warning).toHaveBeenCalledWith(expect.stringMatching(/attach-1.*did not settle/));
    });
  });
});
