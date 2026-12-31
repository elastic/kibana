/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { ToResultFieldsContext } from './poll';
import { pollResponseAction } from './poll';

const state = {
  action_id: 'action-1',
  started_at: '2026-12-01T00:00:00.000Z',
  deadline_at: '2099-12-01T00:15:00.000Z',
  endpoint_ids: ['a', 'b', 'c'],
  dispatched_endpoint_ids: ['a', 'b'],
};
const callKibanaApi = jest.fn();
const contextManager = {
  callKibanaApi,
  getFakeRequest: jest.fn(() => httpServerMock.createKibanaRequest()),
  getContext: jest.fn(),
  renderInputTemplate: <T>(value: T): T => value,
  getScopedEsClient: jest.fn(() => elasticsearchServiceMock.createElasticsearchClient()),
};
const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
const context = {
  contextManager,
  logger,
  state,
  input: { endpoint_ids: state.endpoint_ids },
  attempt: 1,
  abortSignal: new AbortController().signal,
};
const data = {
  agents: ['a', 'b'],
  agentType: 'endpoint',
  agentState: {
    a: { isCompleted: true, wasSuccessful: false },
    b: { isCompleted: true, wasSuccessful: true },
  },
  outputs: { a: { content: { pid: 42 } }, c: { content: { pid: 99 } } },
};
const reply = (details: object) => ({ status: 200, headers: {}, body: { data: details } });

beforeEach(() => callKibanaApi.mockReset());

describe('pollResponseAction result fields', () => {
  it('should enrich only terminal non-dropped results with content and protect shared keys', async () => {
    callKibanaApi.mockResolvedValue(reply(data));
    const toResultFields = jest.fn(() => ({
      pid: 42,
      status: 'success',
      endpoint_id: 'wrong',
      agent_type: 'wrong',
    }));
    const result = await pollResponseAction(context, { stepId: 'test', toResultFields });
    expect(result).toMatchObject({
      output: {
        results: [
          { endpoint_id: 'a', agent_type: 'endpoint', status: 'failed', pid: 42 },
          { endpoint_id: 'b', status: 'success' },
          { endpoint_id: 'c', status: 'dropped' },
        ],
      },
    });
    if (!('output' in result)) throw new Error('Missing output');
    expect(result.output.results[1]).not.toHaveProperty('pid');
    expect(result.output.results[2]).not.toHaveProperty('pid');
    expect(toResultFields).toHaveBeenCalledTimes(1);
    expect(toResultFields).toHaveBeenCalledWith(
      { pid: 42 },
      {
        actionId: state.action_id,
        endpointId: 'a',
        status: 'failed',
        budget: { remainingBytes: 8 * 1024 * 1024 },
      }
    );
  });

  it('should keep continuation state and a failed final read free of extra fields', async () => {
    callKibanaApi.mockResolvedValue(
      reply({ ...data, agentState: { ...data.agentState, b: { isCompleted: false } } })
    );
    const toResultFields = jest.fn(() => ({ pid: 42 }));
    const result = await pollResponseAction(context, { stepId: 'test', toResultFields });
    expect(toResultFields).not.toHaveBeenCalled();
    if (!('state' in result) || !result.state) throw new Error('Missing state');
    for (const host of result.state.last_results ?? []) expect(host).not.toHaveProperty('pid');
    callKibanaApi.mockRejectedValue(
      new KibanaApiCallError({ status: 403, body: {}, headers: {}, message: 'denied' })
    );
    const final = await pollResponseAction(
      { ...context, state: result.state },
      { stepId: 'test', toResultFields }
    );
    expect(final).toMatchObject({
      output: { error_code: 'STATUS_UNREADABLE_FORBIDDEN', results: result.state.last_results },
    });
    expect(toResultFields).not.toHaveBeenCalled();
  });
});

describe('pollResponseAction result fields mapper that throws', () => {
  const throwingMapper = jest.fn(() => {
    throw new Error('bad agent content');
  });

  it('should keep polling while the deadline has not passed and not drop the action state', async () => {
    callKibanaApi.mockResolvedValue(reply(data));
    const result = await pollResponseAction(context, {
      stepId: 'test',
      toResultFields: throwingMapper,
    });
    expect(result).toHaveProperty('nextPollDelayMs');
    expect(result).not.toHaveProperty('output');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('bad agent content'));
  });

  it('should end with a terminal output instead of throwing once the deadline has passed', async () => {
    callKibanaApi.mockResolvedValue(reply(data));
    const result = await pollResponseAction(
      { ...context, state: { ...state, deadline_at: '2000-01-01T00:00:00.000Z' } },
      { stepId: 'test', toResultFields: throwingMapper }
    );
    expect(result).toMatchObject({ output: { action_ids: ['action-1'] } });
  });
});

describe('shared terminal result budget', () => {
  it('passes one mutable budget to hosts in input order and permits arrays', async () => {
    callKibanaApi.mockResolvedValue(
      reply({
        ...data,
        outputs: { a: { content: {} }, b: { content: {} } },
      })
    );
    const remaining: number[] = [];
    const toResultFields = jest.fn((_content: unknown, { budget }: ToResultFieldsContext) => {
      remaining.push(budget.remainingBytes);
      budget.remainingBytes -= 10;
      return { processes: [{ pid: '42' }] };
    });
    const result = await pollResponseAction(context, { stepId: 'test', toResultFields });
    expect(remaining).toEqual([8 * 1024 * 1024, 8 * 1024 * 1024 - 10]);
    expect(toResultFields.mock.calls.map(([, ctx]) => ctx.status)).toEqual(['failed', 'success']);
    expect(toResultFields.mock.calls[0][1].budget).toBe(toResultFields.mock.calls[1][1].budget);
    expect(result).toMatchObject({
      output: {
        results: [
          { endpoint_id: 'a', processes: [{ pid: '42' }] },
          { endpoint_id: 'b', processes: [{ pid: '42' }] },
          { endpoint_id: 'c' },
        ],
      },
    });
  });
});

describe('oversized action details', () => {
  it.each([false, true])('ends immediately with stored success=%s', async (success) => {
    callKibanaApi.mockRejectedValue(
      Object.assign(new Error('too large'), {
        name: 'CallKibanaApiResponseTooLargeError',
        limitBytes: 10 * 1024 * 1024,
      })
    );
    const lastResults = [
      {
        endpoint_id: 'a',
        agent_type: 'endpoint' as const,
        status: success ? ('success' as const) : ('pending' as const),
      },
    ];
    const result = await pollResponseAction(
      { ...context, state: { ...state, last_results: lastResults } },
      { stepId: 'test' }
    );
    expect(result).toMatchObject({
      output: {
        status: success ? 'partial' : 'failed',
        error_code: 'RESULT_TOO_LARGE',
        action_ids: ['action-1'],
        results: lastResults,
      },
    });
    expect(result).not.toHaveProperty('nextPollDelayMs');
  });

  it('does not match the name without the engine limit marker', async () => {
    callKibanaApi.mockRejectedValue(
      Object.assign(new Error('unrelated'), {
        name: 'CallKibanaApiResponseTooLargeError',
      })
    );
    expect(await pollResponseAction(context, { stepId: 'test' })).not.toHaveProperty('output');
  });

  it('preserves abort handling for oversized reads', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = Object.assign(new Error('too large'), {
      name: 'CallKibanaApiResponseTooLargeError',
      limitBytes: 10,
    });
    callKibanaApi.mockRejectedValue(error);
    await expect(
      pollResponseAction({ ...context, abortSignal: controller.signal }, { stepId: 'test' })
    ).rejects.toBe(error);
  });
});
