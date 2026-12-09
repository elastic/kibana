/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { GET_PROCESSES_ROUTE } from '../../../../../../common/endpoint/constants';
import { getEndpointAuthzInitialStateMock } from '../../../../../../common/endpoint/service/authz/mocks';
import { buildResponseActionStepCommonInputSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import { buildResponseActionStepOutputSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/factory/response_action_step_factory_common';
import { isolateHostStepCommonDefinition } from '../../../../../../common/workflows/step_types/endpoint/response_actions/isolate_host/isolate_host_step_common';
import { createMockEndpointAppContextService } from '../../../../../endpoint/mocks';
import { HOST_NOT_ENROLLED } from '../../../../../endpoint/services/actions/clients/lib/base_response_actions_client';
import { createIsolateHostStepDefinition } from '../isolate_host/isolate_host_step';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_POLL_CEILINGS,
} from '../poll_settings';
import { DEFAULT_DISPATCH_ERROR_RULES } from './errors';
import type { ResponseActionStepState } from './dispatch';
import type {
  ResponseActionStepResultFields,
  ResponseActionStepSpec,
} from './create_response_action_step';
import { createResponseActionStepDefinition } from './create_response_action_step';

const inputSchema = buildResponseActionStepCommonInputSchema('retrieve').extend({
  max_items: z.number().int().min(1).max(1000).optional(),
});
const outputSchema = buildResponseActionStepOutputSchema({
  item_count: z.number().int().min(0).optional(),
});
type TestSpec = ResponseActionStepSpec<typeof inputSchema, typeof outputSchema>;
const apiError = (status: number, body: object = { message: 'refused' }, message = 'refused') =>
  new KibanaApiCallError({ status, body, headers: {}, message });
const reply = (data: object) => ({ status: 200, headers: {}, body: { data } });

const definition = {
  id: 'security.testFactoryStep',
  label: 'Factory test',
  description: 'Never registered',
  category: StepCategory.KibanaSecurity,
  inputSchema,
  outputSchema,
};
const rule = {
  status: 400,
  match: { bodyCode: 'TEST_CODE' },
  code: 'UNSUPPORTED_AGENT_TYPE_COMMAND',
  message: 'Test command is unsupported. No action was created.',
} as const;
const initialInput = { endpoint_ids: ['a', 'b'], max_items: 10 };
const state: ResponseActionStepState = {
  action_id: 'action-1',
  started_at: '2026-12-01T00:00:00.000Z',
  deadline_at: '2026-12-01T00:15:00.000Z',
  endpoint_ids: ['a', 'b'],
  dispatched_endpoint_ids: ['a', 'b'],
};
const terminalDetails = {
  agents: ['a', 'b'],
  agentType: 'endpoint',
  agentState: {
    a: { isCompleted: true, wasSuccessful: true },
    b: { isCompleted: true, wasSuccessful: false },
  },
  outputs: { a: { content: { entries: [{}, {}, {}] } } },
};

describe('response action step factory', () => {
  describe('createResponseActionStepDefinition', () => {
    let service: ReturnType<typeof createMockEndpointAppContextService>;
    let step: ReturnType<
      typeof createResponseActionStepDefinition<typeof inputSchema, typeof outputSchema>
    >;
    let context: StepHandlerContext<typeof inputSchema>;
    let spec: TestSpec;
    const callKibanaApi = jest.fn();
    const toResultFields = jest.fn<
      ReturnType<NonNullable<TestSpec['toResultFields']>>,
      Parameters<NonNullable<TestSpec['toResultFields']>>
    >();
    const build = (overrides: Partial<TestSpec> = {}) =>
      createResponseActionStepDefinition(
        { ...spec, ...overrides },
        { endpointAppContextService: service }
      );
    const start = async (input: z.infer<typeof inputSchema> = initialInput) => {
      if (!step.start) throw new Error('Missing start');
      const result = await step.start({ ...context, input });
      if (result?.output) expect(step.outputSchema.parse(result.output)).toEqual(result.output);
      return result;
    };
    const poll = async (savedState: ResponseActionStepState | undefined) => {
      const result = await step.poll({ ...context, state: savedState, attempt: 2 });
      expect(result).not.toHaveProperty('error');
      if (result?.output) expect(step.outputSchema.parse(result.output)).toEqual(result.output);
      return result;
    };
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date(state.started_at));
      callKibanaApi.mockReset();
      toResultFields.mockReset();
      toResultFields.mockImplementation(({ result, actionDetails, input }) => {
        const content = actionDetails.outputs?.[result.endpoint_id]?.content;
        if (
          result.status !== 'success' ||
          !content ||
          !('entries' in content) ||
          !Array.isArray(content.entries)
        )
          return undefined;
        return { item_count: content.entries.slice(0, input.max_items).length };
      });
      service = createMockEndpointAppContextService();
      jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(true);
      jest.spyOn(service.getProductFeaturesService(), 'isEnabled').mockReturnValue(true);
      service.getEndpointAuthz.mockResolvedValue(getEndpointAuthzInitialStateMock());
      spec = {
        definition,
        kind: 'retrieve',
        route: GET_PROCESSES_ROUTE,
        requirements: {
          privileges: ['canGetRunningProcesses'],
          productFeatures: [ProductFeatureSecurityKey.endpointResponseActions],
        },
        dispatchPrivilege: 'canGetRunningProcesses',
        errorRules: [rule],
        toResultFields,
      };
      step = build();
      context = {
        input: initialInput,
        rawInput: initialInput,
        config: {},
        stepId: 'factory-test',
        stepType: definition.id,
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

    it('should preserve common definitions and use shared policy and both ceilings for each kind', () => {
      const isolate = createIsolateHostStepDefinition({ endpointAppContextService: service });
      const confirm = createResponseActionStepDefinition(
        {
          ...spec,
          definition: isolateHostStepCommonDefinition,
          kind: 'confirm',
          toResultFields: undefined,
        },
        { endpointAppContextService: service }
      );
      for (const [candidate, kind] of [
        [step, 'retrieve'],
        [confirm, 'confirm'],
        [isolate, 'confirm'],
      ] as const) {
        expect(candidate.start).toEqual(expect.any(Function));
        expect(candidate.poll).toEqual(expect.any(Function));
        expect(candidate.policy).toEqual(RESPONSE_ACTION_STEP_POLL_POLICY);
        expect(candidate.ceilings).toEqual(RESPONSE_ACTION_STEP_POLL_CEILINGS[kind]);
        expect(candidate.onCancel).toBeUndefined();
      }
      expect(step).toMatchObject(definition);
      expect(step).not.toHaveProperty('stability');
      expect(confirm.stability).toBe(isolateHostStepCommonDefinition.stability);
      expect(isolate.stability).toBe(isolateHostStepCommonDefinition.stability);
      expect(build({ definition: { ...definition, stability: 'tech_preview' } }).stability).toBe(
        'tech_preview'
      );
    });

    it.each([401, 403, 408, 399, 500, 400.5, NaN])(
      'should reject forbidden rule status %s at construction',
      (status) => {
        expect(() => build({ errorRules: [{ ...rule, status }] })).toThrow(definition.id);
      }
    );
    it('should reject a rule without the no-action guarantee at construction', () => {
      expect(() => build({ errorRules: [{ ...rule, message: 'unsafe' }] })).toThrow(
        `${definition.id}: invalid dispatch error rule 0: message must end with "No action was created."`
      );
    });
    it.each([{ bodyCode: '' }, { routeMessage: '' }])(
      'should reject a rule with an empty match value %j at construction',
      (match) => {
        expect(() => build({ errorRules: [rule, { ...rule, match }] })).toThrow(
          `${definition.id}: invalid dispatch error rule 1: match value is empty`
        );
      }
    );
    it('should validate the extended input before pre-flight or dispatch', async () => {
      expect(await start({ ...initialInput, max_items: 1001 })).toMatchObject({
        error: { type: 'ValidationError', details: { code: 'INVALID_INPUT' } },
      });
      expect(service.getEndpointAuthz).not.toHaveBeenCalled();
      expect(service.getLicenseService().isPlatinumPlus).not.toHaveBeenCalled();
      expect(callKibanaApi).not.toHaveBeenCalled();
    });
    it.each(['LICENSE_INSUFFICIENT', 'TIER_UNAVAILABLE', 'MISSING_PRIVILEGE'])(
      'should stop before any request for %s',
      async (code) => {
        if (code === 'LICENSE_INSUFFICIENT')
          jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(false);
        if (code === 'TIER_UNAVAILABLE')
          jest.mocked(service.getProductFeaturesService().isEnabled).mockReturnValue(false);
        if (code === 'MISSING_PRIVILEGE')
          service.getEndpointAuthz.mockResolvedValue(
            getEndpointAuthzInitialStateMock({ canGetRunningProcesses: false })
          );
        expect(await start()).toMatchObject({
          error: {
            type: 'PermissionError',
            retryable: false,
            details: {
              code,
              ...(code === 'MISSING_PRIVILEGE' ? { privilege: 'canGetRunningProcesses' } : {}),
            },
          },
        });
        expect(callKibanaApi).not.toHaveBeenCalled();
        if (code !== 'LICENSE_INSUFFICIENT')
          expect(service.getProductFeaturesService().isEnabled).toHaveBeenCalledWith(
            ProductFeatureSecurityKey.endpointResponseActions
          );
      }
    );
    it('should contain a thrown pre-flight failure before dispatch', async () => {
      service.getEndpointAuthz.mockRejectedValue(new Error('authz unavailable'));
      expect(await start()).toMatchObject({ error: { message: 'authz unavailable' } });
      expect(callKibanaApi).not.toHaveBeenCalled();
    });
    it('should dispatch once to the spec route with only common body fields after pre-flight', async () => {
      callKibanaApi.mockResolvedValue(reply({ id: state.action_id, agents: ['a', 'b'] }));
      expect(
        await start({
          ...initialInput,
          wait_timeout: '90s',
          comment: 'test',
          alert_ids: ['alert'],
          case_ids: ['case'],
        })
      ).toMatchObject({ state: { ...state, deadline_at: '2026-12-01T00:01:30.000Z' } });
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
      expect(service.getEndpointAuthz).toHaveBeenCalledWith(
        jest.mocked(context.contextManager.getFakeRequest).mock.results[0].value
      );
      expect(service.getEndpointAuthz.mock.invocationCallOrder[0]).toBeLessThan(
        callKibanaApi.mock.invocationCallOrder[0]
      );
      expect(callKibanaApi).toHaveBeenCalledWith({
        method: 'POST',
        path: GET_PROCESSES_ROUTE,
        headers: { 'elastic-api-version': '2023-10-31' },
        body: {
          endpoint_ids: ['a', 'b'],
          agent_type: 'endpoint',
          comment: 'test',
          alert_ids: ['alert'],
          case_ids: ['case'],
        },
      });
    });
    it('should pin every default rule including the literal shared route message', () => {
      expect(DEFAULT_DISPATCH_ERROR_RULES).toEqual([
        {
          status: 400,
          match: { routeMessage: 'The host does not have Elastic Defend integration installed' },
          code: 'AGENTS_NOT_IN_SPACE',
          message:
            'None of the endpoint_ids is an Elastic Defend host in this space. No action was created.',
        },
      ]);
    });
    it.each([
      [
        apiError(400, { message: 'x', attributes: { code: 'TEST_CODE' } }),
        'UNSUPPORTED_AGENT_TYPE_COMMAND',
      ],
      [apiError(400, { message: HOST_NOT_ENROLLED }), 'AGENTS_NOT_IN_SPACE'],
      [apiError(400, { message: 'something else' }), 'REQUEST_REJECTED'],
      [apiError(400, {}, HOST_NOT_ENROLLED), 'REQUEST_REJECTED'],
      [apiError(401), 'MISSING_PRIVILEGE'],
      [apiError(403), 'MISSING_PRIVILEGE'],
    ])('should apply rules then the fixed dispatch table for %p', async (error, code) => {
      callKibanaApi.mockRejectedValue(error);
      expect(await start()).toMatchObject({
        error: {
          type: code === 'MISSING_PRIVILEGE' ? 'PermissionError' : 'ValidationError',
          details: {
            code,
            ...(code === 'INVALID_INPUT' ? { status: 400 } : {}),
            ...(code === 'MISSING_PRIVILEGE' ? { privilege: 'canGetRunningProcesses' } : {}),
          },
        },
      });
      expect(callKibanaApi).toHaveBeenCalledTimes(1);
    });
    it('should prioritize step message rules over the default and use the first match', async () => {
      step = build({
        errorRules: [
          { ...rule, match: { routeMessage: HOST_NOT_ENROLLED } },
          { ...rule, match: { routeMessage: HOST_NOT_ENROLLED }, code: 'INVALID_INPUT' },
        ],
      });
      callKibanaApi.mockRejectedValue(apiError(400, { message: HOST_NOT_ENROLLED }));
      expect(await start()).toMatchObject({
        error: { message: rule.message, details: { code: rule.code } },
      });
    });
    it.each([apiError(503), apiError(408), new Error('socket hang up'), 'unexpected', null])(
      'should return unconfirmed without retry or hook for %p',
      async (error) => {
        callKibanaApi.mockRejectedValue(error);
        const result = await start();
        expect(result).not.toHaveProperty('error');
        expect(result).toMatchObject({
          output: {
            status: 'failed',
            error_code: 'DISPATCH_UNCONFIRMED',
            results: ['a', 'b'].map((endpoint_id) => ({ endpoint_id, status: 'pending' })),
          },
        });
        expect(callKibanaApi).toHaveBeenCalledTimes(1);
        expect(toResultFields).not.toHaveBeenCalled();
      }
    );
    it.each([{}, { id: '' }, { id: 12 }])(
      'should return unconfirmed without retry for a missing usable id %j',
      async (data) => {
        callKibanaApi.mockResolvedValue(reply(data));
        const result = await start();
        expect(result).not.toHaveProperty('error');
        expect(result).toMatchObject({ output: { error_code: 'DISPATCH_UNCONFIRMED' } });
        expect(callKibanaApi).toHaveBeenCalledTimes(1);
        expect(toResultFields).not.toHaveBeenCalled();
      }
    );
    it('should add per-host fields in order using action details and the extended input', async () => {
      callKibanaApi.mockResolvedValue(reply(terminalDetails));
      expect(await poll(state)).toMatchObject({
        output: {
          status: 'partial',
          results: [
            { endpoint_id: 'a', status: 'success', item_count: 3 },
            { endpoint_id: 'b', status: 'failed' },
          ],
        },
      });
      expect(toResultFields).toHaveBeenCalledTimes(2);
      expect(toResultFields).toHaveBeenNthCalledWith(1, {
        result: expect.objectContaining({ endpoint_id: 'a' }),
        actionDetails: terminalDetails,
        input: initialInput,
      });
      expect(toResultFields).toHaveBeenNthCalledWith(2, {
        result: expect.objectContaining({ endpoint_id: 'b' }),
        actionDetails: terminalDetails,
        input: initialInput,
      });
      expect(callKibanaApi).toHaveBeenCalledWith({
        method: 'GET',
        path: '/api/endpoint/action/action-1',
        headers: { 'elastic-api-version': '2023-10-31' },
      });
    });
    it('should protect all shared keys including absent optional fields from hook fields', async () => {
      // The spec type already forbids shared keys; this checks the runtime guard for untyped hooks.
      toResultFields.mockReturnValue({
        endpoint_id: 'spoofed',
        agent_type: 'spoofed',
        status: 'dropped',
        host_name: 'spoofed',
        completed_at: 'spoofed',
        error: { message: 'spoofed' },
        item_count: 1,
      } as unknown as ResponseActionStepResultFields<typeof outputSchema>);
      callKibanaApi.mockResolvedValue(reply(terminalDetails));
      const result = await poll(state);
      expect(result?.output).toMatchObject({
        results: [
          { endpoint_id: 'a', agent_type: 'endpoint', status: 'success', item_count: 1 },
          { endpoint_id: 'b', status: 'failed' },
        ],
        dropped_endpoint_ids: [],
      });
      expect(result?.output?.results[0]).not.toHaveProperty('host_name');
      expect(result?.output?.results[0]).not.toHaveProperty('completed_at');
      expect(result?.output?.results[0]).not.toHaveProperty('error');
    });
    it('should log a throwing hook once and preserve that host while enriching the next', async () => {
      toResultFields
        .mockImplementationOnce(() => {
          throw new Error('hook failed');
        })
        .mockReturnValueOnce({ item_count: 1 });
      callKibanaApi.mockResolvedValue(reply(terminalDetails));
      const result = await poll(state);
      expect(result?.output).toMatchObject({
        status: 'partial',
        results: [{ status: 'success' }, { item_count: 1 }],
      });
      expect(result?.output?.results[0]).not.toHaveProperty('item_count');
      expect(context.logger.warn).toHaveBeenCalledTimes(1);
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'security.testFactoryStep: action action-1, result fields for a: hook failed'
        )
      );
    });
    it('should drop only the extra fields that fail the output schema and log that host', async () => {
      toResultFields
        .mockReturnValueOnce({ item_count: -1 })
        .mockReturnValueOnce({ item_count: 2 });
      callKibanaApi.mockResolvedValue(reply(terminalDetails));
      const result = await poll(state);
      expect(result?.output).toMatchObject({
        status: 'partial',
        results: [
          { endpoint_id: 'a', status: 'success' },
          { endpoint_id: 'b', status: 'failed', item_count: 2 },
        ],
      });
      expect(result?.output?.results[0]).not.toHaveProperty('item_count');
      expect(context.logger.warn).toHaveBeenCalledTimes(1);
      expect(context.logger.warn).toHaveBeenCalledWith(
        'security.testFactoryStep: action action-1, result fields for a: invalid fields item_count'
      );
    });
    it('should drop a wrong-typed extra field from an untyped hook', async () => {
      toResultFields.mockReturnValue({ item_count: 'three' } as unknown as ResponseActionStepResultFields<
        typeof outputSchema
      >);
      callKibanaApi.mockResolvedValue(reply(terminalDetails));
      const result = await poll(state);
      for (const endpointResult of result?.output?.results ?? []) {
        expect(endpointResult).not.toHaveProperty('item_count');
      }
      expect(context.logger.warn).toHaveBeenCalledTimes(2);
    });
    it('should strip an undeclared extra field from an untyped hook', async () => {
      toResultFields.mockReturnValue({
        item_count: 1,
        undeclared: 'x'.repeat(100_000),
      } as unknown as ResponseActionStepResultFields<typeof outputSchema>);
      callKibanaApi.mockResolvedValue(reply(terminalDetails));
      const result = await poll(state);
      expect(result?.output?.results).toEqual([
        expect.objectContaining({ endpoint_id: 'a', status: 'success', item_count: 1 }),
        expect.objectContaining({ endpoint_id: 'b', status: 'failed', item_count: 1 }),
      ]);
      for (const endpointResult of result?.output?.results ?? []) {
        expect(endpointResult).not.toHaveProperty('undeclared');
      }
    });
    it('should reject a dispatch privilege the pre-flight does not check', () => {
      expect(() => build({ dispatchPrivilege: 'canIsolateHost' })).toThrow(
        'security.testFactoryStep: dispatchPrivilege canIsolateHost must be listed in requirements.privileges'
      );
    });
    it('should support a spec without optional rules or a result hook', async () => {
      step = build({ errorRules: undefined, toResultFields: undefined });
      callKibanaApi.mockResolvedValue(reply(terminalDetails));
      const result = await poll(state);
      expect(result?.output).toMatchObject({ status: 'partial' });
      expect(result?.output?.results[0]).not.toHaveProperty('item_count');
      expect(toResultFields).not.toHaveBeenCalled();
    });
    it('should keep polling pending actions without invoking the hook', async () => {
      callKibanaApi.mockResolvedValue(reply({ agents: ['a', 'b'] }));
      const result = await poll(state);
      expect(result).not.toHaveProperty('output');
      expect(result).toMatchObject({
        state: { last_results: [{ status: 'pending' }, { status: 'pending' }] },
      });
      expect(toResultFields).not.toHaveBeenCalled();
    });
    it('should never fail after dispatch across transient, expired, forbidden, invisible and missing-state polls', async () => {
      callKibanaApi.mockResolvedValueOnce(reply({ id: state.action_id, agents: ['a', 'b'] }));
      const started = await start();
      expect(started).not.toHaveProperty('error');
      expect(started).toMatchObject({ state: { action_id: state.action_id } });
      if (!started || !('state' in started) || !started.state) throw new Error('Missing state');
      callKibanaApi.mockRejectedValue(apiError(500));
      expect(await poll(started.state)).toEqual({});
      jest.setSystemTime(new Date(started.state.deadline_at));
      expect(await poll(started.state)).toMatchObject({ output: { status: 'timed_out' } });
      callKibanaApi.mockRejectedValue(apiError(403));
      expect(await poll(started.state)).toMatchObject({
        output: { error_code: 'STATUS_UNREADABLE_FORBIDDEN' },
      });
      callKibanaApi.mockRejectedValue(apiError(404));
      expect(await poll(started.state)).toMatchObject({
        output: { error_code: 'ACTION_NOT_VISIBLE' },
      });
      callKibanaApi.mockClear();
      expect(await poll(undefined)).toMatchObject({ output: { error_code: 'ACTION_NOT_VISIBLE' } });
      expect(callKibanaApi).not.toHaveBeenCalled();
      expect(toResultFields).not.toHaveBeenCalled();
    });
  });
});
