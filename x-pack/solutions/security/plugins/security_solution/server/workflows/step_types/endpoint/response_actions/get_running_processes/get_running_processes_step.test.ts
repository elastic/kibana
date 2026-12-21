/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { GET_PROCESSES_ROUTE } from '../../../../../../common/endpoint/constants';
import {
  getRunningProcessesOutputSchema,
  type GetRunningProcessesInput,
  type getRunningProcessesInputSchema,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/get_running_processes/get_running_processes_step_common';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import type { ResponseActionStepState } from '../shared/dispatch';
import { createGetRunningProcessesStepDefinition } from './get_running_processes_step';

const apiError = (status: number, attributes?: object) =>
  new KibanaApiCallError({
    status,
    body: { message: 'refused', attributes },
    headers: {},
    message: 'refused',
  });
const reply = (data: object) => ({ status: 200, headers: {}, body: { data } });

describe('get running processes step', () => {
  let definition: ReturnType<typeof createGetRunningProcessesStepDefinition>;
  let context: StepHandlerContext<typeof getRunningProcessesInputSchema>;
  const callKibanaApi = jest.fn();
  const initialInput = { endpoint_ids: ['a'] };
  const posts = () =>
    callKibanaApi.mock.calls.filter(
      ([request]) => request.method === 'POST' && request.path === GET_PROCESSES_ROUTE
    );
  const start = async (input: GetRunningProcessesInput = initialInput) => {
    if (!definition.start) throw new Error('Missing start');
    const result = await definition.start({ ...context, input });
    if (result?.output)
      expect(getRunningProcessesOutputSchema.parse(result.output)).toEqual(result.output);
    return result;
  };
  const poll = async (state: ResponseActionStepState) => {
    const result = await definition.poll({ ...context, state, attempt: 1 });
    if (result?.output)
      expect(getRunningProcessesOutputSchema.parse(result.output)).toEqual(result.output);
    expect(result).not.toHaveProperty('error');
    return result;
  };
  const startDispatched = async () => {
    const result = await start();
    if (!result || !('state' in result) || !result.state) throw new Error('Missing state');
    return result.state;
  };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    callKibanaApi
      .mockReset()
      .mockImplementation(async ({ method }) =>
        method === 'POST' ? reply({ id: 'action-1', agents: ['a'] }) : reply({})
      );
    definition = createGetRunningProcessesStepDefinition();
    context = {
      input: { ...initialInput },
      rawInput: initialInput,
      config: {},
      stepId: 'ps',
      stepType: 'security.getRunningProcesses',
      abortSignal: new AbortController().signal,
      logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
      contextManager: {
        callKibanaApi,
        getFakeRequest: jest.fn(() => httpServerMock.createKibanaRequest()),
        getContext: jest.fn(),
        renderInputTemplate: (value) => value,
        getScopedEsClient: jest.fn(() => elasticsearchServiceMock.createElasticsearchClient()),
      },
    };
  });
  afterEach(() => jest.useRealTimers());

  it('dispatches without parameters and uses a 30 minute deadline', async () => {
    const state = await startDispatched();
    expect(posts()).toEqual([
      [
        {
          method: 'POST',
          path: GET_PROCESSES_ROUTE,
          headers: { 'elastic-api-version': '2023-10-31' },
          body: { endpoint_ids: ['a'], agent_type: 'endpoint' },
        },
      ],
    ]);
    expect(Date.parse(state.deadline_at) - Date.parse(state.started_at)).toBe(30 * 60_000);
    expect(definition.ceilings).toEqual(RESPONSE_ACTION_STEP_POLL_CEILINGS.retrieve);
    expect(definition.policy).toEqual(RESPONSE_ACTION_STEP_POLL_POLICY);
  });

  it.each([
    ['max_processes 0', { max_processes: 0 }],
    ['max_processes 1001', { max_processes: 1001 }],
    ['max_processes 1.5', { max_processes: 1.5 }],
    ['max_processes "abc"', { max_processes: 'abc' }],
    ['max_processes "0"', { max_processes: '0' }],
    ['max_processes "1001"', { max_processes: '1001' }],
    [
      '26 endpoint_ids',
      { endpoint_ids: Array.from({ length: 26 }, (_, index) => `host-${index}`) },
    ],
    ['wait_timeout 25h', { wait_timeout: '25h' }],
  ])('fails with INVALID_INPUT before making requests for %s', async (_label, invalid) => {
    expect(
      await start({ ...initialInput, ...invalid } as unknown as GetRunningProcessesInput)
    ).toMatchObject({
      error: { type: 'ValidationError', retryable: false, details: { code: 'INVALID_INPUT' } },
    });
    expect(callKibanaApi).not.toHaveBeenCalled();
  });

  it('refuses when the history probe returns 403', async () => {
    callKibanaApi.mockRejectedValueOnce(apiError(403));
    expect(await start()).toMatchObject({
      error: {
        details: {
          code: 'MISSING_PRIVILEGE',
          privilege: 'canReadActionsLogManagement',
        },
      },
    });
    expect(posts()).toHaveLength(0);
  });

  it('maps POST 403 to the running processes privilege', async () => {
    callKibanaApi.mockResolvedValueOnce(reply({})).mockRejectedValueOnce(apiError(403));
    expect(await start()).toMatchObject({
      error: {
        type: 'PermissionError',
        details: {
          code: 'MISSING_PRIVILEGE',
          privilege: 'canGetRunningProcesses',
          status: 403,
        },
      },
    });
  });

  it.each([10, '10', undefined, 0, 'abc'])('resolves the terminal cap %j', async (maxProcesses) => {
    const state = await startDispatched();
    Object.assign(context.input, { max_processes: maxProcesses });
    callKibanaApi.mockResolvedValueOnce(
      reply({
        agents: ['a'],
        agentType: 'endpoint',
        agentState: { a: { isCompleted: true, wasSuccessful: true } },
        outputs: {
          a: { content: { entries: Array.from({ length: 150 }, (_, pid) => ({ pid })) } },
        },
      })
    );
    const result = await poll(state);
    expect(result?.output?.results[0]).toMatchObject({ process_count: 150 });
    expect(result?.output?.results[0]).toHaveProperty('processes', expect.any(Array));
    expect(getRunningProcessesOutputSchema.parse(result?.output).results[0].processes).toHaveLength(
      maxProcesses === 10 || maxProcesses === '10' ? 10 : 100
    );
  });

  it('returns partial with process fields only on the successful host', async () => {
    callKibanaApi.mockImplementation(async ({ method }) =>
      method === 'POST' ? reply({ id: 'action-1', agents: ['a', 'b'] }) : reply({})
    );
    const started = await start({ endpoint_ids: ['a', 'b'] });
    if (!started || !('state' in started) || !started.state) throw new Error('Missing state');
    callKibanaApi.mockResolvedValueOnce(
      reply({
        agents: ['a', 'b'],
        agentType: 'endpoint',
        agentState: {
          a: { isCompleted: true, wasSuccessful: true },
          b: { isCompleted: true, wasSuccessful: false },
        },
        outputs: {
          a: { content: { entries: [{ pid: '42' }] } },
          b: { content: { entries: [{ pid: '43' }] } },
        },
      })
    );
    const result = await poll(started.state);
    expect(result?.output).toMatchObject({
      status: 'partial',
      results: [
        { endpoint_id: 'a', process_count: 1, processes: [{ pid: '42', user: '', command: '' }] },
        { endpoint_id: 'b', status: 'failed' },
      ],
    });
    expect(result?.output?.results[1]).not.toHaveProperty('processes');
  });
});
