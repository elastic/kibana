/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  cancelExecutions,
  cleanupDreamingEventsExample,
  discardedCostUsd,
  dreamingEventsIds,
  findTranscriptExecution,
  inSpace,
  readKnowledge,
  readQuestion,
  runWithRetries,
} from './dreaming_events_task';
import type { DreamingEventsOutput } from './dreaming_events';
import type { StageSpend } from './spend';
import type { DreamingKbnClient } from './dreaming_events_task';

describe('dreamingEventsIds', () => {
  it('gives each question its own space, AI index, agent and sessions in a run', () => {
    const first = dreamingEventsIds('run1', 'gpt4_59149c77');
    const second = dreamingEventsIds('run1', '0862e8bf_abs');

    expect(first.spaceId).toBe('lme-ev-run1-gpt4-59149c77');
    expect(first.aiIndexId).toBe('lme-ev-run1-gpt4-59149c77');
    expect(second.spaceId).toBe('lme-ev-run1-0862e8bf-abs');
    expect(first.backingIndex).toBe('ai-index-idx-lme-ev-run1-gpt4-59149c77');
    expect(first.answerAgentId).toBe('lme-answer-run1-gpt4-59149c77');
    expect(first.sessionPrefix).toBe('lme-ev-run1-gpt4-59149c77-s');
    expect(first.spaceId).not.toBe(second.spaceId);
  });

  it('keeps two runs of the same question apart', () => {
    expect(dreamingEventsIds('run1', 'q').spaceId).not.toBe(dreamingEventsIds('run2', 'q').spaceId);
  });

  it('gives a new attempt new ids, since the events of the one before stay behind', () => {
    const first = dreamingEventsIds('run1', 'q', 0);
    const second = dreamingEventsIds('run1', 'q', 1);

    expect(first.aiIndexId).toBe(dreamingEventsIds('run1', 'q').aiIndexId);
    expect(second.aiIndexId).toBe(`${first.aiIndexId}-a1`);
    expect(second.spaceId).not.toBe(first.spaceId);
    expect(second.backingIndex).not.toBe(first.backingIndex);
    expect(second.answerAgentId).not.toBe(first.answerAgentId);
  });

  it('makes a space id Kibana accepts: lowercase letters, digits and hyphens', () => {
    expect(dreamingEventsIds('run1', 'Q_1.A').spaceId).toMatch(/^[a-z0-9-]+$/);
  });
});

describe('inSpace', () => {
  it('sends every request into the space, keeping the rest of the request', async () => {
    const request = jest.fn().mockResolvedValue({ data: {} });
    const scoped = inSpace({ request }, 'my-space');

    await scoped.request({
      method: 'POST',
      path: '/api/agent_builder/converse',
      headers: { a: 'b' },
      body: { x: 1 },
    });

    expect(request).toHaveBeenCalledWith({
      method: 'POST',
      path: '/s/my-space/api/agent_builder/converse',
      headers: { a: 'b' },
      body: { x: 1 },
    });
  });
});

describe('cleanupDreamingEventsExample', () => {
  const ids = dreamingEventsIds('run1', 'q1');
  const log = { warning: jest.fn() } as unknown as ToolingLog;

  beforeEach(() => jest.mocked(log.warning).mockClear());

  const clients = (spacesDelete: jest.Mock = jest.fn().mockResolvedValue({})) => {
    const request = jest.fn().mockResolvedValue({ data: {} });
    const esClient = {
      indices: { delete: jest.fn().mockResolvedValue({}) },
      deleteByQuery: jest.fn().mockResolvedValue({}),
    } as unknown as Client;
    const kbnClient: DreamingKbnClient & { spaces: { delete: jest.Mock; create: jest.Mock } } = {
      request,
      spaces: { delete: spacesDelete, create: jest.fn() },
    };
    return { kbnClient, esClient, request, spacesDelete };
  };

  it('removes the agent and AI index inside the space, then the space itself', async () => {
    const { kbnClient, esClient, request, spacesDelete } = clients();

    await cleanupDreamingEventsExample({ kbnClient, esClient, ids, log });

    expect(request.mock.calls.map(([{ method, path }]) => `${method} ${path}`)).toEqual([
      `DELETE /s/${ids.spaceId}/api/agent_builder/agents/${ids.answerAgentId}`,
      `DELETE /s/${ids.spaceId}/api/context_engine/ai_index/${ids.aiIndexId}?delete_knowledge_indicators=true&delete_automations=true`,
    ]);
    expect(esClient.indices.delete).toHaveBeenCalledWith(
      { index: ids.backingIndex },
      { ignore: [404] }
    );
    expect(spacesDelete).toHaveBeenCalledWith(ids.spaceId);
    expect(log.warning).not.toHaveBeenCalled();
  });

  it('tries every step even when some fail, and says which failed', async () => {
    const { kbnClient, esClient, request, spacesDelete } = clients(
      jest.fn().mockRejectedValue(new Error('space gone'))
    );
    request.mockRejectedValueOnce(new Error('agent gone')).mockResolvedValue({ data: {} });
    jest.mocked(esClient.deleteByQuery).mockRejectedValue(new Error('security_exception'));

    await cleanupDreamingEventsExample({ kbnClient, esClient, ids, log });

    expect(request).toHaveBeenCalledTimes(2);
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    expect(spacesDelete).toHaveBeenCalledTimes(1);
    expect(log.warning).toHaveBeenCalledTimes(3);
  });

  it('does not warn about what is already gone', async () => {
    const notFound = Object.assign(new Error('404 Not Found'), { status: 404 });
    const { kbnClient, esClient, request } = clients(jest.fn().mockRejectedValue(notFound));
    request.mockRejectedValue(notFound);

    await cleanupDreamingEventsExample({ kbnClient, esClient, ids, log });

    expect(log.warning).not.toHaveBeenCalled();
  });
});

const spendOf = (costUsd: number | null): StageSpend => ({
  inputTokens: 1,
  outputTokens: 1,
  cachedTokens: 0,
  costUsd,
  unpricedTokens: costUsd === null ? 1 : 0,
  models: [],
});

const failed = (overrides: Partial<DreamingEventsOutput> = {}): DreamingEventsOutput => ({
  finalResponse: null,
  taskStatus: 'error',
  errorMessage: 'Transcript dreaming ended failed',
  retryable: true,
  ...overrides,
});

const ok = (overrides: Partial<DreamingEventsOutput> = {}): DreamingEventsOutput => ({
  finalResponse: 'answer',
  taskStatus: 'ok',
  dreamingSpend: spendOf(1.1),
  ...overrides,
});

describe('discardedCostUsd', () => {
  it('adds up what the failed attempts cost, counting an attempt with no spend as nothing', () => {
    expect(discardedCostUsd([])).toBe(0);
    expect(
      discardedCostUsd([
        failed({ dreamingSpend: spendOf(0.5) }),
        failed(),
        failed({ dreamingSpend: spendOf(0.25) }),
      ])
    ).toBeCloseTo(0.75, 6);
  });

  it('counts the answers asked again inside an attempt too', () => {
    expect(
      discardedCostUsd([failed({ dreamingSpend: spendOf(0.5), discardedAnswerCostUsd: 0.25 })])
    ).toBeCloseTo(0.75, 6);
  });

  it('is unknown, not zero, when an attempt could not be priced', () => {
    expect(discardedCostUsd([failed({ dreamingSpend: spendOf(null) })])).toBeNull();
  });
});

describe('runWithRetries', () => {
  const sleep = jest.fn().mockResolvedValue(undefined);
  const takeRetry = jest.fn();

  beforeEach(() => {
    sleep.mockClear();
    takeRetry.mockReset().mockReturnValue({ waitMs: 7 });
  });

  it('returns the first attempt when it works, with nothing discarded', async () => {
    const run = jest.fn().mockResolvedValue(ok());

    const output = await runWithRetries({ run, takeRetry, sleep });

    expect(run).toHaveBeenCalledTimes(1);
    expect(takeRetry).not.toHaveBeenCalled();
    expect(output).toMatchObject({ taskStatus: 'ok', attempts: 1, discardedCostUsd: 0 });
  });

  it('tries again after a failure that can pass, waiting as the budget says, and scores only the last', async () => {
    const run = jest
      .fn()
      .mockResolvedValueOnce(failed({ dreamingSpend: spendOf(0.6) }))
      .mockResolvedValueOnce(ok({ dreamingSpend: spendOf(1.1) }));
    const onRetry = jest.fn();

    const output = await runWithRetries({ run, takeRetry, sleep, onRetry });

    expect(run.mock.calls.map(([attempt]) => attempt)).toEqual([0, 1]);
    expect(takeRetry).toHaveBeenCalledWith('Transcript dreaming ended failed');
    expect(sleep).toHaveBeenCalledWith(7);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(output.dreamingSpend?.costUsd).toBe(1.1);
    expect(output).toMatchObject({ taskStatus: 'ok', attempts: 2, discardedCostUsd: 0.6 });
    expect(output.retryDenied).toBeUndefined();
  });

  it('reports how every attempt ended, the failed ones and the last', async () => {
    const run = jest.fn().mockResolvedValueOnce(failed()).mockResolvedValueOnce(ok());
    const onAttempt = jest.fn();

    await runWithRetries({ run, takeRetry, sleep, onAttempt });

    expect(onAttempt.mock.calls.map(([{ taskStatus }]) => taskStatus)).toEqual(['error', 'ok']);
  });

  it('keeps the failure, and says why, when the budget has nothing left', async () => {
    takeRetry.mockReturnValue(undefined);
    const run = jest.fn().mockResolvedValue(failed());

    const output = await runWithRetries({ run, takeRetry, sleep });

    expect(run).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(output).toMatchObject({ taskStatus: 'error', attempts: 1, retryDenied: true });
  });

  it('adds what the last attempt spent on answers it asked again', async () => {
    const run = jest.fn().mockResolvedValue(ok({ discardedAnswerCostUsd: 0.8 }));

    const output = await runWithRetries({ run, takeRetry, sleep });

    expect(output.discardedCostUsd).toBeCloseTo(0.8, 6);
  });

  it('does not try again, or take from the budget, after a failure the code caused', async () => {
    const run = jest.fn().mockResolvedValue(failed({ retryable: false }));

    const output = await runWithRetries({ run, takeRetry, sleep });

    expect(run).toHaveBeenCalledTimes(1);
    expect(takeRetry).not.toHaveBeenCalled();
    expect(output).toMatchObject({ taskStatus: 'error', attempts: 1 });
    expect(output.retryDenied).toBeUndefined();
  });

  it('stops at the most attempts of a question, and keeps the last failure', async () => {
    const run = jest.fn().mockResolvedValue(failed({ dreamingSpend: spendOf(0.5) }));

    const output = await runWithRetries({ run, takeRetry, sleep, maxAttempts: 2 });

    expect(run).toHaveBeenCalledTimes(2);
    expect(takeRetry).toHaveBeenCalledTimes(1);
    expect(output).toMatchObject({ taskStatus: 'error', attempts: 2, discardedCostUsd: 0.5 });
  });
});

describe('readKnowledge', () => {
  const hit = (id: string, sessionIds: string[] = []) => ({
    _id: id,
    _source: {
      type: 'user_fact',
      content: `fact ${id}`,
      references: sessionIds.map((sessionId) => ({ uri: `session://p-s${sessionId}/1` })),
    },
  });

  const clientWithPages = (pages: Array<Array<ReturnType<typeof hit>>>) => {
    const scroll = jest.fn();
    pages
      .slice(1)
      .forEach((hits) => scroll.mockResolvedValueOnce({ _scroll_id: 's1', hits: { hits } }));
    scroll.mockResolvedValue({ _scroll_id: 's1', hits: { hits: [] } });
    const client = {
      indices: { refresh: jest.fn().mockResolvedValue({}) },
      search: jest.fn().mockResolvedValue({ _scroll_id: 's1', hits: { hits: pages[0] } }),
      scroll,
      clearScroll: jest.fn().mockResolvedValue({}),
    };
    return { client, esClient: client as unknown as Client };
  };

  it('reads every page, not only the first', async () => {
    const { client, esClient } = clientWithPages([
      [hit('a'), hit('b')],
      [hit('c'), hit('d')],
      [hit('e')],
    ]);

    const knowledge = await readKnowledge({ esClient, backingIndex: 'idx', sessionPrefix: 'p-s' });

    expect(knowledge.map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(client.scroll).toHaveBeenCalledTimes(3);
  });

  it('keeps the type, content and the sessions each item cites', async () => {
    const { esClient } = clientWithPages([[hit('a', ['1', '2'])]]);

    const [item] = await readKnowledge({ esClient, backingIndex: 'idx', sessionPrefix: 'p-s' });

    expect(item).toMatchObject({ id: 'a', type: 'user_fact', content: 'fact a' });
    expect(item.citedSessionIds).toEqual(['1', '2']);
  });

  it('reads only the knowledge that is live, not soft-deleted or expired', async () => {
    const { client, esClient } = clientWithPages([[hit('a')]]);

    await readKnowledge({ esClient, backingIndex: 'idx', sessionPrefix: 'p-s' });

    const { query } = client.search.mock.calls[0][0];
    const serialized = JSON.stringify(query);
    expect(serialized).toContain('governance.lifecycle.status');
    expect(serialized).toContain('"active"');
    expect(serialized).toContain('expires_at');
  });

  it('returns nothing for an index dreaming wrote nothing to', async () => {
    const { esClient } = clientWithPages([[]]);

    expect(await readKnowledge({ esClient, backingIndex: 'idx', sessionPrefix: 'p-s' })).toEqual(
      []
    );
  });

  it('clears the scroll, also when reading fails', async () => {
    const { client, esClient } = clientWithPages([[hit('a')]]);
    client.scroll.mockReset().mockRejectedValue(new Error('boom'));

    await expect(
      readKnowledge({ esClient, backingIndex: 'idx', sessionPrefix: 'p-s' })
    ).rejects.toThrow('boom');
    expect(client.clearScroll).toHaveBeenCalledWith({ scroll_id: 's1' });
  });

  it('fails instead of cutting the list off when dreaming wrote more than the ceiling', async () => {
    const page = Array.from({ length: 200 }, (_, index) => hit(`k${index}`));
    const { client, esClient } = clientWithPages([page]);
    client.scroll.mockReset().mockResolvedValue({ _scroll_id: 's1', hits: { hits: page } });

    await expect(
      readKnowledge({ esClient, backingIndex: 'idx', sessionPrefix: 'p-s' })
    ).rejects.toThrow('more than 2000 knowledge indicators');
  });
});

describe('cancelExecutions', () => {
  const log = { warning: jest.fn(), info: jest.fn() } as unknown as ToolingLog;
  const noSleep = jest.fn().mockResolvedValue(undefined);

  const clientWith = (statusesAfterCancel: Record<string, string[]>) => {
    const polls: Record<string, number> = {};
    const request = jest.fn(async ({ method, path }: { method: string; path: string }) => {
      const id = /executions\/([^/]+)/.exec(path)?.[1] ?? '';
      if (method === 'POST') {
        return { data: {} };
      }
      const sequence = statusesAfterCancel[id] ?? ['cancelled'];
      const index = Math.min(polls[id] ?? 0, sequence.length - 1);
      polls[id] = (polls[id] ?? 0) + 1;
      return { data: { status: sequence[index] } };
    });
    return { request, kbnClient: { request } as unknown as DreamingKbnClient };
  };

  beforeEach(() => jest.clearAllMocks());

  it('asks each running execution to stop, then waits until each has', async () => {
    const { request, kbnClient } = clientWith({ a: ['running', 'cancelled'], b: ['cancelled'] });

    const statuses = await cancelExecutions({
      kbnClient,
      ids: ['a', 'b'],
      log,
      sleep: noSleep,
    });

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', path: '/api/workflows/executions/a/cancel' })
    );
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', path: '/api/workflows/executions/b/cancel' })
    );
    expect(statuses.get('a')).toBe('cancelled');
    expect(statuses.get('b')).toBe('cancelled');
  });

  it('warns about one it could not cancel and still waits for the others', async () => {
    const request = jest.fn(async ({ method, path }: { method: string; path: string }) => {
      if (method === 'POST' && path.includes('/a/')) {
        throw new Error('forbidden');
      }
      return { data: { status: 'cancelled' } };
    });

    await cancelExecutions({
      kbnClient: { request } as unknown as DreamingKbnClient,
      ids: ['a', 'b'],
      log,
      sleep: noSleep,
    });

    expect(log.warning).toHaveBeenCalledWith(
      expect.stringContaining('Could not cancel dreaming execution a')
    );
  });

  it('gives up waiting after the time it is given', async () => {
    const { kbnClient } = clientWith({ a: ['running'] });

    const statuses = await cancelExecutions({
      kbnClient,
      ids: ['a'],
      log,
      waitMs: 0,
      sleep: noSleep,
    });

    expect(statuses.get('a')).toBeUndefined();
  });
});

describe('findTranscriptExecution', () => {
  it('finds the transcript dreaming workflow among the ones the run started', () => {
    const executions = [
      { workflow_id: 'system-context-engine-dreaming-x', execution_id: 'e1' },
      { workflow_id: 'system-context-engine-transcript-dreaming-x', execution_id: 'e2' },
    ];

    expect(findTranscriptExecution(executions).execution_id).toBe('e2');
  });

  it('says what it looked for and what the run started when the workflow is not there', () => {
    const executions = [
      { workflow_id: 'system-context-engine-session-dreaming-x', execution_id: 'e1' },
    ];

    expect(() => findTranscriptExecution(executions)).toThrow(
      "No workflow with 'transcript-dreaming' in its id was started. The run started: system-context-engine-session-dreaming-x"
    );
  });

  it('says so when the run started no workflows at all', () => {
    expect(() => findTranscriptExecution([])).toThrow('The run started: no workflows');
  });
});

describe('readQuestion', () => {
  it('returns the question and its date', () => {
    expect(
      readQuestion({ question: 'What is it?', questionDate: '2023/05/30 (Tue) 10:00' })
    ).toEqual({
      question: 'What is it?',
      questionDate: '2023/05/30 (Tue) 10:00',
    });
  });

  it.each([
    [undefined, 'The example has no question'],
    [{ questionDate: '2023/05/30' }, 'The example has no question'],
    [{ question: '   ', questionDate: '2023/05/30' }, 'The example has no question'],
    [{ question: 'What is it?' }, 'The example has no question date'],
  ])('names the problem instead of asking %j', (input, problem) => {
    expect(readQuestion(input)).toEqual({ problem });
  });
});
