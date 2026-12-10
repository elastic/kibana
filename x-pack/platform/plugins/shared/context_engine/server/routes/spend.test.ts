/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, RequestHandler } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { registerSpendRoutes } from './spend';
import { AI_INDEX_SPEND_PATH, SPACE_SPEND_PATH } from '../../common/constants';
import { WorkflowsManagementOperationPrivileges } from '@kbn/workflows';
import { apiPrivileges } from '../../common/features';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import type { SpendServiceApi } from '../spend';
import type { AiIndexSpend, SpaceSpendResponse, SpendTotals } from '../../common/spend';

interface RegisteredRoute {
  config: {
    path: string;
    access: string;
    security: { authz: { requiredPrivileges: string[]; extendedPrivileges?: string[] } };
  };
  handler: RequestHandler;
}

const emptySpend: SpendTotals = {
  cost_usd: 0,
  unpriced_tokens: 0,
  tokens: { input_tokens: 0, output_tokens: 0, cached_tokens: 0 },
};

describe('spend routes', () => {
  let routes: Record<string, RegisteredRoute>;
  let response: ReturnType<typeof httpServerMock.createResponseFactory>;
  let featureFlagEnabled: boolean;
  let spendService: jest.Mocked<SpendServiceApi>;
  let getWorkflowsSourceByIds: jest.Mock;

  let savedObjectsClient: ReturnType<typeof savedObjectsClientMock.create>;

  const createContext = () =>
    ({
      core: Promise.resolve({
        savedObjects: { client: savedObjectsClient },
        uiSettings: {
          client: { get: jest.fn().mockImplementation(async () => featureFlagEnabled) },
        },
      }),
    }) as unknown as Parameters<RequestHandler>[0];

  const getRoute = (path: string): RegisteredRoute => {
    const route = routes[path];
    expect(route).toBeDefined();
    return route;
  };

  const workflowsReadAuthz = Object.fromEntries(
    WorkflowsManagementOperationPrivileges.read.map((privilege) => [privilege, true])
  );

  const managedReadAuthz = (granted: boolean) =>
    Object.fromEntries(
      WorkflowsManagementOperationPrivileges.readManaged.map((privilege) => [privilege, granted])
    );

  const callRoute = async (
    path: string,
    { authzResult, ...request }: Record<string, unknown> & { authzResult?: Record<string, boolean> }
  ) =>
    getRoute(path).handler(
      createContext(),
      httpServerMock.createKibanaRequest({
        ...request,
        kibanaRequestState: {
          requestId: '123',
          requestUuid: '123e4567-e89b-12d3-a456-426614174000',
          startTime: new Date('2025-01-01T00:00:00.000Z').getTime(),
          authzResult,
        },
      }),
      response
    );

  beforeEach(() => {
    routes = {};
    featureFlagEnabled = true;
    savedObjectsClient = savedObjectsClientMock.create();
    getWorkflowsSourceByIds = jest.fn().mockResolvedValue([]);
    response = httpServerMock.createResponseFactory();
    spendService = {
      getSpaceSpend: jest.fn(),
      getAiIndexSpend: jest.fn(),
    };

    const router = {
      versioned: {
        get: jest.fn((config: RegisteredRoute['config']) => ({
          addVersion: (_versionConfig: unknown, handler: RequestHandler) => {
            routes[config.path] = { config, handler };
            return { addVersion: jest.fn() };
          },
        })),
      },
    } as unknown as IRouter;

    registerSpendRoutes({
      router,
      logger: loggingSystemMock.createLogger(),
      getSpendService: () => spendService,
      getSpaces: async () => undefined,
      getWorkflowsManagement: async () => ({ getWorkflowsSourceByIds }),
    });
  });

  it('registers internal read-only routes', () => {
    for (const path of [SPACE_SPEND_PATH, AI_INDEX_SPEND_PATH]) {
      expect(getRoute(path).config).toMatchObject({
        access: 'internal',
        security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
      });
    }
  });

  it('404s while Context Engine is disabled', async () => {
    featureFlagEnabled = false;

    await callRoute(SPACE_SPEND_PATH, {});

    expect(response.notFound).toHaveBeenCalled();
    expect(spendService.getSpaceSpend).not.toHaveBeenCalled();
  });

  it('returns the spend of the default space', async () => {
    const spend: SpaceSpendResponse = {
      period: { start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z' },
      pricing: { source: 'unavailable' },
      space: emptySpend,
      ai_indices: [],
    };
    spendService.getSpaceSpend.mockResolvedValue(spend);

    await callRoute(SPACE_SPEND_PATH, {});

    expect(spendService.getSpaceSpend).toHaveBeenCalledWith('default');
    expect(response.ok).toHaveBeenCalledWith({ body: spend });
  });

  it('returns the AI index spend with whether the user can read the token usage dashboard', async () => {
    const spend: AiIndexSpend = {
      ai_index_id: 'tickets',
      period: { start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z' },
      pricing: { source: 'unavailable' },
      ai_index: emptySpend,
      workflows: [],
    };
    spendService.getAiIndexSpend.mockResolvedValue(spend);
    savedObjectsClient.get.mockResolvedValue({
      id: 'kibana-inference-token-usage',
      type: 'dashboard',
      attributes: {},
      references: [],
    });

    await callRoute(AI_INDEX_SPEND_PATH, { params: { aiIndexId: 'tickets' } });

    expect(response.ok).toHaveBeenCalledWith({
      body: { ...spend, token_usage_dashboard_readable: true },
    });
  });

  it('folds the spend of workflows the caller cannot read into one total', async () => {
    const workflowSpend = (cost: number) => ({
      cost_usd: cost,
      unpriced_tokens: 0,
      tokens: { input_tokens: cost * 100, output_tokens: 0, cached_tokens: 0 },
    });
    spendService.getAiIndexSpend.mockResolvedValue({
      ai_index_id: 'tickets',
      period: { start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z' },
      pricing: { source: 'unavailable' },
      ai_index: workflowSpend(6),
      workflows: [
        { workflow_id: 'wf-ok', removed: false, spend: workflowSpend(1) },
        { workflow_id: 'wf-secret-a', removed: false, spend: workflowSpend(2) },
        { workflow_id: 'wf-secret-b', removed: true, spend: workflowSpend(3) },
      ],
    });
    getWorkflowsSourceByIds.mockResolvedValue([{ id: 'wf-ok', name: 'Nightly' }]);

    await callRoute(AI_INDEX_SPEND_PATH, {
      params: { aiIndexId: 'tickets' },
      authzResult: workflowsReadAuthz,
    });

    expect(getWorkflowsSourceByIds).toHaveBeenCalledTimes(1);
    expect(getWorkflowsSourceByIds).toHaveBeenCalledWith(
      ['wf-ok', 'wf-secret-a', 'wf-secret-b'],
      'default',
      ['id', 'name', 'managed'],
      expect.anything(),
      { includeDeleted: true }
    );
    const [{ body }] = response.ok.mock.calls[0] as unknown as [
      { body: { workflows: Array<{ workflow_id: string }>; other_workflows: unknown } },
    ];
    expect(body.workflows.map(({ workflow_id: id }) => id)).toEqual(['wf-ok']);
    expect(body.other_workflows).toEqual({ count: 2, spend: workflowSpend(5) });
    expect(JSON.stringify(body)).not.toContain('wf-secret');
  });

  it('keeps the row of a deleted workflow the caller could read, and folds an unreadable deleted one', async () => {
    const workflowSpend = (cost: number) => ({
      cost_usd: cost,
      unpriced_tokens: 0,
      tokens: { input_tokens: cost * 100, output_tokens: 0, cached_tokens: 0 },
    });
    spendService.getAiIndexSpend.mockResolvedValue({
      ai_index_id: 'tickets',
      period: { start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z' },
      pricing: { source: 'unavailable' },
      ai_index: workflowSpend(3),
      workflows: [
        { workflow_id: 'wf-deleted-readable', removed: true, spend: workflowSpend(1) },
        { workflow_id: 'wf-deleted-secret', removed: true, spend: workflowSpend(2) },
      ],
    });
    // The management API returns soft-deleted workflows only when they are readable.
    getWorkflowsSourceByIds.mockResolvedValue([{ id: 'wf-deleted-readable', name: 'Old nightly' }]);

    await callRoute(AI_INDEX_SPEND_PATH, {
      params: { aiIndexId: 'tickets' },
      authzResult: workflowsReadAuthz,
    });

    const [{ body }] = response.ok.mock.calls[0] as unknown as [
      { body: { workflows: unknown[]; other_workflows: unknown } },
    ];
    expect(body.workflows).toEqual([
      {
        workflow_id: 'wf-deleted-readable',
        workflow_name: 'Old nightly',
        removed: true,
        spend: workflowSpend(1),
      },
    ]);
    expect(body.other_workflows).toEqual({ count: 1, spend: workflowSpend(2) });
    expect(JSON.stringify(body)).not.toContain('wf-deleted-secret');
  });

  describe('managed workflows', () => {
    const workflowSpend = (cost: number) => ({
      cost_usd: cost,
      unpriced_tokens: 0,
      tokens: { input_tokens: cost * 100, output_tokens: 0, cached_tokens: 0 },
    });
    const mockSpendOfManagedAndPlain = () => {
      spendService.getAiIndexSpend.mockResolvedValue({
        ai_index_id: 'tickets',
        period: { start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z' },
        pricing: { source: 'unavailable' },
        ai_index: workflowSpend(6),
        workflows: [
          { workflow_id: 'wf-plain', removed: false, spend: workflowSpend(1) },
          { workflow_id: 'wf-dreaming', removed: false, spend: workflowSpend(2) },
          { workflow_id: 'wf-dreaming-deleted', removed: true, spend: workflowSpend(3) },
        ],
      });
      getWorkflowsSourceByIds.mockResolvedValue([
        { id: 'wf-plain', name: 'Plain', managed: false },
        { id: 'wf-dreaming', name: 'Dreaming', managed: true },
        { id: 'wf-dreaming-deleted', name: 'Old dreaming', managed: true },
      ]);
    };

    const [readAction, readManagedAction] = WorkflowsManagementOperationPrivileges.readManaged;

    it.each([
      ['only the base read action', { [readAction]: true, [readManagedAction]: false }],
      ['no result for the managed action', { [readAction]: true }],
    ])(
      'keeps the plain row and folds managed workflows, deleted ones included, with %s',
      async (_label, authzResult) => {
        mockSpendOfManagedAndPlain();

        await callRoute(AI_INDEX_SPEND_PATH, { params: { aiIndexId: 'tickets' }, authzResult });

        const [{ body }] = response.ok.mock.calls[0] as unknown as [
          { body: { workflows: Array<{ workflow_id: string }>; other_workflows: unknown } },
        ];
        expect(body.workflows.map(({ workflow_id: id }) => id)).toEqual(['wf-plain']);
        expect(body.other_workflows).toEqual({ count: 2, spend: workflowSpend(5) });
        expect(JSON.stringify(body)).not.toContain('Dreaming');
        expect(JSON.stringify(body)).not.toContain('dreaming');
      }
    );

    it.each([
      ['neither action', { [readAction]: false, [readManagedAction]: false }],
      ['only the managed read action', { [readAction]: false, [readManagedAction]: true }],
    ])(
      'folds every workflow with %s, as plain Workflows read is missing',
      async (_l, authzResult) => {
        mockSpendOfManagedAndPlain();

        await callRoute(AI_INDEX_SPEND_PATH, { params: { aiIndexId: 'tickets' }, authzResult });

        const [{ body }] = response.ok.mock.calls[0] as unknown as [
          { body: { workflows: unknown[]; other_workflows: { count: number } } },
        ];
        expect(body.workflows).toEqual([]);
        expect(body.other_workflows.count).toBe(3);
      }
    );

    it('keeps managed workflows with the managed read privilege', async () => {
      mockSpendOfManagedAndPlain();

      await callRoute(AI_INDEX_SPEND_PATH, {
        params: { aiIndexId: 'tickets' },
        authzResult: managedReadAuthz(true),
      });

      const [{ body }] = response.ok.mock.calls[0] as unknown as [
        { body: { workflows: unknown[]; other_workflows?: unknown } },
      ];
      expect(body.workflows).toHaveLength(3);
      expect(body.other_workflows).toBeUndefined();
    });

    it('folds every workflow when the privilege result is missing', async () => {
      mockSpendOfManagedAndPlain();

      await callRoute(AI_INDEX_SPEND_PATH, { params: { aiIndexId: 'tickets' } });

      const [{ body }] = response.ok.mock.calls[0] as unknown as [
        { body: { workflows: unknown[]; other_workflows: { count: number } } },
      ];
      expect(getWorkflowsSourceByIds).not.toHaveBeenCalled();
      expect(body.workflows).toEqual([]);
      expect(body.other_workflows.count).toBe(3);
    });

    it('declares reading managed workflows as an extended privilege of the route', () => {
      expect(getRoute(AI_INDEX_SPEND_PATH).config.security).toEqual({
        authz: {
          requiredPrivileges: [apiPrivileges.readContextEngine],
          extendedPrivileges: [...WorkflowsManagementOperationPrivileges.readManaged],
        },
      });
    });
  });

  it('folds every workflow when the caller lacks the Workflows read privilege', async () => {
    const workflowSpend = (cost: number) => ({
      cost_usd: cost,
      unpriced_tokens: 0,
      tokens: { input_tokens: cost * 100, output_tokens: 0, cached_tokens: 0 },
    });
    spendService.getAiIndexSpend.mockResolvedValue({
      ai_index_id: 'tickets',
      period: { start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z' },
      pricing: { source: 'unavailable' },
      ai_index: workflowSpend(3),
      workflows: [
        { workflow_id: 'wf-a', removed: false, spend: workflowSpend(1) },
        { workflow_id: 'wf-b', removed: true, spend: workflowSpend(2) },
      ],
    });
    getWorkflowsSourceByIds.mockResolvedValue([{ id: 'wf-a' }, { id: 'wf-b' }]);
    await callRoute(AI_INDEX_SPEND_PATH, {
      params: { aiIndexId: 'tickets' },
      authzResult: { [WorkflowsManagementOperationPrivileges.read[0]]: false },
    });

    const [{ body }] = response.ok.mock.calls[0] as unknown as [
      { body: { workflows: unknown[]; other_workflows: unknown } },
    ];
    expect(getWorkflowsSourceByIds).not.toHaveBeenCalled();
    expect(body.workflows).toEqual([]);
    expect(body.other_workflows).toEqual({ count: 2, spend: workflowSpend(3) });
    expect(JSON.stringify(body)).not.toContain('wf-');
  });

  it('reports the dashboard as not readable when the lookup fails, without failing the request', async () => {
    spendService.getAiIndexSpend.mockResolvedValue({
      ai_index_id: 'tickets',
      period: { start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z' },
      pricing: { source: 'unavailable' },
      ai_index: emptySpend,
      workflows: [],
    });
    savedObjectsClient.get.mockRejectedValue(new Error('forbidden'));

    await callRoute(AI_INDEX_SPEND_PATH, { params: { aiIndexId: 'tickets' } });

    expect(response.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({ token_usage_dashboard_readable: false }),
    });
  });

  it('maps a missing AI index to 404', async () => {
    spendService.getAiIndexSpend.mockRejectedValue(new AiIndexNotFoundError('missing'));

    await callRoute(AI_INDEX_SPEND_PATH, { params: { aiIndexId: 'missing' } });

    expect(response.notFound).toHaveBeenCalled();
  });

  it('maps an unexpected failure to 500', async () => {
    spendService.getAiIndexSpend.mockRejectedValue(new Error('boom'));

    await callRoute(AI_INDEX_SPEND_PATH, { params: { aiIndexId: 'tickets' } });

    expect(response.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
  });
});
