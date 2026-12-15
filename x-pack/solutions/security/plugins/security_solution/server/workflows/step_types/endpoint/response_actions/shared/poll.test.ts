/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import { pollResponseAction } from './poll';
import { dispatchResponseAction } from './dispatch';
import { UNSUPPORTED_AGENT_CAPABILITY_RULE } from './errors';
import { ENDPOINT_ROUTE_ERROR_CODES } from '../../../../../endpoint/errors';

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

describe('result fields seam', () => {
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
    expect(toResultFields).toHaveBeenCalledWith({ pid: 42 });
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

describe('result fields mapper that throws', () => {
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

describe('dispatch error rules seam', () => {
  it('should forward rules after the history probe and make exactly one POST', async () => {
    callKibanaApi.mockResolvedValueOnce(reply({})).mockRejectedValueOnce(
      new KibanaApiCallError({
        status: 400,
        headers: {},
        message: 'unsupported',
        body: { attributes: { code: ENDPOINT_ROUTE_ERROR_CODES.UNSUPPORTED_AGENT_CAPABILITY } },
      })
    );
    expect(
      await dispatchResponseAction(
        { contextManager, logger },
        {
          path: '/test',
          stepId: 'test',
          privilege: 'canKillProcess',
          input: {
            endpointIds: ['a'],
            waitMs: 1000,
            body: { endpoint_ids: ['a'], agent_type: 'endpoint', parameters: { pid: 42 } },
          },
          errorRules: [UNSUPPORTED_AGENT_CAPABILITY_RULE],
        }
      )
    ).toMatchObject({
      kind: 'rejected',
      error: { details: { code: 'UNSUPPORTED_AGENT_CAPABILITY' } },
    });
    expect(callKibanaApi.mock.calls.map(([request]) => request.method)).toEqual(['GET', 'POST']);
    expect(callKibanaApi).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: expect.objectContaining({ parameters: { pid: 42 } }) })
    );
  });
});
