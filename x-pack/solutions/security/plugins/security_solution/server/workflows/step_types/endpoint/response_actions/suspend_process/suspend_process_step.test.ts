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
import { SUSPEND_PROCESS_ROUTE } from '../../../../../../common/endpoint/constants';
import {
  suspendProcessOutputSchema,
  type SuspendProcessInput,
  type suspendProcessInputSchema,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/suspend_process/suspend_process_step_common';
import { ENDPOINT_ROUTE_ERROR_CODES } from '../../../../../endpoint/errors';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import type { ResponseActionStepState } from '../shared/dispatch';
import { createSuspendProcessStepDefinition } from './suspend_process_step';

const apiError = (status: number, attributes?: object) =>
  new KibanaApiCallError({
    status,
    body: { message: 'refused', attributes },
    headers: {},
    message: 'refused',
  });
const reply = (data: object) => ({ status: 200, headers: {}, body: { data } });

describe('suspend process step', () => {
  let definition: ReturnType<typeof createSuspendProcessStepDefinition>;
  let context: StepHandlerContext<typeof suspendProcessInputSchema>;
  const callKibanaApi = jest.fn();
  const initialInput = { endpoint_ids: ['a'], pid: 1234 };
  const posts = () =>
    callKibanaApi.mock.calls.filter(
      ([request]) => request.method === 'POST' && request.path === SUSPEND_PROCESS_ROUTE
    );
  const start = async (input: SuspendProcessInput = initialInput) => {
    if (!definition.start) throw new Error('Missing start');
    const result = await definition.start({ ...context, input });
    if (result?.output)
      expect(suspendProcessOutputSchema.parse(result.output)).toEqual(result.output);
    return result;
  };
  const poll = async (state: ResponseActionStepState) => {
    const result = await definition.poll({ ...context, state, attempt: 1 });
    if (result?.output)
      expect(suspendProcessOutputSchema.parse(result.output)).toEqual(result.output);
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
    definition = createSuspendProcessStepDefinition();
    context = {
      input: initialInput,
      rawInput: initialInput,
      config: {},
      stepId: 'suspend',
      stepType: 'security.suspendProcess',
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

  it.each([
    [{ pid: 1234 }, { pid: 1234 }],
    [{ entity_id: 'ent-1' }, { entity_id: 'ent-1' }],
    [{ pid: 5, kill_descendants: true }, { pid: 5 }],
    [{ pid: '1234' }, { pid: 1234 }],
  ])('sends exactly one suspend request for %j', async (target, parameters) => {
    const state = await (async () => {
      const result = await start({
        endpoint_ids: ['a'],
        comment: 'c',
        alert_ids: ['alert'],
        case_ids: ['case'],
        ...target,
      });
      if (!result || !('state' in result) || !result.state) throw new Error('Missing state');
      return result.state;
    })();
    expect(posts()).toEqual([
      [
        {
          method: 'POST',
          path: SUSPEND_PROCESS_ROUTE,
          headers: { 'elastic-api-version': '2023-10-31' },
          body: {
            endpoint_ids: ['a'],
            agent_type: 'endpoint',
            comment: 'c',
            alert_ids: ['alert'],
            case_ids: ['case'],
            parameters,
          },
        },
      ],
    ]);
    expect(Date.parse(state.deadline_at) - Date.parse(state.started_at)).toBe(15 * 60_000);
    expect(context.contextManager.getFakeRequest).not.toHaveBeenCalled();
    expect(context.contextManager.getContext).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { pid: 12, entity_id: 'abc' },
    { pid: '12a' },
    { pid: '0' },
    { pid: '-1' },
    { pid: '1.5' },
    { pid: 1.5 },
    { entity_id: ' ' },
  ])('rejects invalid target %j before making requests', async (target) => {
    expect(await start({ endpoint_ids: ['a'], ...target })).toMatchObject({
      error: { type: 'ValidationError', retryable: false, details: { code: 'INVALID_INPUT' } },
    });
    expect(callKibanaApi).not.toHaveBeenCalled();
  });

  it.each([{}, { pid: 12, entity_id: 'abc' }])(
    'reports the exactly-one rule on the pid field for %j',
    async (target) => {
      expect(await start({ endpoint_ids: ['a'], ...target })).toMatchObject({
        error: { message: 'Invalid input: pid: Set exactly one of pid or entity_id.' },
      });
    }
  );

  it.each([{ pid: 12 }, { entity_id: 'ent-1' }])(
    'rejects more than one endpoint id with %j before making requests',
    async (target) => {
      expect(await start({ endpoint_ids: ['a', 'b'], ...target })).toMatchObject({
        error: {
          details: { code: 'INVALID_INPUT' },
          message: expect.stringMatching(/^Invalid input: endpoint_ids: /),
        },
      });
      expect(callKibanaApi).not.toHaveBeenCalled();
    }
  );

  it('rejects a 16-digit pid string that is not a safe integer before making requests', async () => {
    expect(await start({ endpoint_ids: ['a'], pid: '9999999999999999' })).toMatchObject({
      error: { details: { code: 'INVALID_INPUT' } },
    });
    expect(callKibanaApi).not.toHaveBeenCalled();
  });

  it('rejects unsupported agents before making requests', async () => {
    expect(await start({ ...initialInput, agent_type: 'sentinel_one' })).toMatchObject({
      error: { details: { code: 'UNSUPPORTED_AGENT_TYPE_COMMAND' } },
    });
    expect(callKibanaApi).not.toHaveBeenCalled();
  });

  it('refuses before dispatch when the history probe returns 403', async () => {
    callKibanaApi.mockRejectedValueOnce(apiError(403));
    expect(await start()).toMatchObject({
      error: { details: { code: 'MISSING_PRIVILEGE', privilege: 'canReadActionsLogManagement' } },
    });
    expect(posts()).toHaveLength(0);
    expect(callKibanaApi).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])(
    'maps POST %s to the route privilege without polling or retrying',
    async (status) => {
      callKibanaApi.mockResolvedValueOnce(reply({})).mockRejectedValueOnce(apiError(status));
      expect(await start()).toMatchObject({
        error: {
          type: 'PermissionError',
          retryable: false,
          details: { code: 'MISSING_PRIVILEGE', privilege: 'canSuspendProcess', status },
        },
      });
      expect(posts()).toHaveLength(1);
      expect(callKibanaApi).toHaveBeenCalledTimes(2);
    }
  );

  it.each([
    [
      { code: ENDPOINT_ROUTE_ERROR_CODES.UNSUPPORTED_AGENT_CAPABILITY },
      'UNSUPPORTED_AGENT_CAPABILITY',
    ],
    [undefined, 'REQUEST_REJECTED'],
  ])('maps POST 400 attributes %j without polling', async (attributes, code) => {
    callKibanaApi.mockResolvedValueOnce(reply({})).mockRejectedValueOnce(apiError(400, attributes));
    expect(await start()).toMatchObject({
      error: { type: 'ValidationError', retryable: false, details: { code, status: 400 } },
    });
    expect(posts()).toHaveLength(1);
    expect(callKibanaApi).toHaveBeenCalledTimes(2);
  });

  it('returns a terminal output if history access is lost after dispatch', async () => {
    const state = await startDispatched();
    callKibanaApi.mockRejectedValueOnce(apiError(403));
    expect(await poll(state)).toMatchObject({
      output: {
        status: 'failed',
        error_code: 'STATUS_UNREADABLE_FORBIDDEN',
        action_ids: ['action-1'],
      },
    });
    expect(posts()).toHaveLength(1);
  });

  it('adds only reported process fields to the terminal result', async () => {
    const state = await startDispatched();
    callKibanaApi.mockResolvedValueOnce(
      reply({
        agents: ['a'],
        agentType: 'endpoint',
        agentState: { a: { isCompleted: true, wasSuccessful: true } },
        outputs: {
          a: {
            content: { code: 'ok', pid: 42, entity_id: 'e-42', command: '/bin/x', descendants: [] },
          },
        },
      })
    );
    const result = await poll(state);
    expect(result).toMatchObject({ output: { status: 'success' } });
    expect(result?.output?.results).toEqual([
      {
        endpoint_id: 'a',
        agent_type: 'endpoint',
        status: 'success',
        pid: 42,
        entity_id: 'e-42',
        command: '/bin/x',
      },
    ]);
    expect(posts()).toHaveLength(1);
  });

  it('reports failed without process fields when the host does not find the process', async () => {
    const state = await startDispatched();
    callKibanaApi.mockResolvedValueOnce(
      reply({
        agents: ['a'],
        agentType: 'endpoint',
        agentState: {
          a: { isCompleted: true, wasSuccessful: false, errors: ['process not found'] },
        },
        outputs: {
          a: { content: { code: 'ra_suspend-process_error_not-found' } },
        },
      })
    );
    const result = await poll(state);
    expect(result).toMatchObject({ output: { status: 'failed' } });
    expect(result?.output?.results).toEqual([
      expect.objectContaining({ endpoint_id: 'a', status: 'failed' }),
    ]);
    expect(result?.output?.results[0]).not.toHaveProperty('pid');
    expect(result?.output?.results[0]).not.toHaveProperty('entity_id');
    expect(result?.output?.results[0]).not.toHaveProperty('command');
    expect(posts()).toHaveLength(1);
  });

  it('returns timed_out without a second POST when the host is still pending at the deadline', async () => {
    const state = await startDispatched();
    jest.setSystemTime(Date.parse(state.deadline_at) + 1);
    callKibanaApi.mockResolvedValueOnce(
      reply({
        agents: ['a'],
        agentType: 'endpoint',
        agentState: { a: { isCompleted: false } },
      })
    );
    expect(await poll(state)).toMatchObject({
      output: {
        status: 'timed_out',
        action_ids: ['action-1'],
        results: [expect.objectContaining({ endpoint_id: 'a', status: 'pending' })],
      },
    });
    expect(posts()).toHaveLength(1);
  });

  it('keeps polling after a transient status read error before the deadline', async () => {
    const state = await startDispatched();
    callKibanaApi.mockRejectedValueOnce(apiError(503));
    const result = await poll(state);
    expect(result).toHaveProperty('nextPollDelayMs');
    expect(result).not.toHaveProperty('output');
    expect(posts()).toHaveLength(1);
  });

  it('uses shared confirm polling settings', () => {
    expect(definition.policy).toEqual(RESPONSE_ACTION_STEP_POLL_POLICY);
    expect(definition.ceilings).toEqual(RESPONSE_ACTION_STEP_POLL_CEILINGS.confirm);
    expect(definition.onCancel).toBeUndefined();
  });
});
