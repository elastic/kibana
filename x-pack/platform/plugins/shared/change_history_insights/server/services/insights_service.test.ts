/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { ChangeHistoryDocument, IChangeHistoryClient } from '@kbn/change-history';
import type { CoreStart } from '@kbn/core/server';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { VersionWindow } from '../../common';
import { MS_PER_DAY } from '../../common';
import { ProviderRegistry } from '../registry/provider_registry';
import type { InsightsProvider, ProviderRequestContext } from '../types';
import { ChangeHistoryClientPool } from './change_history_pool';
import { InsightsService } from './insights_service';

const NOW = '2026-01-10T00:00:00.000Z';
const RULE_SCOPE = { module: 'alerting', dataset: 'rules', objectType: 'rule' };

const createDocument = (
  id: string,
  timestamp: string,
  overrides: Partial<ChangeHistoryDocument['event']> = {}
): ChangeHistoryDocument => ({
  '@timestamp': timestamp,
  ecs: { version: '9.3.0' },
  user: { name: 'jdoe', full_name: 'Jane Doe' },
  event: {
    id,
    module: 'alerting',
    dataset: 'rules',
    action: 'rule_update',
    type: 'change',
    ...overrides,
  },
  object: {
    id: 'rule-1',
    type: 'rule',
    hash: 'h',
    fields: { hashed: [], redacted: [] },
    snapshot: {},
  },
  service: { type: 'kibana', version: '9.4.0' },
});

const createProvider = (overrides: Partial<InsightsProvider> = {}): InsightsProvider =>
  ({
    id: 'rules',
    label: 'Rules',
    metrics: [{ id: 'executions', label: 'Executions', computePerDayRate: true }],
    requiredPrivileges: ['rules_read'],
    changeHistoryScope: RULE_SCOPE,
    authorize: jest.fn().mockResolvedValue({ title: 'My rule' }),
    getMetrics: jest.fn().mockResolvedValue({}),
    ...overrides,
  }) as InsightsProvider;

const createSecurity = ({ granted = [], rbac = true }: { granted?: string[]; rbac?: boolean }) => {
  const atSpace = jest.fn(async (_spaceId: string, { kibana }: { kibana: string[] }) => ({
    hasAllRequested: kibana.every((action) => granted.includes(action.replace('api:', ''))),
  }));
  const security = {
    authz: {
      mode: { useRbacForRequest: () => rbac },
      actions: { api: { actionFromRouteTag: (tag: string) => `api:${tag}` } },
      checkPrivilegesWithRequest: () => ({ atSpace }),
    },
  } as unknown as SecurityPluginStart;
  return { security, atSpace };
};

const setup = ({
  providers = [createProvider()],
  documents = [] as ChangeHistoryDocument[],
  security = createSecurity({ granted: ['rules_read'] }).security as
    | SecurityPluginStart
    | undefined,
}: {
  providers?: InsightsProvider[];
  documents?: ChangeHistoryDocument[];
  security?: SecurityPluginStart;
} = {}) => {
  const registry = new ProviderRegistry();
  providers.forEach((provider) => registry.register(provider));
  const getHistory = jest.fn().mockResolvedValue({ total: documents.length, items: documents });
  const createClient = jest.fn(
    () =>
      ({
        initialize: jest.fn().mockResolvedValue(undefined),
        getHistory,
      }) as unknown as IChangeHistoryClient
  );
  const pool = new ChangeHistoryClientPool({
    logger: loggerMock.create(),
    kibanaVersion: '9.4.0',
    internalEsClient: elasticsearchServiceMock.createElasticsearchClient(),
    userProfileService: {} as CoreStart['userProfile'],
    createClient,
  });
  const service = new InsightsService({ registry, pool, security, now: () => Date.parse(NOW) });
  const ctx: ProviderRequestContext = {
    request: httpServerMock.createKibanaRequest(),
    spaceId: 'team-a',
    esClient: { asCurrentUser: elasticsearchServiceMock.createElasticsearchClient() },
    savedObjectsClient: savedObjectsClientMock.create(),
  };
  return { service, ctx, getHistory, createClient };
};

const statusOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return Boom.isBoom(error) ? error.output.statusCode : error;
  }
  throw new Error('Expected the promise to reject');
};

describe('InsightsService', () => {
  describe('listProviders', () => {
    it('lists only providers whose privileges the caller holds in the request space', async () => {
      const { security, atSpace } = createSecurity({ granted: ['rules_read'] });
      const { service, ctx } = setup({
        security,
        providers: [
          createProvider({ searchObjects: jest.fn() }),
          createProvider({ id: 'monitors', requiredPrivileges: ['monitors_read'] }),
          createProvider({ id: 'public', requiredPrivileges: undefined }),
        ],
      });

      const { providers } = await service.listProviders(ctx);

      expect(providers).toEqual([
        {
          id: 'rules',
          label: 'Rules',
          metrics: [{ id: 'executions', label: 'Executions', computePerDayRate: true }],
          supportsSearch: true,
        },
        expect.objectContaining({ id: 'public', supportsSearch: false }),
      ]);
      expect(atSpace).toHaveBeenCalledWith('team-a', expect.anything());
    });

    it.each([
      ['RBAC does not apply to the request', createSecurity({ rbac: false }).security],
      ['security is disabled', undefined],
    ])('lists every provider when %s', async (_name, security) => {
      const { service, ctx } = setup({
        security,
        providers: [createProvider(), createProvider({ id: 'monitors' })],
      });

      const { providers } = await service.listProviders(ctx);

      expect(providers.map(({ id }) => id)).toEqual(['rules', 'monitors']);
    });
  });

  describe('searchProviderObjects', () => {
    it('passes the search to the provider', async () => {
      const searchObjects = jest.fn().mockResolvedValue([{ id: 'rule-1', title: 'My rule' }]);
      const { service, ctx } = setup({ providers: [createProvider({ searchObjects })] });

      const result = await service.searchProviderObjects(ctx, {
        providerId: 'rules',
        search: 'my',
        size: 5,
      });

      expect(result).toEqual({ objects: [{ id: 'rule-1', title: 'My rule' }] });
      expect(searchObjects).toHaveBeenCalledWith(ctx, { search: 'my', size: 5 });
    });

    it('returns no objects for a provider that does not support search', async () => {
      const { service, ctx } = setup();

      await expect(service.searchProviderObjects(ctx, { providerId: 'rules' })).resolves.toEqual({
        objects: [],
      });
    });

    it('rejects unknown providers and providers the caller cannot use', async () => {
      const searchObjects = jest.fn();
      const { service, ctx } = setup({
        providers: [createProvider({ searchObjects, requiredPrivileges: ['rules_write'] })],
      });

      expect(await statusOf(service.searchProviderObjects(ctx, { providerId: 'nope' }))).toBe(404);
      expect(await statusOf(service.searchProviderObjects(ctx, { providerId: 'rules' }))).toBe(403);
      expect(searchObjects).not.toHaveBeenCalled();
    });
  });

  describe('getObjectInsights', () => {
    it('joins version windows with metrics, actors, and summaries', async () => {
      const getMetrics = jest
        .fn()
        .mockResolvedValue({ v2: { executions: 20 }, v1: { executions: 0 } });
      const summarizeChange = jest.fn((current: ChangeHistoryDocument) =>
        current.event.id === 'v2' ? 'Raised threshold' : undefined
      );
      const documents = [
        createDocument('v2', '2026-01-08T00:00:00.000Z'),
        createDocument('v1', '2026-01-04T00:00:00.000Z', {
          action: 'rule_create',
          type: 'creation',
        }),
      ];
      const { service, ctx } = setup({
        documents,
        providers: [createProvider({ getMetrics, summarizeChange })],
      });

      const result = await service.getObjectInsights(ctx, {
        providerId: 'rules',
        objectId: 'rule-1',
      });

      const v2Window = {
        versionId: 'v2',
        from: '2026-01-08T00:00:00.000Z',
        to: NOW,
        durationMs: 2 * MS_PER_DAY,
        isCurrent: true,
        state: 'active',
      };
      const v1Window = {
        versionId: 'v1',
        from: '2026-01-04T00:00:00.000Z',
        to: '2026-01-08T00:00:00.000Z',
        durationMs: 4 * MS_PER_DAY,
        isCurrent: false,
        state: 'active',
      };
      expect(result).toEqual({
        providerId: 'rules',
        objectId: 'rule-1',
        objectTitle: 'My rule',
        metricDefinitions: [{ id: 'executions', label: 'Executions', computePerDayRate: true }],
        versions: [
          {
            window: v2Window,
            action: 'rule_update',
            actor: { username: 'jdoe', fullName: 'Jane Doe' },
            changeSummary: 'Raised threshold',
            metrics: { executions: { value: 20, perDay: 10 } },
          },
          {
            window: v1Window,
            action: 'rule_create',
            actor: { username: 'jdoe', fullName: 'Jane Doe' },
            changeSummary: 'Rule create',
            metrics: { executions: { value: 0, perDay: 0 } },
          },
        ],
        hasMore: false,
      });
      expect(getMetrics).toHaveBeenCalledTimes(1);
      expect(getMetrics).toHaveBeenCalledWith(ctx, {
        objectId: 'rule-1',
        windows: [expect.objectContaining(v2Window), expect.objectContaining(v1Window)],
      });
      expect(summarizeChange).toHaveBeenCalledWith(documents[0], documents[1]);
    });

    it('queries inactive versions for raw counts but reports no daily rate for them', async () => {
      const getMetrics = jest.fn().mockResolvedValue({
        v3: { executions: 10 },
        v2: { executions: 0 },
        v1: { executions: 40 },
      });
      const { service, ctx } = setup({
        documents: [
          createDocument('v3', '2026-01-09T00:00:00.000Z'),
          createDocument('v2', '2026-01-08T22:00:00.000Z', { action: 'rule_disable' }),
          createDocument('v1', '2026-01-04T22:00:00.000Z', { type: 'creation' }),
        ],
        providers: [
          createProvider({
            getMetrics,
            isInactiveVersion: ({ event }) => event.action === 'rule_disable',
          }),
        ],
      });

      const { versions } = await service.getObjectInsights(ctx, {
        providerId: 'rules',
        objectId: 'rule-1',
      });

      expect(
        versions.map(({ window: { versionId, state, isCurrent, durationMs }, metrics }) => ({
          versionId,
          state,
          isCurrent,
          durationMs,
          metrics,
        }))
      ).toEqual([
        {
          versionId: 'v3',
          state: 'active',
          isCurrent: true,
          durationMs: MS_PER_DAY,
          metrics: { executions: { value: 10, perDay: 10 } },
        },
        {
          versionId: 'v2',
          state: 'inactive',
          isCurrent: false,
          durationMs: 2 * 60 * 60 * 1000,
          metrics: { executions: { value: 0, perDay: null } },
        },
        {
          versionId: 'v1',
          state: 'active',
          isCurrent: false,
          durationMs: 4 * MS_PER_DAY,
          metrics: { executions: { value: 40, perDay: 10 } },
        },
      ]);
      expect(getMetrics).toHaveBeenCalledTimes(1);
      expect(
        getMetrics.mock.calls[0][1].windows.map(({ versionId }: VersionWindow) => versionId)
      ).toEqual(['v3', 'v2', 'v1']);
    });

    it('reads history in the request space and over-fetches one document', async () => {
      const documents = ['v3', 'v2', 'v1'].map((id, index) =>
        createDocument(id, `2026-01-0${5 - index}T00:00:00.000Z`)
      );
      const { service, ctx, getHistory, createClient } = setup({ documents });

      const result = await service.getObjectInsights(ctx, {
        providerId: 'rules',
        objectId: 'rule-1',
        limit: 2,
      });

      expect(createClient).toHaveBeenCalledWith({ module: 'alerting', dataset: 'rules' });
      expect(getHistory).toHaveBeenCalledWith('team-a', 'rule', 'rule-1', { size: 3 });
      expect(result.versions.map(({ window }) => window.versionId)).toEqual(['v3', 'v2']);
      expect(result.hasMore).toBe(true);
    });

    it('reads history from the scope a dynamic provider resolves for the object', async () => {
      const scope = { module: 'security', dataset: 'detection-rules', objectType: 'siem-rule' };
      const authorize = jest.fn().mockResolvedValue({ changeHistoryScope: scope });
      const { service, ctx, getHistory, createClient } = setup({
        providers: [createProvider({ changeHistoryScope: undefined, authorize })],
      });

      await service.getObjectInsights(ctx, { providerId: 'rules', objectId: 'rule-1' });

      expect(authorize).toHaveBeenCalledWith(ctx, 'rule-1');
      expect(createClient).toHaveBeenCalledWith({ module: 'security', dataset: 'detection-rules' });
      expect(getHistory).toHaveBeenCalledWith('team-a', 'siem-rule', 'rule-1', { size: 11 });
    });

    it('does not read history when the caller lacks the provider privileges', async () => {
      const authorize = jest.fn();
      const { service, ctx, getHistory } = setup({
        security: createSecurity({ granted: [] }).security,
        providers: [createProvider({ authorize })],
      });

      expect(
        await statusOf(service.getObjectInsights(ctx, { providerId: 'rules', objectId: 'rule-1' }))
      ).toBe(403);
      expect(authorize).not.toHaveBeenCalled();
      expect(getHistory).not.toHaveBeenCalled();
    });

    it('does not read history when the provider rejects the object', async () => {
      const authorize = jest.fn().mockRejectedValue(Boom.notFound());
      const { service, ctx, getHistory } = setup({ providers: [createProvider({ authorize })] });

      expect(
        await statusOf(service.getObjectInsights(ctx, { providerId: 'rules', objectId: 'secret' }))
      ).toBe(404);
      expect(getHistory).not.toHaveBeenCalled();
    });

    it('rejects unknown providers', async () => {
      const { service, ctx, getHistory } = setup();

      expect(
        await statusOf(service.getObjectInsights(ctx, { providerId: 'nope', objectId: 'rule-1' }))
      ).toBe(404);
      expect(getHistory).not.toHaveBeenCalled();
    });

    it('skips the metrics query when no version was live', async () => {
      const getMetrics = jest.fn();
      const { service, ctx } = setup({
        documents: [createDocument('v1', '2026-01-08T00:00:00.000Z', { type: 'deletion' })],
        providers: [createProvider({ getMetrics })],
      });

      const { versions } = await service.getObjectInsights(ctx, {
        providerId: 'rules',
        objectId: 'rule-1',
      });

      expect(getMetrics).not.toHaveBeenCalled();
      expect(versions[0].metrics).toEqual({ executions: { value: null, perDay: null } });
      expect(versions[0].window.state).toBe('deleted');
    });

    it('reports the change history as unavailable when it cannot be initialized', async () => {
      const { service, ctx, createClient } = setup();
      createClient.mockReturnValueOnce({
        initialize: jest.fn().mockRejectedValue(new Error('disabled')),
      } as unknown as IChangeHistoryClient);

      expect(
        await statusOf(service.getObjectInsights(ctx, { providerId: 'rules', objectId: 'rule-1' }))
      ).toBe(503);
    });
  });
});
