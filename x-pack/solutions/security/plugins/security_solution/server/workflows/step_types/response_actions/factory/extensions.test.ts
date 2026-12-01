/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import {
  assertValidDispatchErrorRules,
  DEFAULT_DISPATCH_ERROR_RULES,
  mapDispatchError,
} from './errors';
import type { DispatchErrorRule } from './errors';
import { dispatchResponseAction } from './dispatch';
import { pollResponseAction } from './poll';

const options = { stepId: 'security.testFactoryStep', privilege: 'canGetRunningProcesses' };
const rule: DispatchErrorRule = {
  status: 400,
  match: { bodyCode: 'TEST_CODE' },
  code: 'UNSUPPORTED_AGENT_TYPE_COMMAND',
  message: 'Unsupported command. No action was created.',
};
const apiError = (status: number, body: object) =>
  new KibanaApiCallError({ status, body, headers: {}, message: 'HTTP error' });
const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
const contextManager: StepHandlerContext['contextManager'] = {
  callKibanaApi: jest.fn(),
  getFakeRequest: jest.fn(),
  getContext: jest.fn(),
  renderInputTemplate: (value) => value,
  getScopedEsClient: jest.fn(),
};
const state = {
  action_id: 'action',
  started_at: '2026-12-01T00:00:00.000Z',
  deadline_at: '2026-12-01T00:15:00.000Z',
  endpoint_ids: ['a', 'b'],
  dispatched_endpoint_ids: ['a', 'b'],
};
const context = {
  contextManager,
  logger,
  state,
  input: { endpoint_ids: ['a', 'b'], max_items: 3 },
  attempt: 1,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(new Date(state.started_at));
});
afterEach(() => jest.useRealTimers());

describe('response action factory extensions', () => {
  describe('mapDispatchError', () => {
    it('should pin every default rule', () => {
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
      [{ attributes: { code: 'TEST_CODE' } }, rule],
      [{ message: 'route message' }, { ...rule, match: { routeMessage: 'route message' } }],
    ])('should match a custom rule for %j', (body, customRule) => {
      expect(
        mapDispatchError(apiError(400, body), { ...options, rules: [customRule] })
      ).toMatchObject({
        kind: 'rejected',
        error: { message: rule.message, details: { code: rule.code } },
      });
    });
    it('should use the first custom rule before the default rules', () => {
      const customRule = { ...rule, match: DEFAULT_DISPATCH_ERROR_RULES[0].match };
      expect(
        mapDispatchError(
          apiError(400, { message: 'The host does not have Elastic Defend integration installed' }),
          { ...options, rules: [customRule, { ...customRule, code: 'INVALID_INPUT' }] }
        )
      ).toMatchObject({ error: { details: { code: rule.code } } });
    });
  });
  describe('assertValidDispatchErrorRules', () => {
    it.each([399, 401, 403, 408, 500, NaN, 400.5])('should reject status %s', (status) => {
      expect(() => assertValidDispatchErrorRules([{ ...rule, status }], options.stepId)).toThrow(
        options.stepId
      );
    });
    it('should reject a message without the required suffix', () => {
      expect(() =>
        assertValidDispatchErrorRules([{ ...rule, message: 'Rejected' }], options.stepId)
      ).toThrow(options.stepId);
    });
    it('should accept custom and default rules', () => {
      expect(() =>
        assertValidDispatchErrorRules([rule, ...DEFAULT_DISPATCH_ERROR_RULES], options.stepId)
      ).not.toThrow();
    });
  });
  describe('dispatchResponseAction', () => {
    it('should forward error rules after exactly one POST', async () => {
      jest
        .mocked(contextManager.callKibanaApi)
        .mockRejectedValueOnce(apiError(400, { attributes: { code: 'TEST_CODE' } }));
      expect(
        await dispatchResponseAction(context, {
          ...options,
          path: '/test',
          input: {
            endpointIds: ['a'],
            agentType: 'endpoint',
            waitMs: 1000,
            body: { endpoint_ids: ['a'], agent_type: 'endpoint' },
          },
          errorRules: [rule],
        })
      ).toMatchObject({ kind: 'rejected', error: { details: { code: rule.code } } });
      expect(contextManager.callKibanaApi).toHaveBeenCalledTimes(1);
    });
  });
  describe('pollResponseAction', () => {
    const terminalReply = () => {
      jest.mocked(contextManager.callKibanaApi).mockResolvedValueOnce({
        status: 200,
        headers: {},
        body: {
          data: {
            agents: ['a', 'b'],
            agentState: {
              a: { isCompleted: true, wasSuccessful: true },
              b: { isCompleted: true, wasSuccessful: true },
            },
          },
        },
      });
    };
    it('should add fields in order without allowing any shared field to be injected', async () => {
      terminalReply();
      const toResultFields = jest.fn(({ input }: { input: typeof context.input }) => ({
        endpoint_id: 'wrong',
        agent_type: 'wrong',
        status: 'failed',
        host_name: 'injected',
        completed_at: 'injected',
        error: { message: 'injected' },
        item_count: input.max_items,
      }));
      const result = await pollResponseAction(context, { ...options, toResultFields });
      expect(result.output?.results).toEqual([
        { endpoint_id: 'a', agent_type: 'endpoint', status: 'success', item_count: 3 },
        { endpoint_id: 'b', agent_type: 'endpoint', status: 'success', item_count: 3 },
      ]);
      expect(toResultFields.mock.calls.map(([args]) => args.input)).toEqual([
        context.input,
        context.input,
      ]);
    });
    it('should drop only the throwing host extras and warn once', async () => {
      terminalReply();
      const toResultFields = jest
        .fn()
        .mockImplementationOnce(() => {
          throw new Error('hook failed');
        })
        .mockReturnValueOnce({ item_count: 1 });
      const result = await pollResponseAction(context, { ...options, toResultFields });
      expect(result.output?.status).toBe('success');
      expect(result.output?.results[0]).not.toHaveProperty('item_count');
      expect(result.output?.results[1]).toHaveProperty('item_count', 1);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('hook failed'));
    });
    it.each(['pending', 'forbidden', 'missing'] as const)(
      'should skip the hook for %s',
      async (mode) => {
        const toResultFields = jest.fn();
        if (mode === 'forbidden')
          jest.mocked(contextManager.callKibanaApi).mockRejectedValueOnce(apiError(403, {}));
        if (mode === 'pending')
          jest.mocked(contextManager.callKibanaApi).mockResolvedValueOnce({
            status: 200,
            headers: {},
            body: { data: { agents: ['a', 'b'] } },
          });
        await pollResponseAction(
          { ...context, state: mode === 'missing' ? undefined : state },
          { ...options, toResultFields }
        );
        expect(toResultFields).not.toHaveBeenCalled();
      }
    );
  });
});
