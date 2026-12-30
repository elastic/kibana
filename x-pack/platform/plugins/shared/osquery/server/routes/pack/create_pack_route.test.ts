/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, httpServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { RequestHandler } from '@kbn/core/server';
import type { SharedIntegrationWarning } from '../../../common/api/packs/shared_integration_warning';
import { API_VERSIONS } from '../../../common/constants';
import type { OsqueryAppContext } from '../../lib/osquery_app_context_services';
import { createPackRoute } from './create_pack_route';
import { createPackResponseSchema } from './response_schemas';
import { createPackRequestBodySchema } from '../../../common/api/packs/create_pack_route';
import { createInternalSavedObjectsClientForSpaceId } from '../../utils/get_internal_saved_object_client';
import { getUserInfo } from '../../lib/get_user_info';

jest.mock('../../utils/get_internal_saved_object_client', () => ({
  createInternalSavedObjectsClientForSpaceId: jest.fn(),
}));

jest.mock('../../lib/get_user_info', () => ({
  getUserInfo: jest.fn(),
}));

const fetchAllItemsFromListMock = (listMock: jest.Mock) =>
  jest.fn().mockImplementation(async () => {
    const { items = [] } = await listMock();

    return (async function* () {
      yield items;
    })();
  });

const buildMockContext = () => ({
  core: Promise.resolve({
    elasticsearch: {
      client: {
        asCurrentUser: {},
      },
    },
    savedObjects: {
      client: {},
    },
  }),
});

const osqueryPackagePolicy = (overrides: Record<string, unknown>) => ({
  id: 'package-policy-placeholder',
  policy_ids: [] as string[],
  package: { name: 'osquery_manager', version: '1.0.0' },
  inputs: [
    {
      type: 'osquery',
      streams: [],
      config: { osquery: { value: { packs: {} } } },
    },
  ],
  ...overrides,
});

describe('createPackRoute', () => {
  let routeHandler: RequestHandler;
  let mockOsqueryContext: OsqueryAppContext;

  const createMockRouter = () => {
    const httpService = httpServiceMock.createSetupContract();

    return httpService.createRouter();
  };

  const setupRoute = ({
    agentPolicies,
    packagePolicies,
    packagePolicyUpdate,
  }: {
    agentPolicies: Array<{ id: string; name: string }>;
    packagePolicies: Array<Record<string, unknown>>;
    packagePolicyUpdate: jest.Mock;
  }) => {
    const mockClient = {
      find: jest.fn().mockResolvedValue({ saved_objects: [] }),
      create: jest.fn().mockImplementation((_type, attributes, options) =>
        Promise.resolve({
          id: 'pack-id',
          attributes,
          references: options?.references ?? [],
        })
      ),
    };

    (createInternalSavedObjectsClientForSpaceId as jest.Mock).mockResolvedValue(mockClient);
    (getUserInfo as jest.Mock).mockResolvedValue({ username: 'tester', profile_uid: 'uid-1' });

    const packagePolicyList = jest.fn().mockResolvedValue({ items: packagePolicies });

    const mockRouter = createMockRouter();
    mockOsqueryContext = {
      logFactory: { get: jest.fn().mockReturnValue(loggingSystemMock.createLogger()) },
      security: {},
      getStartServices: jest.fn().mockResolvedValue([{}, { security: {} }, {}]),
      experimentalFeatures: { rruleScheduling: true },
      service: {
        getActiveSpace: jest.fn().mockResolvedValue({ id: 'default' }),
        getAgentPolicyService: jest.fn().mockReturnValue({
          getByIds: jest.fn().mockResolvedValue(agentPolicies),
        }),
        getPackagePolicyService: jest.fn().mockReturnValue({
          list: packagePolicyList,
          fetchAllItems: fetchAllItemsFromListMock(packagePolicyList),
          update: packagePolicyUpdate,
        }),
      },
    } as unknown as OsqueryAppContext;

    createPackRoute(mockRouter, mockOsqueryContext);
    const route = mockRouter.versioned.getRoute('post', '/api/osquery/packs');
    const routeVersion = route.versions[API_VERSIONS.public.v1];
    if (!routeVersion) {
      throw new Error(`Handler for version [${API_VERSIONS.public.v1}] not found!`);
    }

    routeHandler = routeVersion.handler;

    return { mockClient };
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('shared integration warnings', () => {
    const runWarningCase = async (policyIds: string[], enabled = true, global = false) => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      const packagePolicies = [
        {
          id: 'shared',
          name: 'Shared integration',
          policy_ids: ['A', 'B', 'C'],
          package: { name: 'osquery_manager', version: '1.0.0' },
          inputs: [{ type: 'osquery', streams: [], config: { osquery: { value: { packs: {} } } } }],
        },
        {
          id: 'dedicated',
          name: 'Dedicated integration',
          policy_ids: ['D'],
          package: { name: 'osquery_manager', version: '1.0.0' },
          inputs: [{ type: 'osquery', streams: [], config: { osquery: { value: { packs: {} } } } }],
        },
      ];
      const { mockClient } = setupRoute({
        agentPolicies: policyIds.map((id) => ({ id, name: id })),
        packagePolicies,
        packagePolicyUpdate,
      });
      const request = httpServerMock.createKibanaRequest({
        params: { id: 'pack-id' },
        body: {
          name: 'my-pack',
          queries: {},
          enabled,
          policy_ids: policyIds,
          shards: global ? { '*': 100 } : {},
        },
      });
      const response = httpServerMock.createResponseFactory();
      await routeHandler(buildMockContext() as Parameters<RequestHandler>[0], request, response);
      expect(response.ok).toHaveBeenCalledTimes(1);
      const responseBody = response.ok.mock.calls[0][0]?.body as {
        data: { policy_ids?: string[] };
        warnings?: SharedIntegrationWarning[];
      };
      expect(() => createPackResponseSchema.validate(responseBody)).not.toThrow();
      const references = mockClient.create.mock.calls[0][2].references as Array<{ id: string }>;
      expect(references.map(({ id }) => id)).toEqual(global ? ['A', 'B', 'C', 'D'] : policyIds);

      return { responseBody, writes: packagePolicyUpdate.mock.calls.map((call) => call[3]) };
    };

    it('warns for a partial selection without expanding persisted policy_ids or Fleet delivery', async () => {
      const partial = await runWarningCase(['A']);
      expect(partial.responseBody.data.policy_ids).toEqual(['A']);
      expect(partial.responseBody.warnings).toEqual([
        {
          code: 'shared_integration_overdelivery',
          package_policy_id: 'shared',
          package_policy_name: 'Shared integration',
          additional_policy_ids: ['B', 'C'],
        },
      ]);
      const full = await runWarningCase(['A', 'B', 'C']);
      expect(full.responseBody).not.toHaveProperty('warnings');
      expect(partial.writes).toHaveLength(1);
      expect(partial.writes).toEqual(full.writes);
    });

    it('omits warnings for an unshared integration', async () => {
      expect((await runWarningCase(['D'])).responseBody).not.toHaveProperty('warnings');
    });

    it('omits warnings for a global pack', async () => {
      expect((await runWarningCase([], true, true)).responseBody).not.toHaveProperty('warnings');
    });

    it('omits warnings for a disabled pack', async () => {
      expect((await runWarningCase(['A'], false)).responseBody).not.toHaveProperty('warnings');
    });
  });

  describe('zero-policy auto-deactivation', () => {
    const runCreate = async (
      body: Record<string, unknown>,
      { withIntegrations = true }: { withIntegrations?: boolean } = {}
    ) => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      const { mockClient } = setupRoute({
        agentPolicies: withIntegrations ? [{ id: 'policy-1', name: 'policy-1' }] : [],
        packagePolicies: withIntegrations
          ? [osqueryPackagePolicy({ id: 'package-policy-1', policy_ids: ['policy-1'] })]
          : [],
        packagePolicyUpdate,
      });
      const request = httpServerMock.createKibanaRequest({
        body: { name: 'my-pack', queries: {}, ...body },
      });
      const response = httpServerMock.createResponseFactory();
      await routeHandler(buildMockContext() as Parameters<RequestHandler>[0], request, response);

      expect(response.ok).toHaveBeenCalledTimes(1);
      const responseBody = response.ok.mock.calls[0][0]?.body as { data: { enabled?: boolean } };
      const storedAttributes = mockClient.create.mock.calls[0][1] as { enabled?: boolean };

      return { responseBody, storedAttributes, packagePolicyUpdate };
    };

    it('stores an enabled pack with no policies as disabled', async () => {
      const { responseBody, storedAttributes, packagePolicyUpdate } = await runCreate({
        enabled: true,
        policy_ids: [],
        shards: {},
      });

      expect(storedAttributes.enabled).toBe(false);
      expect(responseBody.data.enabled).toBe(false);
      expect(packagePolicyUpdate).not.toHaveBeenCalled();
    });

    it('stores an enabled pack with policy_ids omitted as disabled', async () => {
      const { responseBody, storedAttributes, packagePolicyUpdate } = await runCreate({
        enabled: true,
      });

      expect(storedAttributes.enabled).toBe(false);
      expect(responseBody.data.enabled).toBe(false);
      expect(packagePolicyUpdate).not.toHaveBeenCalled();
    });

    it('keeps an enabled pack enabled when it has at least one policy', async () => {
      const { responseBody, storedAttributes, packagePolicyUpdate } = await runCreate({
        enabled: true,
        policy_ids: ['policy-1'],
        shards: {},
      });

      expect(storedAttributes.enabled).toBe(true);
      expect(responseBody.data.enabled).toBe(true);
      expect(packagePolicyUpdate).toHaveBeenCalledTimes(1);
    });

    it('keeps an enabled global pack enabled when it targets policies only through a `*` shard', async () => {
      const { responseBody, storedAttributes, packagePolicyUpdate } = await runCreate({
        enabled: true,
        policy_ids: [],
        shards: { '*': 100 },
      });

      expect(storedAttributes.enabled).toBe(true);
      expect(responseBody.data.enabled).toBe(true);
      expect(packagePolicyUpdate).toHaveBeenCalledTimes(1);
    });

    it('keeps an enabled global pack enabled when no Osquery integrations exist yet', async () => {
      const { responseBody, storedAttributes, packagePolicyUpdate } = await runCreate(
        { enabled: true, policy_ids: [], shards: { '*': 100 } },
        { withIntegrations: false }
      );

      expect(storedAttributes.enabled).toBe(true);
      expect(responseBody.data.enabled).toBe(true);
      expect(packagePolicyUpdate).not.toHaveBeenCalled();
    });
  });

  describe('Fleet package-policy write dedup', () => {
    it('a package policy shared by two agent policies is written exactly once', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      setupRoute({
        agentPolicies: [
          { id: 'agent-policy-a', name: 'agent-policy-a' },
          { id: 'agent-policy-b', name: 'agent-policy-b' },
        ],
        packagePolicies: [
          osqueryPackagePolicy({
            id: 'shared-package-policy',
            // Both agent policies resolve to this one Fleet package policy.
            policy_ids: ['agent-policy-a', 'agent-policy-b'],
          }),
        ],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: true,
          policy_ids: ['agent-policy-a', 'agent-policy-b'],
          queries: { q1: { query: 'SELECT 1', interval: 60 } },
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.badRequest).not.toHaveBeenCalled();
      expect(mockResponse.ok).toHaveBeenCalled();
      // The duplicate-schedule bug: without dedup, this would be called twice
      // (once per agent policy) against the SAME package-policy id.
      expect(packagePolicyUpdate).toHaveBeenCalledTimes(1);

      const [, , packagePolicyId, updatedPackagePolicy] = packagePolicyUpdate.mock.calls[0];
      expect(packagePolicyId).toBe('shared-package-policy');

      const writtenPacks = updatedPackagePolicy.inputs[0].config.osquery.value.packs;
      // The pack block appears exactly once (a single key), not duplicated.
      expect(Object.keys(writtenPacks)).toHaveLength(1);
      expect(writtenPacks).toHaveProperty('default--my-pack');
    });

    it('two agent policies resolving to distinct package policies each get updated once', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      setupRoute({
        agentPolicies: [
          { id: 'agent-policy-a', name: 'agent-policy-a' },
          { id: 'agent-policy-b', name: 'agent-policy-b' },
        ],
        packagePolicies: [
          osqueryPackagePolicy({ id: 'package-policy-a', policy_ids: ['agent-policy-a'] }),
          osqueryPackagePolicy({ id: 'package-policy-b', policy_ids: ['agent-policy-b'] }),
        ],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: true,
          policy_ids: ['agent-policy-a', 'agent-policy-b'],
          queries: { q1: { query: 'SELECT 1', interval: 60 } },
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.badRequest).not.toHaveBeenCalled();
      expect(packagePolicyUpdate).toHaveBeenCalledTimes(2);
      const updatedPolicyIds = packagePolicyUpdate.mock.calls.map((call) => call[2]);
      expect(updatedPolicyIds.sort()).toEqual(['package-policy-a', 'package-policy-b']);
    });

    it('1:1 agent-policy-to-package-policy targeting writes the same config as a single agent policy', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      setupRoute({
        agentPolicies: [{ id: 'agent-policy-a', name: 'agent-policy-a' }],
        packagePolicies: [
          osqueryPackagePolicy({ id: 'package-policy-a', policy_ids: ['agent-policy-a'] }),
        ],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: true,
          policy_ids: ['agent-policy-a'],
          shards: { 'agent-policy-a': 50 },
          queries: { q1: { query: 'SELECT 1', interval: 60 } },
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.badRequest).not.toHaveBeenCalled();
      expect(packagePolicyUpdate).toHaveBeenCalledTimes(1);
      const updatedPackagePolicy = packagePolicyUpdate.mock.calls[0][3];
      const writtenPack =
        updatedPackagePolicy.inputs[0].config.osquery.value.packs['default--my-pack'];
      // Parity with the pre-dedup behaviour for the 1:1 case: the single agent
      // policy's own shard is used unchanged and the surrounding pack block
      // (id/name/queries) is written intact — not just the shard.
      expect(writtenPack.shard).toBe(50);
      expect(writtenPack.pack_id).toBe('pack-id');
      expect(writtenPack.pack_name).toBe('my-pack');
      expect(Object.keys(writtenPack.queries)).toEqual(['q1']);
      expect(writtenPack.queries.q1).toEqual(
        expect.objectContaining({ query: 'SELECT 1', interval: 60 })
      );
    });

    it('shared package policy with differing shards resolves deterministically (max rule)', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      setupRoute({
        agentPolicies: [
          { id: 'agent-policy-a', name: 'agent-policy-a' },
          { id: 'agent-policy-b', name: 'agent-policy-b' },
        ],
        packagePolicies: [
          osqueryPackagePolicy({
            id: 'shared-package-policy',
            policy_ids: ['agent-policy-a', 'agent-policy-b'],
          }),
        ],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: true,
          policy_ids: ['agent-policy-a', 'agent-policy-b'],
          shards: { 'agent-policy-a': 25, 'agent-policy-b': 75 },
          queries: { q1: { query: 'SELECT 1', interval: 60 } },
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.badRequest).not.toHaveBeenCalled();
      expect(packagePolicyUpdate).toHaveBeenCalledTimes(1);
      const updatedPackagePolicy = packagePolicyUpdate.mock.calls[0][3];
      const writtenPack =
        updatedPackagePolicy.inputs[0].config.osquery.value.packs['default--my-pack'];
      // Deterministic rule: the maximum of the two differing shards.
      expect(writtenPack.shard).toBe(75);
    });
  });

  describe('per-query interval convergence on create', () => {
    it('marker-less bare per-query interval is dropped when pack uses interval mode', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      const { mockClient } = setupRoute({
        agentPolicies: [],
        packagePolicies: [],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: false,
          policy_ids: [],
          schedule_type: 'interval',
          interval: 60,
          queries: {
            q1: { query: 'SELECT 1', interval: 300 }, // marker-less — should be converged away
          },
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.badRequest).not.toHaveBeenCalled();
      expect(mockResponse.ok).toHaveBeenCalled();

      const createCall = mockClient.create.mock.calls[0];
      const createdAttributes = createCall[1];
      // Queries are stored as an object keyed by id, not an array.
      const writtenQuery = createdAttributes.queries.q1;
      // Marker-less bare interval must not reach the SO.
      expect(writtenQuery).not.toHaveProperty('interval');
      expect(writtenQuery).not.toHaveProperty('schedule_type');
    });

    it('explicit schedule_type: interval override is preserved on create', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      const { mockClient } = setupRoute({
        agentPolicies: [],
        packagePolicies: [],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: false,
          policy_ids: [],
          schedule_type: 'interval',
          interval: 60,
          queries: {
            q1: { query: 'SELECT 1', interval: 300, schedule_type: 'interval' }, // explicit — must be preserved
          },
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.badRequest).not.toHaveBeenCalled();

      const createCall = mockClient.create.mock.calls[0];
      const createdAttributes = createCall[1];
      // Queries are stored as an object keyed by id, not an array.
      const writtenQuery = createdAttributes.queries.q1;
      // Explicit override must survive convergence.
      expect(writtenQuery.interval).toBe(300);
      expect(writtenQuery.schedule_type).toBe('interval');
    });
  });

  describe('V5: pack-level execution defaults on create', () => {
    it('stores min_osquery_version and result_type on the SO when provided', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      const { mockClient } = setupRoute({
        agentPolicies: [],
        packagePolicies: [],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: false,
          policy_ids: [],
          queries: { q1: { query: 'SELECT 1', interval: 60 } },
          min_osquery_version: '5.10.0',
          result_type: 'differential',
          platform: 'linux,darwin',
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.badRequest).not.toHaveBeenCalled();
      expect(mockResponse.ok).toHaveBeenCalled();

      const createdAttributes = mockClient.create.mock.calls[0][1];
      expect(createdAttributes.min_osquery_version).toBe('5.10.0');
      expect(createdAttributes.result_type).toBe('differential');
      expect(createdAttributes.platform).toBe('linux,darwin');
    });

    it('omits min_osquery_version and result_type from SO when not provided (legacy shape)', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      const { mockClient } = setupRoute({
        agentPolicies: [],
        packagePolicies: [],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: false,
          policy_ids: [],
          queries: { q1: { query: 'SELECT 1', interval: 60 } },
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.ok).toHaveBeenCalled();

      const createdAttributes = mockClient.create.mock.calls[0][1];
      expect(createdAttributes).not.toHaveProperty('min_osquery_version');
      expect(createdAttributes).not.toHaveProperty('result_type');
      expect(createdAttributes).not.toHaveProperty('platform');
    });

    it('surfaces min_osquery_version and result_type in response data', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      setupRoute({ agentPolicies: [], packagePolicies: [], packagePolicyUpdate });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: false,
          policy_ids: [],
          queries: { q1: { query: 'SELECT 1', interval: 60 } },
          min_osquery_version: '5.11.0',
          result_type: 'differential_added_only',
          platform: 'linux',
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.ok).toHaveBeenCalled();
      const responseBody = mockResponse.ok.mock.calls[0][0]?.body as {
        data: Record<string, unknown>;
      };
      expect(responseBody.data.min_osquery_version).toBe('5.11.0');
      expect(responseBody.data.result_type).toBe('differential_added_only');
      expect(responseBody.data.platform).toBe('linux');
    });

    it('per-query enabled: false is persisted to the SO', async () => {
      const packagePolicyUpdate = jest.fn().mockResolvedValue({});
      const { mockClient } = setupRoute({
        agentPolicies: [],
        packagePolicies: [],
        packagePolicyUpdate,
      });

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          name: 'my-pack',
          enabled: false,
          policy_ids: [],
          queries: {
            q1: { query: 'SELECT 1', interval: 60, enabled: false },
            q2: { query: 'SELECT 2', interval: 60, enabled: true },
          },
        },
      });
      const mockResponse = httpServerMock.createResponseFactory();

      await routeHandler(buildMockContext() as any, mockRequest, mockResponse);

      expect(mockResponse.ok).toHaveBeenCalled();

      const createdAttributes = mockClient.create.mock.calls[0][1];
      expect(createdAttributes.queries.q1.enabled).toBe(false);
      expect(createdAttributes.queries.q2.enabled).toBe(true);
    });

    it('io-ts schema rejects an invalid result_type value', () => {
      // Validate directly against the io-ts schema — route handler tests bypass the
      // framework validation middleware, so schema validation is tested at the codec level.
      const isRight = (v: unknown) => (v as any)._tag === 'Right';
      const decode = (body: unknown) => createPackRequestBodySchema.decode(body);

      expect(isRight(decode({ name: 'p', queries: {}, result_type: 'invalid-value' }))).toBe(false);

      expect(isRight(decode({ name: 'p', queries: {}, result_type: 'differential' }))).toBe(true);

      expect(isRight(decode({ name: 'p', queries: {}, result_type: 'snapshot' }))).toBe(true);

      expect(
        isRight(decode({ name: 'p', queries: {}, result_type: 'differential_added_only' }))
      ).toBe(true);

      expect(isRight(decode({ name: 'p', queries: {}, platform: '' }))).toBe(false);
      expect(isRight(decode({ name: 'p', queries: {}, platform: '   ' }))).toBe(false);
      expect(isRight(decode({ name: 'p', queries: {}, min_osquery_version: '' }))).toBe(false);
      expect(isRight(decode({ name: 'p', queries: {}, min_osquery_version: '   ' }))).toBe(false);
      expect(isRight(decode({ name: 'p', queries: {}, platform: 'x'.repeat(257) }))).toBe(false);
      expect(isRight(decode({ name: 'p', queries: {}, platform: 'x'.repeat(256) }))).toBe(true);
      expect(isRight(decode({ name: 'p', queries: {}, min_osquery_version: 'x'.repeat(65) }))).toBe(
        false
      );
      // Format validation: non-numeric strings are rejected
      expect(isRight(decode({ name: 'p', queries: {}, min_osquery_version: 'latest' }))).toBe(
        false
      );
      expect(isRight(decode({ name: 'p', queries: {}, min_osquery_version: '5.x' }))).toBe(false);
      // Valid numeric versions are accepted
      expect(isRight(decode({ name: 'p', queries: {}, min_osquery_version: '5.19.0' }))).toBe(true);
      expect(isRight(decode({ name: 'p', queries: {}, min_osquery_version: '5.12' }))).toBe(true);
      // Per-query version: empty string is valid (no constraint), valid numeric passes
      expect(
        isRight(decode({ name: 'p', queries: { q1: { query: 'SELECT 1', version: '' } } }))
      ).toBe(true);
      expect(
        isRight(decode({ name: 'p', queries: { q1: { query: 'SELECT 1', version: '5.19.0' } } }))
      ).toBe(true);
      // Per-query version: non-numeric strings are rejected
      expect(
        isRight(decode({ name: 'p', queries: { q1: { query: 'SELECT 1', version: 'latest' } } }))
      ).toBe(false);
      expect(
        isRight(decode({ name: 'p', queries: { q1: { query: 'SELECT 1', version: '5.x' } } }))
      ).toBe(false);
      expect(
        isRight(
          decode({
            name: 'p',
            queries: { q1: { query: 'SELECT 1', enabled: null } },
          })
        )
      ).toBe(false);
      expect(
        isRight(
          decode({
            name: 'p',
            queries: { q1: { query: 'SELECT 1', result_type: null } },
          })
        )
      ).toBe(false);
    });
  });
});
