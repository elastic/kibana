/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { responseActionStepOutputSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import type {
  ReleaseHostInput,
  releaseHostInputSchema,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/release_host/release_host_step_common';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import { createReleaseHostStepDefinition } from './release_host_step';
import type { ResponseActionStepState } from '../shared/dispatch';

const apiError = (status: number, message = 'refused', attributes?: object) =>
  new KibanaApiCallError({ status, body: { message, attributes }, headers: {}, message });
const reply = (data: object) => ({ status: 200, headers: {}, body: { data } });

describe('release host step', () => {
  describe('createReleaseHostStepDefinition', () => {
    let definition: ReturnType<typeof createReleaseHostStepDefinition>;
    let context: StepHandlerContext<typeof releaseHostInputSchema>;
    const callKibanaApi = jest.fn();
    // The pre-dispatch history-read probe (GET /api/endpoint/action) is kept apart from the POST and poll calls.
    const historyProbe = jest.fn();
    const routeApiCall = (request: { method: string; path: string }) =>
      request.method === 'GET' && request.path === '/api/endpoint/action'
        ? historyProbe(request)
        : callKibanaApi(request);
    const initialInput = { endpoint_ids: ['a', 'b'] };
    const start = async (input: ReleaseHostInput = initialInput) => {
      if (!definition.start) throw new Error('Missing start');
      const result = await definition.start({ ...context, input });
      if (result?.output)
        expect(responseActionStepOutputSchema.parse(result.output)).toEqual(result.output);
      return result;
    };
    const state: ResponseActionStepState = {
      action_id: 'action-1',
      started_at: '2026-12-01T00:00:00.000Z',
      deadline_at: '2026-12-01T00:15:00.000Z',
      endpoint_ids: ['a', 'b'],
      dispatched_endpoint_ids: ['a'],
    };
    const poll = async (savedState: ResponseActionStepState | undefined = state) => {
      const result = await definition.poll({
        ...context,
        input: initialInput,
        state: savedState,
        attempt: 2,
      });
      if (result?.output)
        expect(responseActionStepOutputSchema.parse(result.output)).toEqual(result.output);
      expect(result).not.toHaveProperty('error');
      return result;
    };
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date(state.started_at));
      callKibanaApi.mockReset();
      historyProbe.mockReset().mockResolvedValue(reply({}));
      definition = createReleaseHostStepDefinition();
      context = {
        input: initialInput,
        rawInput: initialInput,
        config: {},
        stepId: 'release',
        stepType: 'security.releaseHost',
        abortSignal: new AbortController().signal,
        logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
        contextManager: {
          callKibanaApi: routeApiCall,
          getFakeRequest: jest.fn(() => httpServerMock.createKibanaRequest()),
          getContext: jest.fn(),
          renderInputTemplate: (value) => value,
          getScopedEsClient: jest.fn(() => elasticsearchServiceMock.createElasticsearchClient()),
        },
      };
    });
    afterEach(() => jest.useRealTimers());

    it('should set the deadline 15 minutes after the request was sent when wait_timeout is omitted', async () => {
      callKibanaApi.mockResolvedValue(reply({ id: 'action-1', agents: ['a'] }));
      const started = await start();
      if (!started || !('state' in started) || !started.state) throw new Error('Missing state');
      expect(Date.parse(started.state.deadline_at) - Date.parse(started.state.started_at)).toBe(
        15 * 60_000
      );
    });

    it.each([
      [['a', 'b'], 'success', []],
      [['a'], 'partial', ['b']],
    ] as const)('should report %s dispatched hosts as %s', async (agents, status, dropped) => {
      callKibanaApi.mockResolvedValueOnce(reply({ id: 'action-1', agents }));
      const started = await start();
      expect(started).toMatchObject({ state: { action_id: 'action-1' } });
      expect(started).not.toHaveProperty('output');
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
      expect(callKibanaApi).toHaveBeenCalledWith({
        method: 'POST',
        path: '/api/endpoint/action/unisolate',
        headers: { 'elastic-api-version': '2023-10-31' },
        body: { ...initialInput, agent_type: 'endpoint' },
      });
      if (!started || !('state' in started) || !started.state) throw new Error('Missing state');
      callKibanaApi.mockResolvedValueOnce(
        reply({
          agents,
          agentType: 'endpoint',
          agentState: Object.fromEntries(
            agents.map((id) => [id, { isCompleted: true, wasSuccessful: true }])
          ),
        })
      );
      expect(await poll(started.state)).toMatchObject({
        output: {
          status,
          action_ids: ['action-1'],
          dropped_endpoint_ids: dropped,
          results: initialInput.endpoint_ids.map((endpoint_id) => ({
            endpoint_id,
            status: agents.some((id) => id === endpoint_id) ? 'success' : 'dropped',
          })),
        },
      });
      expect(callKibanaApi).toHaveBeenCalledTimes(2);
      expect(callKibanaApi).toHaveBeenLastCalledWith({
        method: 'GET',
        path: '/api/endpoint/action/action-1',
        headers: { 'elastic-api-version': '2023-10-31' },
      });
    });

    it.each([
      [400, 'REQUEST_REJECTED', 'ValidationError'],
      [403, 'MISSING_PRIVILEGE', 'PermissionError'],
    ] as const)(
      'should reject POST HTTP %s without polling or retrying',
      async (status, code, type) => {
        callKibanaApi.mockRejectedValue(apiError(status));
        expect(await start()).toMatchObject({
          error: {
            type,
            retryable: false,
            details: {
              code,
              status,
              ...(status === 403 ? { privilege: 'canUnIsolateHost' } : {}),
            },
          },
        });
        expect(callKibanaApi).toHaveBeenCalledTimes(1);
      }
    );

    it('should probe history read access first and send nothing when it is refused', async () => {
      historyProbe.mockRejectedValue(apiError(403, 'denied'));
      expect(await start()).toMatchObject({
        error: {
          type: 'PermissionError',
          retryable: false,
          details: { code: 'MISSING_PRIVILEGE', privilege: 'canReadActionsLogManagement' },
        },
      });
      expect(historyProbe).toHaveBeenCalledWith({
        method: 'GET',
        path: '/api/endpoint/action',
        headers: { 'elastic-api-version': '2023-10-31' },
        query: { page: 1, pageSize: 1 },
      });
      expect(callKibanaApi).not.toHaveBeenCalled();
    });

    it('should still dispatch when the history probe fails for a reason other than authorization', async () => {
      historyProbe.mockRejectedValue(apiError(500, 'boom'));
      callKibanaApi.mockResolvedValue(reply({ id: 'action-1', agents: ['a'] }));
      expect(await start()).toEqual({ state });
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
    });

    it('should not check privileges or the license itself before dispatch', async () => {
      callKibanaApi.mockResolvedValueOnce(reply({ id: 'action-1', agents: ['a'] }));
      await start();
      expect(context.contextManager.getFakeRequest).not.toHaveBeenCalled();
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
    });

    it.each([401, 403])(
      'should report STATUS_UNREADABLE_FORBIDDEN when the status GET returns HTTP %s',
      async (status) => {
        callKibanaApi.mockResolvedValueOnce(reply({ id: 'action-1', agents: ['a'] }));
        const started = await start();
        if (!started || !('state' in started) || !started.state) throw new Error('Missing state');
        callKibanaApi.mockRejectedValueOnce(apiError(status));
        expect(await poll(started.state)).toMatchObject({
          output: {
            status: 'failed',
            error_code: 'STATUS_UNREADABLE_FORBIDDEN',
            action_ids: ['action-1'],
            dropped_endpoint_ids: ['b'],
          },
        });
        expect(callKibanaApi).toHaveBeenCalledTimes(2);
      }
    );

    it.each([
      [{ endpoint_ids: [] }, 'INVALID_INPUT'],
      [{ ...initialInput, agent_type: 'sentinel_one' }, 'UNSUPPORTED_AGENT_TYPE_COMMAND'],
      [{ ...initialInput, wait_timeout: '61m' }, 'INVALID_INPUT'],
    ])('should validate input before dispatch: %j', async (input, code) => {
      expect(await start(input as ReleaseHostInput)).toMatchObject({
        error: { details: { code } },
      });
      expect(callKibanaApi).not.toHaveBeenCalled();
    });

    it('should use the shared confirm polling settings', () => {
      expect(definition.policy).toEqual(RESPONSE_ACTION_STEP_POLL_POLICY);
      expect(definition.ceilings).toEqual(RESPONSE_ACTION_STEP_POLL_CEILINGS.confirm);
      expect(definition.onCancel).toBeUndefined();
    });

    it('should return unconfirmed output when dispatch is uncertain', async () => {
      callKibanaApi.mockRejectedValue(apiError(503));
      expect(await start()).toMatchObject({
        output: { status: 'failed', error_code: 'DISPATCH_UNCONFIRMED' },
      });
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
    });
  });
});
