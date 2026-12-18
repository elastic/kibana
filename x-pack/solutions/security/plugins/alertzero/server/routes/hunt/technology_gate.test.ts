/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { ALERTZERO_HUNT_TECHNOLOGY_GATE_SETTING_ID } from '@kbn/alertzero-common';
import { buildHuntInvestigationConversationId } from '../../services/watches/hunt/common/hunt_investigation_id';
import type { RouteDependencies } from '../register_routes';
import { registerTechnologyGateRoute } from './technology_gate';

jest.mock('../../services/watches/hunt/common/evaluate_technology_gate', () => ({
  evaluateTechnologyGate: jest.fn(),
}));
jest.mock('./lib/hunt_models', () => ({
  resolveHuntModels: jest.fn().mockResolvedValue({ models: {}, failures: [] }),
}));
jest.mock('./resolve_hunt_universe', () => ({
  resolveHuntUniverse: jest.fn().mockResolvedValue({ patterns: ['logs-*'], policySkipped: [] }),
}));
jest.mock('./hunt_es_client', () => ({ huntEsClient: jest.fn().mockReturnValue({}) }));

const { evaluateTechnologyGate: mockEvaluate } = jest.requireMock(
  '../../services/watches/hunt/common/evaluate_technology_gate'
);

const NO_DATA = {
  outcome: 'no_data' as const,
  technology: 'Siemens RUGGEDCOM APE1808',
  checked: ['IOC Hunt found no match in any index', 'the dataset-match model named no dataset'],
};

const makeDeps = ({ spaceId = 'default' }: { spaceId?: string } = {}) => {
  const addVersion = jest.fn();
  const router = { versioned: { post: jest.fn().mockReturnValue({ addVersion }) } };
  const logger = loggingSystemMock.createLogger();
  const { createConversationNotFoundError } = jest.requireActual('@kbn/agent-builder-common');
  const conversationClient = {
    get: jest
      .fn()
      .mockRejectedValue(createConversationNotFoundError({ conversationId: 'missing' })),
  };

  registerTechnologyGateRoute({
    router: router as unknown as RouteDependencies['router'],
    logger,
    getSpaceId: () => spaceId,
    getClusterClient: jest.fn(),
    isCpsEnabled: () => false,
    getHuntServices: () => ({ getInference: jest.fn(), getSearchInferenceEndpoints: jest.fn() }),
    getAgentBuilderConversations: () => ({
      getScopedClient: jest.fn().mockResolvedValue(conversationClient),
    }),
  } as unknown as RouteDependencies);

  const asInternalUser = {
    update: jest.fn().mockResolvedValue({ result: 'updated' }),
    search: jest.fn().mockResolvedValue({ hits: { hits: [{ _id: 'report-1' }] } }),
  };
  const settingsGet = jest.fn().mockResolvedValue(true);
  const context = {
    alertzero: Promise.resolve({
      subscription: 'available',
      hasRequiredDependencies: true,
      isSpaceSupported: true,
    }),
    core: Promise.resolve({
      elasticsearch: { client: { asInternalUser } },
      uiSettings: { client: { get: settingsGet } },
    }),
  };

  const validateBody = (body: unknown) =>
    addVersion.mock.calls[0][0].validate.request.body(body, {
      ok: (value: unknown) => ({ value }),
      badRequest: (message: string) => ({ error: message }),
    });

  return {
    routeConfig: router.versioned.post.mock.calls[0][0],
    validateBody,
    handler: addVersion.mock.calls[0][1] as (
      context: unknown,
      request: ReturnType<typeof httpServerMock.createKibanaRequest>,
      response: ReturnType<typeof httpServerMock.createResponseFactory>
    ) => Promise<unknown>,
    context,
    asInternalUser,
    conversationClient,
    settingsGet,
    logger,
  };
};

const requestFor = (body: Record<string, unknown> = {}) =>
  httpServerMock.createKibanaRequest({
    body: { report_id: 'report-1', trigger: 'scheduled', tier2_when: 'always', ...body },
  });

const bodyOf = (response: ReturnType<typeof httpServerMock.createResponseFactory>) =>
  (response.ok as jest.Mock).mock.calls[0][0].body;

describe('registerTechnologyGateRoute', () => {
  beforeEach(() => {
    mockEvaluate.mockReset().mockResolvedValue(NO_DATA);
  });

  describe('the route itself', () => {
    it('requires write privilege, because it stamps a report', () => {
      expect(makeDeps().routeConfig.security.authz.requiredPrivileges).toEqual(['alertzero_write']);
    });

    it('is an internal route', () => {
      expect(makeDeps().routeConfig.access).toBe('internal');
    });

    it('404s without deciding when the space setting is off', async () => {
      const { handler, context } = makeDeps();
      const response = httpServerMock.createResponseFactory();
      const gated = {
        ...context,
        core: Promise.resolve({
          elasticsearch: { client: { asInternalUser: {} } },
          uiSettings: { client: { get: jest.fn().mockResolvedValue(false) } },
        }),
      };

      await handler(gated, requestFor(), response);

      expect(response.notFound).toHaveBeenCalled();
      expect(mockEvaluate).not.toHaveBeenCalled();
    });

    it('answers a missing subscription with 403 through the shared gate', async () => {
      const { handler, context } = makeDeps();
      const response = httpServerMock.createResponseFactory();

      await handler(
        {
          ...context,
          alertzero: Promise.resolve({
            subscription: 'license_required',
            hasRequiredDependencies: true,
            isSpaceSupported: true,
          }),
        },
        requestFor(),
        response
      );

      expect(response.forbidden).toHaveBeenCalled();
      expect(mockEvaluate).not.toHaveBeenCalled();
    });
  });

  describe('the body', () => {
    it('accepts a report id, a trigger and a tier2_when', () => {
      expect(
        makeDeps().validateBody({ report_id: 'r', trigger: 'scheduled', tier2_when: 'on_hits' })
      ).toEqual({ value: { report_id: 'r', trigger: 'scheduled', tier2_when: 'on_hits' } });
    });

    it.each([
      ['an unknown property', { report_id: 'r', trigger: 'scheduled', extra: 1 }],
      ['a report id past 256 characters', { report_id: 'r'.repeat(257), trigger: 'scheduled' }],
      ['an empty report id', { report_id: '', trigger: 'scheduled' }],
      ['an unknown trigger', { report_id: 'r', trigger: 'always' }],
      ['an unknown tier2_when', { report_id: 'r', trigger: 'scheduled', tier2_when: 'x' }],
      ['no trigger', { report_id: 'r' }],
    ])('rejects %s', (_label, body) => {
      expect(makeDeps().validateBody(body)).toHaveProperty('error');
    });
  });

  describe('the kill switch', () => {
    it('answers unknown without any work when the setting is off', async () => {
      const { handler, context, settingsGet, asInternalUser } = makeDeps();
      settingsGet.mockImplementation(async (id: string) =>
        id === ALERTZERO_HUNT_TECHNOLOGY_GATE_SETTING_ID ? false : true
      );
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(bodyOf(response).outcome).toBe('unknown');
      expect(mockEvaluate).not.toHaveBeenCalled();
      expect(asInternalUser.search).not.toHaveBeenCalled();
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });

    it('answers unknown without any work when the setting cannot be read', async () => {
      const { handler, context, settingsGet, asInternalUser } = makeDeps();
      settingsGet.mockImplementation(async (id: string) => {
        if (id === ALERTZERO_HUNT_TECHNOLOGY_GATE_SETTING_ID) throw new Error('settings down');
        return true;
      });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(bodyOf(response).outcome).toBe('unknown');
      expect(mockEvaluate).not.toHaveBeenCalled();
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });
  });

  describe('the report', () => {
    it('404s without deciding or stamping when it is not visible in the request space', async () => {
      const { handler, context, asInternalUser } = makeDeps({ spaceId: 'space-a' });
      asInternalUser.search.mockResolvedValue({ hits: { hits: [] } });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor({ report_id: 'other-space-report' }), response);

      expect(response.notFound).toHaveBeenCalled();
      expect(mockEvaluate).not.toHaveBeenCalled();
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });

    it('404s for an id that is not a report at all', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      asInternalUser.search.mockResolvedValue({ hits: { hits: [] } });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor({ report_id: 'not-a-report' }), response);

      expect(response.notFound).toHaveBeenCalled();
    });

    it('checks visibility for the request space', async () => {
      const { handler, context, asInternalUser } = makeDeps({ spaceId: 'space-a' });

      await handler(context, requestFor(), httpServerMock.createResponseFactory());

      expect(JSON.stringify(asInternalUser.search.mock.calls[0][0])).toContain('space-a');
    });
  });

  describe('what ends in unknown, with no stamp', () => {
    it('a manual trigger, without deciding', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor({ trigger: 'manual' }), response);

      expect(bodyOf(response)).toEqual({ outcome: 'unknown', why: 'manual run' });
      expect(mockEvaluate).not.toHaveBeenCalled();
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });

    it('a report that already has an Investigation', async () => {
      const { handler, context, conversationClient, asInternalUser } = makeDeps({
        spaceId: 'hunt-space',
      });
      conversationClient.get.mockReset().mockResolvedValue({ id: 'existing' });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(conversationClient.get).toHaveBeenCalledWith(
        buildHuntInvestigationConversationId({ spaceId: 'hunt-space', reportId: 'report-1' })
      );
      expect(bodyOf(response).outcome).toBe('unknown');
      expect(mockEvaluate).not.toHaveBeenCalled();
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });

    it('an Investigation check that fails for any other reason', async () => {
      const { handler, context, conversationClient, asInternalUser } = makeDeps();
      conversationClient.get.mockReset().mockRejectedValue(new Error('es down'));
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(bodyOf(response).outcome).toBe('unknown');
      expect(mockEvaluate).not.toHaveBeenCalled();
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });

    it('a decision that threw', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      mockEvaluate.mockRejectedValue(new Error('boom'));
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(bodyOf(response).outcome).toBe('unknown');
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });

    it('an unknown decision, with its reason', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      mockEvaluate.mockResolvedValue({ outcome: 'unknown', why: 'the model call failed' });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(bodyOf(response)).toEqual({ outcome: 'unknown', why: 'the model call failed' });
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });

    it('an applicable decision', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      mockEvaluate.mockResolvedValue({ outcome: 'applicable', basis: 'IOC Hunt hit an index' });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(bodyOf(response)).toEqual({ outcome: 'applicable' });
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });

    it('a stamp that fails', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      asInternalUser.update.mockRejectedValue(new Error('strict mapping'));
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(bodyOf(response).outcome).toBe('unknown');
    });

    it('a stamp that finds the report already settled', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      asInternalUser.update.mockResolvedValue({ result: 'noop' });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(bodyOf(response)).toEqual({
        outcome: 'unknown',
        why: 'the report was already settled',
      });
    });

    it('a deadline that passed before the stamp', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      const aborted$ = new Subject<void>();
      const request = requestFor();
      Object.assign(request.events, { aborted$ });
      mockEvaluate.mockImplementation(async () => {
        aborted$.next();
        return NO_DATA;
      });
      const response = httpServerMock.createResponseFactory();

      await handler(context, request, response);

      expect(bodyOf(response)).toEqual({ outcome: 'unknown', why: 'the deadline passed' });
      expect(asInternalUser.update).not.toHaveBeenCalled();
    });
  });

  describe('a skip', () => {
    it('stamps the report as the internal user in the request space, then answers no_data', async () => {
      const { handler, context, asInternalUser } = makeDeps({ spaceId: 'hunt-space' });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      expect(asInternalUser.update).toHaveBeenCalledTimes(1);
      expect(asInternalUser.update.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          index: '.kibana-threat-reports',
          id: 'report-1',
          script: expect.objectContaining({
            params: expect.objectContaining({
              space_id: 'hunt-space',
              not_applicable: true,
              skip_detail: expect.stringContaining('Siemens RUGGEDCOM APE1808. Checked: '),
            }),
          }),
        })
      );
      expect(bodyOf(response)).toEqual(NO_DATA);
    });

    it('decides with the request trigger, tier2_when and a deadline signal', async () => {
      const { handler, context } = makeDeps();

      await handler(
        context,
        requestFor({ tier2_when: 'on_hits' }),
        httpServerMock.createResponseFactory()
      );

      expect(mockEvaluate.mock.calls[0][1]).toEqual({
        reportId: 'report-1',
        trigger: 'scheduled',
        tier2When: 'on_hits',
      });
      expect(mockEvaluate.mock.calls[0][2].signal).toBeInstanceOf(AbortSignal);
    });

    it('strips control characters and bounds what it stores and returns', async () => {
      const { handler, context, asInternalUser } = makeDeps();
      mockEvaluate.mockResolvedValue({
        outcome: 'no_data',
        technology: `Evil\u0007\n${'x'.repeat(500)}`,
        checked: Array.from({ length: 40 }, (_, i) => `check\u001b[31m ${i} ${'y'.repeat(900)}`),
      });
      const response = httpServerMock.createResponseFactory();

      await handler(context, requestFor(), response);

      const body = bodyOf(response);
      expect(body.technology).not.toMatch(/[\u0000-\u001f]/);
      expect(body.technology.length).toBeLessThanOrEqual(200);
      expect(body.checked).toHaveLength(20);
      expect(body.checked.every((entry: string) => !/[\u0000-\u001f]/.test(entry))).toBe(true);
      expect(body.checked.every((entry: string) => entry.length <= 500)).toBe(true);
      expect(
        asInternalUser.update.mock.calls[0][0].script.params.skip_detail.length
      ).toBeLessThanOrEqual(500);
    });

    it('logs the outcome and reason code at info, never the technology or what was checked', async () => {
      const { handler, context, logger } = makeDeps();

      await handler(context, requestFor(), httpServerMock.createResponseFactory());

      const infoLines = (logger.info as jest.Mock).mock.calls.map(([line]) => String(line));
      expect(infoLines).toEqual(['technology_gate: no_data (no_data)']);
      expect(infoLines.join('\n')).not.toMatch(/Siemens|IOC Hunt/);
    });
  });
});
