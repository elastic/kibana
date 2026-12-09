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
import { responseActionStepOutputSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import type {
  ReleaseHostInput,
  releaseHostInputSchema,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/release_host/release_host_step_common';
import { createMockEndpointAppContextService } from '../../../../../endpoint/mocks';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import { createReleaseHostStepDefinition } from './release_host_step';
import type { ResponseActionStepState } from '../shared/dispatch';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';

const apiError = (status: number, message = 'refused', attributes?: object) =>
  new KibanaApiCallError({ status, body: { message, attributes }, headers: {}, message });
const reply = (data: object) => ({ status: 200, headers: {}, body: { data } });

describe('release host step', () => {
  describe('createReleaseHostStepDefinition', () => {
    let service: ReturnType<typeof createMockEndpointAppContextService>;
    let definition: ReturnType<typeof createReleaseHostStepDefinition>;
    let context: StepHandlerContext<typeof releaseHostInputSchema>;
    const callKibanaApi = jest.fn();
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
      service = createMockEndpointAppContextService();
      jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(true);
      jest.spyOn(service.getProductFeaturesService(), 'isEnabled').mockReturnValue(true);
      service.getEndpointAuthz.mockResolvedValue(getEndpointAuthzInitialStateMock());
      definition = createReleaseHostStepDefinition({ endpointAppContextService: service });
      context = {
        input: initialInput,
        rawInput: initialInput,
        config: {},
        stepId: 'release',
        stepType: 'security.releaseHost',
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

    it.each(['canReadSecuritySolution', 'canUnIsolateHost'] as const)(
      'should reject missing %s before dispatch',
      async (privilege) => {
        service.getEndpointAuthz.mockResolvedValue(
          getEndpointAuthzInitialStateMock({ [privilege]: false })
        );
        expect(await start()).toMatchObject({
          error: {
            type: 'PermissionError',
            details: { code: 'MISSING_PRIVILEGE', privilege },
            ...(privilege === 'canUnIsolateHost'
              ? { message: expect.stringContaining('Host Isolation (All)') }
              : {}),
          },
        });
        expect(callKibanaApi).not.toHaveBeenCalled();
      }
    );

    it.each([
      [false, false, 'STATUS_UNREADABLE_LICENSE'],
      [true, false, 'STATUS_UNREADABLE_FORBIDDEN'],
    ] as const)(
      'should dispatch with Platinum=%s and history=%s, then report %s without a GET',
      async (platinum, history, errorCode) => {
        jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(platinum);
        service.getEndpointAuthz.mockResolvedValue(
          getEndpointAuthzInitialStateMock({
            canAccessEndpointActionsLogManagement: history,
            canIsolateHost: false,
          })
        );
        callKibanaApi.mockResolvedValueOnce(reply({ id: 'action-1', agents: ['a'] }));
        const result = await start();
        expect(result).toEqual({
          output: {
            status: 'timed_out',
            error_code: errorCode,
            action_ids: ['action-1'],
            started_at: state.started_at,
            dropped_endpoint_ids: ['b'],
            results: [
              { endpoint_id: 'a', agent_type: 'endpoint', status: 'pending' },
              { endpoint_id: 'b', agent_type: 'endpoint', status: 'dropped' },
            ],
          },
        });
        expect(callKibanaApi).toHaveBeenCalledTimes(1);
        expect(callKibanaApi).toHaveBeenCalledWith(
          expect.objectContaining({ method: 'POST', path: '/api/endpoint/action/unisolate' })
        );
      }
    );

    it('should check only endpointHostIsolation and refuse when disabled', async () => {
      jest.mocked(service.getProductFeaturesService().isEnabled).mockReturnValue(false);
      expect(await start()).toMatchObject({ error: { details: { code: 'TIER_UNAVAILABLE' } } });
      expect(service.getProductFeaturesService().isEnabled).toHaveBeenCalledTimes(1);
      expect(service.getProductFeaturesService().isEnabled).toHaveBeenCalledWith(
        ProductFeatureSecurityKey.endpointHostIsolation
      );
      expect(callKibanaApi).not.toHaveBeenCalled();
    });

    it.each(['tier', 'authz'])(
      'should return an uncoded retryable error when %s throws',
      async (source) => {
        if (source === 'tier') {
          jest.mocked(service.getProductFeaturesService().isEnabled).mockImplementation(() => {
            throw new Error('unavailable');
          });
        } else {
          service.getEndpointAuthz.mockRejectedValue(new Error('unavailable'));
        }
        const result = await start();
        expect(result).toMatchObject({ error: { message: 'unavailable' } });
        const { error } = result as { error: ExecutionError };
        expect(error.details).toBeUndefined();
        expect(error.retryable).not.toBe(false);
        expect(callKibanaApi).not.toHaveBeenCalled();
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
      expect(service.getEndpointAuthz).not.toHaveBeenCalled();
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
