/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import type { ExecutionError } from '@kbn/workflows/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { getEndpointAuthzInitialStateMock } from '../../../../../../common/endpoint/service/authz/mocks';
import { RESPONSE_ACTION_STEP_MAX_STATE_ERROR_LENGTH } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import { responseActionStepOutputSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import type {
  IsolateHostInput,
  isolateHostInputSchema,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/isolate_host/isolate_host_step_common';
import { createMockEndpointAppContextService } from '../../../../../endpoint/mocks';
import { HOST_NOT_ENROLLED } from '../../../../../endpoint/services/actions/clients/lib/base_response_actions_client';
import { ENDPOINT_ROUTE_ERROR_CODES } from '../../../../../endpoint/errors';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import { createIsolateHostStepDefinition } from './isolate_host_step';
import type { ResponseActionStepState } from '../shared/dispatch';
import { firstPollDelayMs, nextPollDelayMs } from '../shared/poll';

const apiError = (status: number, message = 'refused', attributes?: object) =>
  new KibanaApiCallError({ status, body: { message, attributes }, headers: {}, message });
const reply = (data: object) => ({ status: 200, headers: {}, body: { data } });

describe('isolate host step', () => {
  describe('createIsolateHostStepDefinition', () => {
    let service: ReturnType<typeof createMockEndpointAppContextService>;
    let definition: ReturnType<typeof createIsolateHostStepDefinition>;
    let context: StepHandlerContext<typeof isolateHostInputSchema>;
    const callKibanaApi = jest.fn();
    const initialInput = { endpoint_ids: ['a', 'b'] };
    const start = async (input: IsolateHostInput = initialInput) => {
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
      service = createMockEndpointAppContextService();
      jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(true);
      jest.spyOn(service.getProductFeaturesService(), 'isEnabled').mockReturnValue(true);
      service.getEndpointAuthz.mockResolvedValue(getEndpointAuthzInitialStateMock());
      definition = createIsolateHostStepDefinition({ endpointAppContextService: service });
      context = {
        input: initialInput,
        rawInput: initialInput,
        config: {},
        stepId: 'isolate',
        stepType: 'security.isolateHost',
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
      [{ endpoint_ids: Array.from({ length: 251 }, (_, i) => String(i)) }, 'INVALID_INPUT'],
      [{ ...initialInput, agent_type: 'sentinel_one' }, 'UNSUPPORTED_AGENT_TYPE_COMMAND'],
      [{ ...initialInput, wait_timeout: '61m' }, 'INVALID_INPUT'],
    ] as const)('should reject rendered invalid input %j before sending', async (input, code) => {
      expect(await start({ ...input, endpoint_ids: [...input.endpoint_ids] })).toMatchObject({
        error: { type: 'ValidationError', retryable: false, details: { code } },
      });
      expect(callKibanaApi).not.toHaveBeenCalled();
      expect(service.getEndpointAuthz).not.toHaveBeenCalled();
    });

    it.each(['LICENSE_INSUFFICIENT', 'TIER_UNAVAILABLE', 'MISSING_PRIVILEGE'])(
      'should stop before dispatch for %s',
      async (code) => {
        if (code === 'LICENSE_INSUFFICIENT')
          jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(false);
        if (code === 'TIER_UNAVAILABLE')
          jest.mocked(service.getProductFeaturesService().isEnabled).mockReturnValue(false);
        if (code === 'MISSING_PRIVILEGE')
          service.getEndpointAuthz.mockResolvedValue(
            getEndpointAuthzInitialStateMock({ canAccessEndpointActionsLogManagement: false })
          );
        expect(await start()).toMatchObject({
          error: { type: 'PermissionError', details: { code } },
        });
        expect(callKibanaApi).not.toHaveBeenCalled();
      }
    );
    it('should fail closed with a retryable error when product features are unconfigured', async () => {
      jest.mocked(service.getProductFeaturesService().isEnabled).mockImplementation(() => {
        throw new Error('unconfigured');
      });
      const result = await start();
      expect(result).toMatchObject({ error: { message: 'unconfigured' } });
      const { error } = result as { error: ExecutionError };
      expect(error.details).toBeUndefined();
      expect(error.retryable).not.toBe(false);
      expect(callKibanaApi).not.toHaveBeenCalled();
    });
    it('should send exactly one request with optional fields omitted and persist the default deadline', async () => {
      callKibanaApi.mockResolvedValue(reply({ id: 'action-1', agents: ['a'] }));
      expect(await start({ ...initialInput, comment: 'c' })).toEqual({ state });
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
      expect(callKibanaApi).toHaveBeenCalledWith({
        method: 'POST',
        path: '/api/endpoint/action/isolate',
        headers: { 'elastic-api-version': '2023-10-31' },
        body: { ...initialInput, agent_type: 'endpoint', comment: 'c' },
      });
    });
    it("should run the pre-flight as the workflow run's fake request", async () => {
      const fakeRequest = httpServerMock.createKibanaRequest();
      jest.mocked(context.contextManager.getFakeRequest).mockReturnValue(fakeRequest);
      callKibanaApi.mockResolvedValue(reply({ id: 'action-1', agents: ['a'] }));
      await start();
      expect(service.getEndpointAuthz).toHaveBeenCalledTimes(1);
      expect(service.getEndpointAuthz).toHaveBeenCalledWith(fakeRequest);
    });
    it('should preserve optional fields, duplicate ids and a custom timeout', async () => {
      callKibanaApi.mockResolvedValue(reply({ id: 'action-1' }));
      const input = {
        endpoint_ids: ['a', 'a'],
        alert_ids: ['alert'],
        case_ids: ['case'],
        wait_timeout: '90s',
      };
      expect(await start(input)).toMatchObject({
        state: { dispatched_endpoint_ids: ['a', 'a'], deadline_at: '2026-12-01T00:01:30.000Z' },
      });
      expect(callKibanaApi).toHaveBeenCalledWith({
        method: 'POST',
        path: '/api/endpoint/action/isolate',
        headers: { 'elastic-api-version': '2023-10-31' },
        body: {
          endpoint_ids: ['a', 'a'],
          agent_type: 'endpoint',
          alert_ids: ['alert'],
          case_ids: ['case'],
        },
      });
    });
    it('should use the shared polling settings without a cancellation handler', () => {
      expect(definition.policy).toEqual(RESPONSE_ACTION_STEP_POLL_POLICY);
      expect(definition.ceilings).toEqual(RESPONSE_ACTION_STEP_POLL_CEILINGS.confirm);
      expect(definition.onCancel).toBeUndefined();
    });
    const agentNotInSpace = { code: ENDPOINT_ROUTE_ERROR_CODES.AGENT_NOT_IN_SPACE };
    it.each([
      [400, 'The following agent IDs do not support isolate: a', undefined, 'REQUEST_REJECTED'],
      [400, HOST_NOT_ENROLLED, undefined, 'AGENTS_NOT_IN_SPACE'],
      [404, 'Agent b not found', agentNotInSpace, 'AGENTS_NOT_IN_SPACE'],
      [401, 'denied', undefined, 'MISSING_PRIVILEGE'],
      [403, 'denied', undefined, 'MISSING_PRIVILEGE'],
      [429, 'busy', undefined, 'REQUEST_REJECTED'],
    ])(
      'should reject dispatch HTTP %s (%s) without sending it again',
      async (status, message, attributes, code) => {
        callKibanaApi.mockRejectedValue(apiError(status, message, attributes));
        const result = await start();
        expect(result).toMatchObject({
          error: {
            type: status === 401 || status === 403 ? 'PermissionError' : 'ValidationError',
            details: { code, ...(code !== 'AGENTS_NOT_IN_SPACE' ? { status } : {}) },
            retryable: status === 429,
          },
        });
        if (code === 'REQUEST_REJECTED' || attributes) {
          expect(result?.error?.message).toContain(message);
        }
        expect(callKibanaApi).toHaveBeenCalledTimes(1);
      }
    );
    it.each([
      apiError(404, 'Agent b not found'),
      apiError(408),
      apiError(503),
      new Error('socket hang up'),
      'unexpected',
      null,
    ])('should return unconfirmed dispatch for %p', async (error) => {
      callKibanaApi.mockRejectedValue(error);
      expect(await start()).toMatchObject({
        output: {
          status: 'failed',
          error_code: 'DISPATCH_UNCONFIRMED',
          action_ids: [],
          dropped_endpoint_ids: [],
          results: initialInput.endpoint_ids.map((endpoint_id) => ({
            endpoint_id,
            agent_type: 'endpoint',
            status: 'pending',
          })),
        },
      });
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
      expect(context.logger.warn).toHaveBeenCalledTimes(1);
    });
    it.each([{}, { id: '' }, { id: 12 }])(
      'should return unconfirmed dispatch without an action id: %j',
      async (data) => {
        callKibanaApi.mockResolvedValue(reply(data));
        expect(await start()).toMatchObject({ output: { error_code: 'DISPATCH_UNCONFIRMED' } });
        expect(callKibanaApi).toHaveBeenCalledTimes(1);
        expect(context.logger.warn).toHaveBeenCalledWith(
          'security.isolateHost: dispatch unconfirmed: the response had no usable action id'
        );
      }
    );
    it('should return an uncoded, retryable pre-dispatch error if authorization throws', async () => {
      service.getEndpointAuthz.mockRejectedValue(new Error('unavailable'));
      const result = await start();
      expect(result).toMatchObject({ error: { message: 'unavailable' } });
      const { error } = result as { error: ExecutionError };
      expect(error.details).toBeUndefined();
      expect(error.retryable).not.toBe(false);
      expect(callKibanaApi).not.toHaveBeenCalled();
    });

    it.each([
      [['success', 'success'], false, 'success'],
      [['success', 'dropped'], false, 'partial'],
      [['pending', 'failed'], false, undefined],
      [['success', 'pending'], true, 'partial'],
      [['failed', 'pending'], true, 'timed_out'],
      [['failed', 'canceled'], true, 'failed'],
      [['dropped', 'dropped'], false, 'failed'],
    ] as const)(
      'should apply the status row %j (deadline passed: %s)',
      async (statuses, expired, expected) => {
        callKibanaApi.mockResolvedValueOnce(reply({ id: 'action-1', agents: ['a', 'b'] }));
        const started = await start();
        if (!started || !('state' in started) || !started.state) throw new Error('Missing state');
        const ids = ['a', 'b'];
        const data = {
          agents: ids.filter((_, i) => statuses[i] !== 'dropped'),
          agentType: 'endpoint',
          hosts: { a: { name: 'host-a' } },
          agentState: Object.fromEntries(
            ids.map((id, i) => [
              id,
              {
                isCompleted: statuses[i] !== 'pending',
                wasSuccessful: statuses[i] === 'success',
                wasCanceled: statuses[i] === 'canceled',
              },
            ])
          ),
        };
        callKibanaApi.mockResolvedValueOnce(reply(data));
        if (expired) jest.setSystemTime(new Date(state.deadline_at));
        const result = await poll(started.state);
        if (expected === undefined) {
          expect(result).toEqual({
            state: {
              ...started.state,
              last_results: statuses.map((status, i) => ({
                endpoint_id: ids[i],
                agent_type: 'endpoint',
                status,
                ...(i === 0 ? { host_name: 'host-a' } : {}),
              })),
            },
          });
        } else
          expect(result).toMatchObject({
            output: {
              status: expected,
              action_ids: ['action-1'],
              results: statuses.map((status, i) => ({ endpoint_id: ids[i], status })),
              dropped_endpoint_ids: ids.filter((_, i) => statuses[i] === 'dropped'),
            },
          });
        expect(callKibanaApi).toHaveBeenLastCalledWith({
          method: 'GET',
          path: '/api/endpoint/action/action-1',
          headers: { 'elastic-api-version': '2023-10-31' },
        });
        expect(callKibanaApi).toHaveBeenCalledTimes(2);
      }
    );
    it.each([
      [404, 'ACTION_NOT_VISIBLE'],
      [401, 'STATUS_UNREADABLE_FORBIDDEN'],
      [403, 'STATUS_UNREADABLE_FORBIDDEN'],
    ])('should terminate immediately on poll HTTP %s', async (status, code) => {
      callKibanaApi.mockRejectedValue(apiError(status));
      expect(await poll()).toMatchObject({
        output: {
          status: 'failed',
          error_code: code,
          action_ids: ['action-1'],
          dropped_endpoint_ids: ['b'],
          results: [
            { endpoint_id: 'a', status: 'pending' },
            { endpoint_id: 'b', status: 'dropped' },
          ],
        },
      });
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
    });
    it.each([apiError(500), new Error('network'), 'unexpected', null, { malformed: true }])(
      'should ignore transient poll failure %p until the deadline',
      async (error) => {
        callKibanaApi.mockRejectedValue(error);
        expect(await poll()).toEqual({});
        jest.setSystemTime(new Date(state.deadline_at));
        const result = await poll();
        expect(result).toMatchObject({
          output: { status: 'timed_out', dropped_endpoint_ids: ['b'] },
        });
        expect(result?.output).not.toHaveProperty('error_code');
        expect(context.logger.warn).toHaveBeenCalledTimes(2);
      }
    );
    it('should rethrow instead of scheduling another poll when the workflow is cancelled during the GET', async () => {
      const abortController = new AbortController();
      const cancelled = new Error('The operation was aborted');
      callKibanaApi.mockImplementation(async () => {
        abortController.abort();
        throw cancelled;
      });
      await expect(
        definition.poll({
          ...context,
          abortSignal: abortController.signal,
          input: initialInput,
          state,
          attempt: 2,
        })
      ).rejects.toBe(cancelled);
      expect(context.logger.warn).not.toHaveBeenCalled();
    });
    it('should keep confirmed hosts and failure reasons when the final poll fails after the deadline', async () => {
      const threeHosts = {
        ...state,
        endpoint_ids: ['a', 'b', 'c'],
        dispatched_endpoint_ids: ['a', 'b', 'c'],
      };
      callKibanaApi.mockResolvedValueOnce(
        reply({
          agents: ['a', 'b', 'c'],
          agentType: 'endpoint',
          agentState: {
            a: { isCompleted: true, wasSuccessful: true },
            b: { isCompleted: true, wasSuccessful: false, errors: ['x'.repeat(1_500)] },
            c: { isCompleted: false },
          },
        })
      );
      const first = await poll(threeHosts);
      if (!first || !('state' in first) || !first.state) throw new Error('Missing state');
      expect(first.state.last_results).toEqual([
        { endpoint_id: 'a', agent_type: 'endpoint', status: 'success' },
        {
          endpoint_id: 'b',
          agent_type: 'endpoint',
          status: 'failed',
          error: 'x'.repeat(RESPONSE_ACTION_STEP_MAX_STATE_ERROR_LENGTH),
        },
        { endpoint_id: 'c', agent_type: 'endpoint', status: 'pending' },
      ]);

      callKibanaApi.mockRejectedValueOnce(apiError(500));
      jest.setSystemTime(new Date(state.deadline_at));
      expect(await poll(first.state)).toMatchObject({
        output: {
          status: 'partial',
          results: [
            { endpoint_id: 'a', status: 'success' },
            {
              endpoint_id: 'b',
              status: 'failed',
              error: 'x'.repeat(RESPONSE_ACTION_STEP_MAX_STATE_ERROR_LENGTH),
            },
            { endpoint_id: 'c', status: 'pending' },
          ],
        },
      });
    });
    it.each([
      ['far from the deadline', 0, undefined],
      ['within the longest poll delay of the deadline', 15 * 60_000 - 20_000, 5_000],
      ['within one initial delay of the deadline', 15 * 60_000 - 1_200, 1_200],
    ])('should time the next poll %s', async (_, elapsedMs, expectedDelay) => {
      jest.setSystemTime(Date.parse(state.started_at) + elapsedMs);
      callKibanaApi.mockResolvedValue(
        reply({ agents: ['a'], agentType: 'endpoint', agentState: { a: { isCompleted: false } } })
      );
      const result = await poll();
      expect(result).toMatchObject({
        state: { last_results: [{ status: 'pending' }, { status: 'dropped' }] },
      });
      expect(result && 'nextPollDelayMs' in result ? result.nextPollDelayMs : undefined).toBe(
        expectedDelay
      );
      callKibanaApi.mockRejectedValue(apiError(500));
      expect(await poll()).toEqual({ nextPollDelayMs: expectedDelay });
    });
    it.each([
      ['uses the poll policy when its first delay fits', '10s', undefined],
      ['polls by the shortest policy delay for a short wait', '4s', 2_500],
      ['polls by the deadline for a very short wait', '1s', 1_000],
    ])('should time the first poll: %s', async (_, waitTimeout, expectedDelay) => {
      callKibanaApi.mockResolvedValueOnce(reply({ id: 'action-1', agents: ['a', 'b'] }));
      const result = await start({ ...initialInput, wait_timeout: waitTimeout });
      expect(result).toHaveProperty('state');
      expect(result && 'nextPollDelayMs' in result ? result.nextPollDelayMs : undefined).toBe(
        expectedDelay
      );
    });
    it('should poll right away when the dispatch used up the whole wait', async () => {
      callKibanaApi.mockImplementationOnce(async () => {
        jest.setSystemTime(Date.parse(state.started_at) + 2_000);
        return reply({ id: 'action-1', agents: ['a', 'b'] });
      });
      expect(await start({ ...initialInput, wait_timeout: '1s' })).toMatchObject({
        nextPollDelayMs: 1,
      });
    });
    it('should end the step when a slow status read crosses the deadline', async () => {
      jest.setSystemTime(Date.parse(state.deadline_at) - 1_000);
      callKibanaApi.mockImplementationOnce(async () => {
        jest.setSystemTime(Date.parse(state.deadline_at) + 1_000);
        return reply({
          agents: ['a'],
          agentType: 'endpoint',
          agentState: { a: { isCompleted: false } },
        });
      });
      expect(await poll()).toMatchObject({
        output: { status: 'timed_out', results: [{ status: 'pending' }, { status: 'dropped' }] },
      });
    });
    it.each([
      [404, 'ACTION_NOT_VISIBLE'],
      [403, 'STATUS_UNREADABLE_FORBIDDEN'],
    ])(
      'should report partial when poll HTTP %s follows a confirmed host',
      async (status, errorCode) => {
        callKibanaApi.mockRejectedValueOnce(apiError(status));
        expect(
          await poll({
            ...state,
            last_results: [
              { endpoint_id: 'a', agent_type: 'endpoint', status: 'success' },
              { endpoint_id: 'b', agent_type: 'endpoint', status: 'dropped' },
            ],
          })
        ).toMatchObject({
          output: {
            status: 'partial',
            error_code: errorCode,
            results: [
              { endpoint_id: 'a', status: 'success' },
              { endpoint_id: 'b', status: 'dropped' },
            ],
          },
        });
      }
    );
    it('should stay under the attempt ceiling for the longest wait at the shortest delays', () => {
      const { initialMs, maxMs } = RESPONSE_ACTION_STEP_POLL_POLICY;
      const { maxAttempts } = RESPONSE_ACTION_STEP_POLL_CEILINGS.confirm;
      const startedAt = Date.parse(state.started_at);
      const deadlineAt = new Date(startedAt + 60 * 60_000).toISOString();
      // Walk the schedule the engine would run: the step's override when it returns one, otherwise the
      // policy's delay at the bottom of its jitter range. Every result before the deadline is an attempt.
      let attempts = 0;
      let override = firstPollDelayMs(deadlineAt);
      while (Date.now() < Date.parse(deadlineAt)) {
        const delay = override ?? Math.min(initialMs * 2 ** attempts, maxMs) / 2;
        attempts++;
        jest.setSystemTime(Date.now() + delay);
        override = nextPollDelayMs(deadlineAt);
      }
      expect(attempts).toBeLessThan(maxAttempts);
    });
    it.each([{}, { data: {} }, null])(
      'should handle unusable poll response %j until the deadline',
      async (body) => {
        callKibanaApi.mockResolvedValue({ status: 200, headers: {}, body });
        expect(await poll()).toEqual({});
        expect(await poll({ ...state, deadline_at: 'invalid' })).toMatchObject({
          output: { status: 'timed_out' },
        });
      }
    );
    it('should fall back to endpoint agent type and empty state and hosts', async () => {
      callKibanaApi.mockResolvedValue(reply({ agents: ['a', 'b'], agentType: 'invalid' }));
      expect(await poll({ ...state, deadline_at: state.started_at })).toMatchObject({
        output: {
          status: 'timed_out',
          results: initialInput.endpoint_ids.map((endpoint_id) => ({
            endpoint_id,
            agent_type: 'endpoint',
            status: 'pending',
          })),
        },
      });
    });
    it('should return an output for missing persisted state without making a request', async () => {
      const result = await definition.poll({
        ...context,
        input: initialInput,
        state: undefined,
        attempt: 0,
      });
      expect(result).toMatchObject({
        output: {
          status: 'failed',
          error_code: 'ACTION_NOT_VISIBLE',
          action_ids: [],
          results: initialInput.endpoint_ids.map((endpoint_id) => ({
            endpoint_id,
            status: 'pending',
          })),
        },
      });
      expect(responseActionStepOutputSchema.parse(result?.output)).toEqual(result?.output);
      expect(callKibanaApi).not.toHaveBeenCalled();
      expect(context.logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
