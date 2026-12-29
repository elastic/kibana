/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { registerFormRoutes } from '.';
import { config } from '../../../config';
import { FORM_SUBMITTED_EVENT_TYPE, FORM_VIEWED_EVENT_TYPE } from '../../../forms/form_events';
import { encodeFormLinkId, generateFormSecret } from '../../../forms/form_secret';
import type { RouteDependencies } from '../types';

const FORM_OBJECT_ID = '6f1f6a2e-3c4b-5d6e-8f70-123456789abc';
const LINK_ID = encodeFormLinkId({ formObjectId: FORM_OBJECT_ID, secret: generateFormSecret() });
const REF = { workflowId: 'wf-1', formId: 'default', spaceId: 'default' };
const TRIGGER = {
  type: 'form',
  id: 'default',
  title: 'Feedback',
  inputs: { properties: { message: { type: 'string' } }, required: ['message'] },
};

type Handler = (context: unknown, request: unknown, response: unknown) => Promise<unknown>;

const CONDITIONAL_TRIGGER = {
  ...TRIGGER,
  inputs: {
    properties: { kind: { type: 'string' }, message: { type: 'string' } },
    required: ['kind'],
    if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
    then: { properties: { severity: { type: 'string' } } },
    else: { properties: { idea: { type: 'string' }, votes: { type: 'number' } } },
  },
};

const setup = () => {
  const handlers: Record<string, Handler> = {};
  const versioned = () => ({ addVersion: jest.fn() });
  const router = {
    get: jest.fn(({ path }, handler: Handler) => (handlers[`GET ${path}`] = handler)),
    post: jest.fn(({ path }, handler: Handler) => (handlers[`POST ${path}`] = handler)),
    versioned: { get: versioned, post: versioned, put: versioned },
  };
  const analytics = { reportEvent: jest.fn() };
  const audit = { logFormRequest: jest.fn() };
  const logger = loggingSystemMock.createLogger();
  const usageCounter = { incrementCounter: jest.fn() };
  const httpResources = {
    register: jest.fn((_config, handler: Handler) => (handlers.view = handler)),
  };
  const workflowsService = {
    areFormsEnabled: async () => true,
    resolveWorkflowForm: jest.fn(async () => ({
      workflow: { definition: { triggers: [TRIGGER] } },
      ref: REF,
    })),
    getWorkflowsExecutionEngine: async () => ({
      executeWorkflowAsServiceAccount: async () => ({ workflowExecutionId: 'run-1' }),
    }),
  };
  registerFormRoutes({
    router,
    httpResources,
    workflowsService,
    audit,
    logger,
    config: config.schema.validate({ forms: { enabled: true } }),
    analytics,
    usageCounter,
  } as unknown as RouteDependencies);

  const context = {
    workflows: Promise.resolve({ isWorkflowsAvailable: true }),
    licensing: Promise.resolve({
      license: { isAvailable: true, isActive: true, hasAtLeast: () => true },
    }),
  };
  /** Calls a route and returns its response factory, to read the response the visitor gets. */
  const call = async (
    method: 'VIEW' | 'GET' | 'POST',
    body?: Record<string, unknown>,
    formLinkId = LINK_ID
  ) => {
    const request = httpServerMock.createKibanaRequest({ params: { formLinkId }, body });
    Object.assign(request, { spaceId: 'default' });
    const handler =
      method === 'VIEW'
        ? handlers.view
        : handlers[`${method} /internal/workflows/forms/{formLinkId}`];
    const response = {
      ...httpServerMock.createResponseFactory(),
      renderAnonymousCoreApp: jest.fn(),
    };
    await handler(context, request, response);
    return response;
  };
  return { call, analytics, audit, logger, usageCounter, workflowsService };
};

describe('form route telemetry', () => {
  it('reports a view with the field count', async () => {
    const { call, analytics } = setup();

    await call('GET');

    expect(analytics.reportEvent).toHaveBeenCalledWith(FORM_VIEWED_EVENT_TYPE, {
      workflowId: 'wf-1',
      outcome: 'served',
      fieldCount: 1,
    });
  });

  it('counts the fields of every branch of a conditional form', async () => {
    const { call, analytics, workflowsService } = setup();
    workflowsService.resolveWorkflowForm.mockResolvedValue({
      workflow: { definition: { triggers: [CONDITIONAL_TRIGGER] } },
      ref: REF,
    });

    await call('GET');

    // Two root fields, one `then` field, two `else` fields.
    expect(analytics.reportEvent).toHaveBeenCalledWith(
      FORM_VIEWED_EVENT_TYPE,
      expect.objectContaining({ fieldCount: 5 })
    );
  });

  it('audits and answers the same when the event report throws', async () => {
    const { call, analytics, audit, logger } = setup();
    const accepted = await call('POST', { message: 'x' });
    const served = await call('GET');
    audit.logFormRequest.mockClear();
    analytics.reportEvent.mockImplementation(() => {
      throw new Error('unregistered event type');
    });

    const acceptedWithFailure = await call('POST', { message: 'x' });
    const servedWithFailure = await call('GET');

    expect(acceptedWithFailure.ok.mock.calls).toEqual(accepted.ok.mock.calls);
    expect(acceptedWithFailure.ok).toHaveBeenCalledWith(
      expect.objectContaining({ body: { submitted: true } })
    );
    expect(servedWithFailure.ok.mock.calls).toEqual(served.ok.mock.calls);
    expect(audit.logFormRequest.mock.calls).toEqual([
      [expect.anything(), expect.objectContaining({ kind: 'submit', outcome: 'submitted' })],
      [expect.anything(), expect.objectContaining({ kind: 'load', outcome: 'served' })],
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      `Failed to report the ${FORM_SUBMITTED_EVENT_TYPE} event: unregistered event type`
    );
  });

  it('audits, reports and answers the same when the counter throws', async () => {
    const { call, analytics, audit, logger, usageCounter } = setup();
    const accepted = await call('POST', { message: 'x' });
    audit.logFormRequest.mockClear();
    analytics.reportEvent.mockClear();
    usageCounter.incrementCounter.mockImplementation(() => {
      throw new Error('counter failed');
    });

    const acceptedWithFailure = await call('POST', { message: 'x' });

    expect(acceptedWithFailure.ok.mock.calls).toEqual(accepted.ok.mock.calls);
    expect(audit.logFormRequest.mock.calls).toEqual([
      [expect.anything(), expect.objectContaining({ kind: 'submit', outcome: 'submitted' })],
    ]);
    expect(analytics.reportEvent).toHaveBeenCalledWith(
      FORM_SUBMITTED_EVENT_TYPE,
      expect.objectContaining({ outcome: 'submitted' })
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to report the form_submission counter: counter failed'
    );
  });

  it('audits before it reports the event', async () => {
    const { call, analytics, audit } = setup();

    await call('POST', { message: 'x' });

    expect(audit.logFormRequest.mock.invocationCallOrder[0]).toBeLessThan(
      analytics.reportEvent.mock.invocationCallOrder[0]
    );
  });

  it('counts and reports accepted and invalid submits, without the values', async () => {
    const { call, analytics, usageCounter } = setup();

    await call('POST', { message: 'secret value' });
    await call('POST', {});

    expect(usageCounter.incrementCounter.mock.calls).toEqual([
      [{ counterName: 'form_submission', counterType: 'accepted' }],
      [{ counterName: 'form_submission', counterType: 'invalid_input' }],
    ]);
    expect(analytics.reportEvent.mock.calls).toEqual([
      [FORM_SUBMITTED_EVENT_TYPE, { workflowId: 'wf-1', outcome: 'submitted', fieldCount: 1 }],
      [
        FORM_SUBMITTED_EVENT_TYPE,
        { workflowId: 'wf-1', outcome: 'invalid_input', fieldCount: 0, invalidFieldCount: 1 },
      ],
    ]);
    const reported = JSON.stringify(analytics.reportEvent.mock.calls);
    expect(reported).not.toContain('secret value');
    expect(reported).not.toContain(LINK_ID);
  });

  it('reports a visit once: the form load after the app shell, or the failed page', async () => {
    const { call, analytics } = setup();

    await call('VIEW');
    await call('GET');
    await call('VIEW', undefined, 'not-a-link');

    expect(analytics.reportEvent.mock.calls).toEqual([
      [FORM_VIEWED_EVENT_TYPE, { workflowId: 'wf-1', outcome: 'served', fieldCount: 1 }],
      [FORM_VIEWED_EVENT_TYPE, { workflowId: undefined, outcome: 'not_found' }],
    ]);
  });

  it('counts a failed run as an error', async () => {
    const { call, usageCounter, workflowsService } = setup();
    workflowsService.getWorkflowsExecutionEngine = async () => ({
      executeWorkflowAsServiceAccount: async () => {
        throw new Error('boom');
      },
    });

    await call('POST', { message: 'x' });

    expect(usageCounter.incrementCounter).toHaveBeenCalledWith({
      counterName: 'form_submission',
      counterType: 'error',
    });
  });

  it('reports a wrong link without a workflow', async () => {
    const { call, analytics, usageCounter } = setup();

    await call('POST', { message: 'x' }, 'not-a-link');

    expect(usageCounter.incrementCounter).toHaveBeenCalledWith({
      counterName: 'form_submission',
      counterType: 'not_found',
    });
    expect(analytics.reportEvent).toHaveBeenCalledWith(FORM_SUBMITTED_EVENT_TYPE, {
      workflowId: undefined,
      outcome: 'not_found',
      fieldCount: 1,
    });
  });
});
