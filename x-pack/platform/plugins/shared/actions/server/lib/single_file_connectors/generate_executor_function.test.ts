/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { generateExecutorFunction } from './generate_executor_function';
import { AllowlistDeniedError } from './connector_network_errors';
import { RelayRequestError } from '../relay/relay_error';
import { setConnectorActionErrorMeta, TEST_CONNECTOR_SUB_ACTION } from '@kbn/connector-specs';
import type {
  ActionContext,
  BuildContext,
  ConnectorNetworkSettings,
  ConnectorSpec,
  PlatformServices,
} from '@kbn/connector-specs';
import type { GetAxiosInstanceWithAuthFn, GetCredentialFn } from '../get_axios_instance';
import { clearDiscoveryCache } from './discovery_cache';
import { LeasePool } from '../lease_pool';
import { createConnectorNetworkSettings } from './create_connector_network_settings';
import type { ActionsConfigurationUtilities } from '../../actions_config';
import { createTaskRunError, TaskErrorSource } from '@kbn/task-manager-plugin/server';
import { getErrorSource } from '@kbn/task-manager-plugin/server/task_running';
import {
  asAgentBuilderExecutionSource,
  asNotificationExecutionSource,
} from '../action_execution_source';
import type { ActionExecutionSource } from '../action_execution_source';
import type { RelayClientContract } from '../relay';

describe('generateExecutorFunction', () => {
  const connectorId = 'test-connector-id';
  const runContext = { conversationId: 'conv-1', executionId: 'exec-1' };

  let logger: MockedLogger;
  let mockGetAxiosInstanceWithAuth: jest.MockedFunction<GetAxiosInstanceWithAuthFn>;
  let mockGetCredential: jest.MockedFunction<GetCredentialFn>;
  let mockCredential: { getAuthHeaders: jest.Mock };
  let mockAxiosInstance: object;
  let mockHandler: jest.Mock;
  let fakeLeasePool: LeasePool<unknown>;
  let mockNetwork: ConnectorNetworkSettings;
  let mockPlatform: PlatformServices;

  const makeExecOptions = (params: Record<string, unknown>) =>
    ({
      actionId: connectorId,
      config: { url: 'https://example.com' },
      secrets: { token: 'secret' },
      params,
      logger,
      connectorTokenClient: undefined,
      globalAuthHeaders: undefined,
      signal: undefined,
      authMode: undefined,
      profileUid: undefined,
      connectorVersion: 'WzEsMV0=',
      // satisfies the type but unused by the function under test
      services: {} as never,
      configurationUtilities: {} as never,
      connectorUsageCollector: {} as never,
    }) as Parameters<ReturnType<typeof generateExecutorFunction>>[0];

  beforeEach(() => {
    jest.resetAllMocks();
    logger = loggingSystemMock.createLogger();
    mockAxiosInstance = { get: jest.fn() };
    mockGetAxiosInstanceWithAuth = jest.fn().mockResolvedValue(mockAxiosInstance);
    mockCredential = {
      getAuthHeaders: jest.fn().mockResolvedValue({ Authorization: 'Bearer secret' }),
    };
    mockGetCredential = jest.fn().mockReturnValue(mockCredential);
    mockHandler = jest.fn().mockResolvedValue({ result: 'ok' });
    fakeLeasePool = new LeasePool<unknown>();
    mockNetwork = {
      ensureUriAllowed: jest.fn(),
      ensureHostnameAllowed: jest.fn(),
      getSslSettings: jest.fn(),
      getProxySettings: jest.fn(),
      getCustomHostSettings: jest.fn(),
      getResponseSettings: jest.fn(),
    };
    mockPlatform = {
      resolveSrvHosts: jest.fn(),
      buildTlsOptions: jest.fn(),
    };
  });

  const makeActions = (handler: jest.Mock = mockHandler): ConnectorSpec['actions'] => ({
    testAction: {
      isTool: true,
      scope: 'read',
      input: {} as never,
      handler,
    },
  });

  const makeExecutor = (handler: jest.Mock = mockHandler) =>
    generateExecutorFunction({
      actions: makeActions(handler),
      getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
      getCredential: mockGetCredential,
      getClientLeasePool: () => fakeLeasePool,
      networkSettings: mockNetwork,
      platform: mockPlatform,
    });

  describe('successful execution', () => {
    it('returns status ok with handler result as data', async () => {
      const executor = makeExecutor();

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: { foo: 'bar' } })
      );

      expect(result).toEqual({ status: 'ok', data: { result: 'ok' }, actionId: connectorId });
    });

    it('passes the connector type to the axios instance factory for auth metrics', async () => {
      const executor = generateExecutorFunction({
        connectorTypeId: '.test_connector',
        actions: makeActions(mockHandler),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(mockGetAxiosInstanceWithAuth).toHaveBeenCalledWith(
        expect.objectContaining({ connectorTypeId: '.test_connector' })
      );
    });

    it('passes subActionParams to the handler', async () => {
      const executor = makeExecutor();

      const subActionParams = { message: 'hello', count: 3 };
      await executor(makeExecOptions({ subAction: 'testAction', subActionParams }));

      expect(mockHandler).toHaveBeenCalledWith(expect.anything(), subActionParams);
    });

    it('passes config, secrets, axios instance, and getClient in the handler context', async () => {
      const config = { url: 'https://example.com' };
      const secrets = { token: 'secret' };

      const executor = makeExecutor();

      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });
      await executor({ ...opts, config, secrets });

      expect(mockHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          log: logger,
          client: mockAxiosInstance,
          config,
          secrets,
          getClient: expect.any(Function),
        }),
        {}
      );
    });

    const makeRelay = () =>
      ({
        trigger: jest.fn(),
        listBindings: jest.fn(),
        readMessages: jest.fn(),
        readThread: jest.fn(),
        withRunContext: jest.fn(),
      }) as unknown as jest.Mocked<RelayClientContract>;

    it('passes the Relay client in the handler context for relay-authenticated executions', async () => {
      const relay = makeRelay();
      const executor = generateExecutorFunction({
        actions: makeActions(),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        getRelayClient: () => relay,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });
      await executor({ ...opts, secrets: { authType: 'relay', tenantKey: 'tenant-A' } });

      expect(mockHandler).toHaveBeenCalledWith(expect.objectContaining({ relay }), {});
    });

    const executeWithRelay = async (
      relay: RelayClientContract,
      source: ActionExecutionSource<unknown>
    ) => {
      const executor = generateExecutorFunction({
        actions: makeActions(),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        getRelayClient: () => relay,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });
      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });
      await executor({ ...opts, source, secrets: { authType: 'relay', tenantKey: 'tenant-A' } });
    };

    it('scopes the Relay client to the run for an Agent Builder source with a run context', async () => {
      const relay = makeRelay();
      const scopedRelay = makeRelay();
      relay.withRunContext.mockReturnValue(scopedRelay);

      await executeWithRelay(
        relay,
        asAgentBuilderExecutionSource({ toolId: 'tool-1', runContext })
      );

      expect(relay.withRunContext).toHaveBeenCalledWith(runContext);
      expect(mockHandler.mock.calls[0][0].relay).toBe(scopedRelay);
    });

    it.each([
      [
        'an Agent Builder source without a run context',
        asAgentBuilderExecutionSource({ toolId: 'tool-1' }),
      ],
      [
        'another source type',
        asNotificationExecutionSource({ requesterId: 'workflows', connectorId }),
      ],
    ])('keeps the shared Relay client for %s', async (_label, source) => {
      const relay = makeRelay();

      await executeWithRelay(relay, source);

      expect(mockHandler.mock.calls[0][0].relay).toBe(relay);
      expect(relay.withRunContext).not.toHaveBeenCalled();
    });

    it('leaves the Relay client undefined for non-relay auth types even when one is configured', async () => {
      const relay = makeRelay();
      const executor = generateExecutorFunction({
        actions: makeActions(),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        getRelayClient: () => relay,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });
      await executor({ ...opts, secrets: { authType: 'bearer', token: 'secret' } });

      expect(mockHandler.mock.calls[0][0]).toHaveProperty('relay', undefined);
    });

    it('passes the connector JWT signer, and returns a signer failure as an action error', async () => {
      const signJwt = jest.fn().mockRejectedValue(new Error('This connector has no signing key.'));
      const getJwtSigner = jest.fn().mockReturnValue(signJwt);
      const handler = jest.fn(async (ctx) => ctx.signJwt({ aud: 'receiver' }));
      const executor = generateExecutorFunction({
        actions: makeActions(handler),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        getJwtSigner,
      });

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(getJwtSigner).toHaveBeenCalledWith(connectorId);
      expect(signJwt).toHaveBeenCalledWith({ aud: 'receiver' });
      expect(result).toMatchObject({
        status: 'error',
        message: 'This connector has no signing key.',
        actionId: connectorId,
      });
    });

    it('leaves the JWT signer undefined when the spec does not publish keys', async () => {
      const executor = makeExecutor();

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(mockHandler.mock.calls[0][0]).toHaveProperty('signJwt', undefined);
    });

    it('leaves the Relay client undefined when no Relay is configured', async () => {
      const executor = makeExecutor();

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(mockHandler.mock.calls[0][0]).toHaveProperty('relay', undefined);
    });

    it('returns empty object as data when handler returns null', async () => {
      mockHandler.mockResolvedValue(null);

      const executor = makeExecutor();

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({ status: 'ok', data: {}, actionId: connectorId });
    });

    it('returns empty object as data when handler returns undefined', async () => {
      mockHandler.mockResolvedValue(undefined);

      const executor = makeExecutor();

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({ status: 'ok', data: {}, actionId: connectorId });
    });

    it('calls getAxiosInstanceWithAuth with the correct options', async () => {
      const connectorTokenClient = {} as never;
      const globalAuthHeaders = { 'X-Custom': 'value' };
      const signal = new AbortController().signal;
      const authMode = 'basic' as never;
      const profileUid = 'profile-123';

      const executor = makeExecutor();

      await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        connectorTokenClient,
        globalAuthHeaders,
        signal,
        authMode,
        profileUid,
      });

      expect(mockGetAxiosInstanceWithAuth).toHaveBeenCalledWith({
        connectorId,
        connectorTokenClient,
        additionalHeaders: globalAuthHeaders,
        secrets: { token: 'secret' },
        signal,
        authMode,
        profileUid,
      });
    });

    it("passes the token URLs declared for the connector's auth type", async () => {
      const executor = generateExecutorFunction({
        actions: makeActions(mockHandler),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        declaredTokenUrls: {
          gcp_service_account: ['https://oauth2.googleapis.com/token'],
          kubernetes_aks: ['https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token'],
        },
      });

      await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        secrets: { authType: 'gcp_service_account', serviceAccountJson: '{}' },
      });
      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(mockGetAxiosInstanceWithAuth).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ declaredTokenUrls: ['https://oauth2.googleapis.com/token'] })
      );
      expect(mockGetAxiosInstanceWithAuth.mock.calls[1][0]).not.toHaveProperty('declaredTokenUrls');
    });

    it('passes fetchOptions max_content_length to getAxiosInstanceWithAuth', async () => {
      const executor = makeExecutor();

      await executor(
        makeExecOptions({
          subAction: 'testAction',
          subActionParams: {},
          fetchOptions: { max_content_length: 20 * 1024 * 1024 },
        })
      );

      expect(mockGetAxiosInstanceWithAuth).toHaveBeenCalledWith(
        expect.objectContaining({
          maxContentLength: 20 * 1024 * 1024,
        })
      );
    });
  });

  describe('ctx.getClient - build receives networkSettings and platform from generateExecutorFunction', () => {
    it('passes networkSettings and platform to clientType.build', async () => {
      const fakeClient = { id: 'x' };
      const buildSpy = jest.fn().mockResolvedValue(fakeClient);
      const fakeClientType = {
        id: 'typed',
        build: buildSpy,
        terminate: jest.fn(),
      };

      const executor = generateExecutorFunction({
        actions: {
          testAction: {
            isTool: true,
            scope: 'read',
            input: {} as never,
            handler: jest.fn(async (ctx: ActionContext) => {
              await (ctx.getClient as unknown as (id: string) => Promise<unknown>)('typed');
              return {};
            }),
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { typed: fakeClientType },
      });

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(buildSpy).toHaveBeenCalledWith(
        expect.objectContaining({ networkSettings: mockNetwork, platform: mockPlatform })
      );
      expect(buildSpy.mock.calls[0][0]).not.toHaveProperty('axiosInstance');
    });

    it('passes credential to clientType.build from getCredential', async () => {
      const fakeClient = { id: 'x' };
      const buildSpy = jest.fn().mockResolvedValue(fakeClient);
      const fakeClientType = {
        id: 'typed',
        build: buildSpy,
        terminate: jest.fn(),
      };

      const executor = generateExecutorFunction({
        actions: {
          testAction: {
            isTool: true,
            scope: 'read',
            input: {} as never,
            handler: jest.fn(async (ctx: ActionContext) => {
              await (ctx.getClient as unknown as (id: string) => Promise<unknown>)('typed');
              return {};
            }),
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { typed: fakeClientType },
      });

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(mockGetCredential).toHaveBeenCalledWith({
        connectorId,
        secrets: { token: 'secret' },
        connectorTokenClient: undefined,
        authMode: undefined,
        profileUid: undefined,
      });
      expect(buildSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          credential: mockCredential,
        })
      );

      const buildContext = buildSpy.mock.calls[0][0] as { credential: typeof mockCredential };
      await buildContext.credential.getAuthHeaders();
      expect(mockCredential.getAuthHeaders).toHaveBeenCalled();
    });
  });

  describe('ctx.getClient — lease receives clientType.terminate as 3rd arg', () => {
    it('passes a clientType termination callback to pool.lease', async () => {
      const terminateSpy = jest.fn().mockResolvedValue(undefined);
      const fakeClient = { id: 'x' };
      const fakeClientType = {
        id: 'typed',
        build: jest.fn().mockResolvedValue(fakeClient),
        terminate: terminateSpy,
      };

      const leaseSpy = jest.spyOn(fakeLeasePool, 'lease');

      const executor = generateExecutorFunction({
        actions: {
          testAction: {
            isTool: true,
            scope: 'read',
            input: {} as never,
            handler: jest.fn(async (ctx: ActionContext) => {
              await (ctx.getClient as unknown as (id: string) => Promise<unknown>)('typed');
              return {};
            }),
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { typed: fakeClientType },
      });

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(leaseSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Function),
        expect.any(Function)
      );
    });

    it('calls terminate with the client type instance as its receiver', async () => {
      const fakeClient = { id: 'x' };
      class StatefulClientType {
        public readonly id = 'mcp';
        public readonly terminated: unknown[] = [];

        public async build(): Promise<unknown> {
          return fakeClient;
        }

        public async terminate(client: unknown): Promise<void> {
          this.terminated.push(client);
        }
      }
      const fakeClientType = new StatefulClientType();

      const executor = generateExecutorFunction({
        actions: {
          testAction: {
            isTool: true,
            scope: 'read',
            input: {} as never,
            handler: jest.fn(async (ctx: ActionContext) => {
              await (ctx.getClient as unknown as (id: string) => Promise<unknown>)('mcp');
              return {};
            }),
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { mcp: fakeClientType },
      });

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));
      await fakeLeasePool.evict(connectorId);

      expect(fakeClientType.terminated).toEqual([fakeClient]);
    });
  });

  describe('ctx.getClient (pooled client access)', () => {
    type GetClient = (id: string) => Promise<unknown>;

    it('builds client once for N sequential requests (reuse)', async () => {
      let buildCount = 0;
      const fakeClient = { id: 'fake-client' };
      const fakeClientType = {
        id: 'fake',
        build: jest.fn(async () => {
          buildCount++;
          return fakeClient;
        }),
        terminate: jest.fn(),
      };

      const capturedGetClients: GetClient[] = [];
      const handler = jest.fn(async (ctx: ActionContext) => {
        capturedGetClients.push(ctx.getClient as unknown as GetClient);
        return {};
      });

      const pool = new LeasePool<unknown>();
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { fake: fakeClientType },
      });

      // 3 sequential calls with same connectorId
      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));
      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));
      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      // Request the client through each captured getClient
      await Promise.all(capturedGetClients.map((getClient) => getClient('fake')));

      expect(buildCount).toBe(1);
      expect(mockGetCredential).toHaveBeenCalledTimes(1);
    });

    it('does not build when no client is requested (untouched → no build)', async () => {
      let buildCount = 0;
      const fakeClientType = {
        id: 'unused',
        build: jest.fn(async () => {
          buildCount++;
          return {};
        }),
        terminate: jest.fn(),
      };

      const pool = new LeasePool<unknown>();
      const executor = generateExecutorFunction({
        actions: makeActions(),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { unused: fakeClientType },
      });

      // Call executor but handler never calls ctx.getClient
      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(buildCount).toBe(0);
      expect(mockGetCredential).not.toHaveBeenCalled();
    });

    it('surfaces a build rejection from getClient as a thrown FRAMEWORK-tagged error', async () => {
      const fakeClientType = {
        id: 'failing',
        build: jest.fn(async () => {
          throw new Error('build exploded');
        }),
        terminate: jest.fn(),
      };

      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('failing'); // triggers build
        return {};
      });

      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { failing: fakeClientType },
      });

      const thrown = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      ).catch((e) => e);

      expect(thrown).toBeInstanceOf(Error);
      expect(getErrorSource(thrown)).toBe(TaskErrorSource.FRAMEWORK);
    });

    it('returns a non-retryable USER error when clientType.isUserError returns true', async () => {
      const buildError = new Error('config.serverUrl is required');
      const fakeClientType = {
        id: 'typed',
        build: jest.fn().mockRejectedValue(buildError),
        terminate: jest.fn().mockResolvedValue(undefined),
        isUserError: jest.fn().mockReturnValue(true),
      };

      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('typed');
        return {};
      });

      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { typed: fakeClientType },
      });

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toMatchObject({
        status: 'error',
        message: 'config.serverUrl is required',
        retry: false,
        errorSource: TaskErrorSource.USER,
      });
    });

    it('returns an MCP 401 connect failure as a non-retryable USER error', async () => {
      const mcpError = Object.assign(
        new Error('Unauthorized error: Error POSTing to endpoint: Unauthorized'),
        { httpStatus: 401 }
      );
      const fakeClientType = {
        id: 'mcp',
        build: jest.fn().mockRejectedValue(mcpError),
        terminate: jest.fn().mockResolvedValue(undefined),
        isUserError: (err: unknown) => {
          const e = err as { httpStatus?: number };
          return (
            typeof e?.httpStatus === 'number' && (e.httpStatus === 401 || e.httpStatus === 403)
          );
        },
      };

      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('mcp');
        return {};
      });

      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { mcp: fakeClientType },
      });

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toMatchObject({
        status: 'error',
        message: 'Unauthorized error: Error POSTing to endpoint: Unauthorized',
        retry: false,
        errorSource: TaskErrorSource.USER,
      });
    });

    it('MCP 500 connect failure surfaces with FRAMEWORK tag', async () => {
      const mcpError = Object.assign(new Error('Streamable HTTP error: Internal Server Error'), {
        httpStatus: 500,
      });
      const fakeClientType = {
        id: 'mcp',
        build: jest.fn().mockRejectedValue(mcpError),
        terminate: jest.fn().mockResolvedValue(undefined),
        isUserError: (err: unknown) => {
          const e = err as { httpStatus?: number };
          return (
            typeof e?.httpStatus === 'number' && (e.httpStatus === 401 || e.httpStatus === 403)
          );
        },
      };

      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('mcp');
        return {};
      });

      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { mcp: fakeClientType },
      });

      const thrown = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      ).catch((e) => e);

      expect(thrown).toBeInstanceOf(Error);
      expect(getErrorSource(thrown)).toBe(TaskErrorSource.FRAMEWORK);
    });

    it('returns an allowlist (SSRF) denial as a non-retryable USER error', async () => {
      // Real network seam over a config that denies every host, i.e. the connector's
      // serverUrl is no longer on xpack.actions.allowedHosts (tightened after save).
      const denyingConfigUtils = {
        ensureUriAllowed: (uri: string) => {
          throw new Error(
            `target url "${uri}" is not added to the Kibana config xpack.actions.allowedHosts`
          );
        },
        ensureHostnameAllowed: (host: string) => {
          throw new Error(
            `target hostname "${host}" is not added to the Kibana config xpack.actions.allowedHosts`
          );
        },
      } as unknown as ActionsConfigurationUtilities;
      const network = createConnectorNetworkSettings(denyingConfigUtils);

      const fakeClientType = {
        id: 'mcp',
        // build runs the allowlist check at connect time, like mcpClientType does.
        build: jest.fn(async (ctx: BuildContext) => {
          ctx.networkSettings.ensureUriAllowed('http://denied.example');
          return {};
        }),
        terminate: jest.fn().mockResolvedValue(undefined),
        // No client-level isUserError on purpose: an allowlist denial must be
        // classified by the framework seam, not by each client string-matching a message.
      };

      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('mcp');
        return {};
      });

      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: network,
        platform: mockPlatform,
        clientTypes: { mcp: fakeClientType },
      });

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toMatchObject({
        status: 'error',
        retry: false,
        errorSource: TaskErrorSource.USER,
      });
    });

    it('classifies an unwrapped client connection error as a framework error', async () => {
      const connectionError = new Error('client connection failed');
      const fakeClientType = {
        id: 'wrapped',
        build: jest.fn().mockRejectedValue(connectionError),
        terminate: jest.fn().mockResolvedValue(undefined),
      };
      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('wrapped');
        return {};
      });
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { wrapped: fakeClientType },
      });

      const thrown = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      ).catch((error) => error);

      expect(thrown).toMatchObject({ message: 'client connection failed' });
      expect(getErrorSource(thrown)).toBe(TaskErrorSource.FRAMEWORK);
    });

    it('returns {status:error} for an untagged handler error — no getClient involved (regression)', async () => {
      mockHandler.mockRejectedValue(new Error('direct handler failure'));

      const result = await makeExecutor()(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'error',
        message: 'direct handler failure',
        actionId: connectorId,
        failure: { class: 'handler', errorName: 'Error' },
      });
    });

    it('invalidates the exact pooled client once for a terminal operation error and does not retry', async () => {
      const staleClient = { id: 'stale' };
      const freshClient = { id: 'fresh' };
      let buildCount = 0;
      const terminate = jest.fn().mockResolvedValue(undefined);
      const callTool = jest
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('session gone'), { code: 'UND_ERR_CLOSED' })
        );
      const fakeClientType = {
        id: 'mcp',
        build: jest.fn(async () => {
          buildCount++;
          return buildCount === 1 ? staleClient : freshClient;
        }),
        terminate,
        shouldInvalidateOnError: jest.fn((err: unknown) => {
          return (
            typeof err === 'object' &&
            err !== null &&
            'code' in err &&
            (err as { code?: string }).code === 'UND_ERR_CLOSED'
          );
        }),
      };
      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        const client = (await (ctx.getClient as unknown as GetClient)('mcp')) as { id: string };
        await callTool(client);
        return {};
      });
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { mcp: fakeClientType },
      });

      const first = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );
      expect(first).toMatchObject({
        status: 'error',
        message: 'session gone',
      });
      expect(callTool).toHaveBeenCalledTimes(1);
      expect(terminate).toHaveBeenCalledTimes(1);
      expect(terminate).toHaveBeenCalledWith(staleClient);

      const second = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );
      expect(second).toEqual({ status: 'ok', data: {}, actionId: connectorId });
      expect(buildCount).toBe(2);
      expect(callTool).toHaveBeenCalledTimes(2);
      expect(callTool).toHaveBeenLastCalledWith(freshClient);
    });

    it('defers termination of an invalidated client until a concurrent execution finishes', async () => {
      const sharedClient = { id: 'shared' };
      let signalTerminated!: () => void;
      const terminated = new Promise<void>((resolve) => {
        signalTerminated = resolve;
      });
      const terminate = jest.fn(async () => signalTerminated());
      let finishSlow!: () => void;
      const slowCall = new Promise<void>((resolve) => {
        finishSlow = resolve;
      });
      const fakeClientType = {
        id: 'mcp',
        build: jest.fn().mockResolvedValue(sharedClient),
        terminate,
        shouldInvalidateOnError: jest.fn(() => true),
      };
      const pool = new LeasePool<unknown>();
      const executor = generateExecutorFunction({
        actions: {
          slowAction: {
            isTool: true,
            scope: 'read',
            input: {} as never,
            handler: jest.fn(async (ctx: ActionContext) => {
              await (ctx.getClient as unknown as GetClient)('mcp');
              await slowCall;
              return {};
            }),
          },
          failingAction: {
            isTool: true,
            scope: 'read',
            input: {} as never,
            handler: jest.fn(async (ctx: ActionContext) => {
              await (ctx.getClient as unknown as GetClient)('mcp');
              throw new Error('session gone');
            }),
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { mcp: fakeClientType },
      });

      const slow = executor(makeExecOptions({ subAction: 'slowAction', subActionParams: {} }));
      await Promise.resolve();
      const failed = await executor(
        makeExecOptions({ subAction: 'failingAction', subActionParams: {} })
      );

      expect(failed).toMatchObject({ status: 'error', message: 'session gone' });
      expect(terminate).not.toHaveBeenCalled();

      finishSlow();
      await slow;
      await terminated;

      expect(terminate).toHaveBeenCalledTimes(1);
      expect(terminate).toHaveBeenCalledWith(sharedClient);
    });

    it('surfaces a request for an unknown client type id as an error result', async () => {
      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('nope');
        return {};
      });

      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: {},
      });

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toMatchObject({
        status: 'error',
        message: '[Action][ExternalService] Unknown client type nope.',
      });
    });

    it('distinct connectorIds → distinct pool entries (isolation)', async () => {
      let buildCount = 0;
      const fakeClientType = {
        id: 'fake',
        build: jest.fn(async () => {
          buildCount++;
          return { buildNumber: buildCount };
        }),
        terminate: jest.fn(),
      };

      const pool = new LeasePool<unknown>();
      const capturedGetClients: GetClient[] = [];
      const handler = jest.fn(async (ctx: ActionContext) => {
        capturedGetClients.push(ctx.getClient as unknown as GetClient);
        return {};
      });

      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { fake: fakeClientType },
      });

      const makeOptsFor = (id: string) =>
        ({
          ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
          actionId: id,
        }) as Parameters<typeof executor>[0];

      await executor(makeOptsFor('connector-1'));
      await executor(makeOptsFor('connector-2'));

      const [c1, c2] = await Promise.all(capturedGetClients.map((getClient) => getClient('fake')));

      expect(buildCount).toBe(2);
      expect(c1).not.toBe(c2);
    });

    it.each([
      ['connector revisions', { connectorVersion: 'version-a' }, { connectorVersion: 'version-b' }],
      [
        'auth profiles',
        {
          secrets: { authType: 'oauth_authorization_code' },
          authMode: 'per-user' as const,
          profileUid: 'user-a',
        },
        {
          secrets: { authType: 'oauth_authorization_code' },
          authMode: 'per-user' as const,
          profileUid: 'user-b',
        },
      ],
    ])('does not reuse clients across different %s', async (_identityPart, first, second) => {
      const fakeClientType = {
        id: 'fake',
        build: jest.fn().mockResolvedValue({}),
        terminate: jest.fn(),
      };
      const capturedGetClients: GetClient[] = [];
      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        capturedGetClients.push(ctx.getClient as unknown as GetClient);
        return {};
      });
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { fake: fakeClientType },
      });

      await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        ...first,
      });
      await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        ...second,
      });
      await Promise.all(capturedGetClients.map((getClient) => getClient('fake')));

      expect(fakeClientType.build).toHaveBeenCalledTimes(2);
    });

    it('reuses clients for the same connector identity accessed from different spaces', async () => {
      const fakeClientType = {
        id: 'fake',
        build: jest.fn().mockResolvedValue({}),
        terminate: jest.fn(),
      };
      const capturedGetClients: GetClient[] = [];
      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        capturedGetClients.push(ctx.getClient as unknown as GetClient);
        return {};
      });
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { fake: fakeClientType },
      });

      // Execute the same connector from two different spaces — no spaceId in identity so the
      // pool entry should be reused.
      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));
      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));
      await Promise.all(capturedGetClients.map((getClient) => getClient('fake')));

      expect(fakeClientType.build).toHaveBeenCalledTimes(1);
    });

    it('does not build a per-user client without a profile UID', async () => {
      const fakeClientType = {
        id: 'fake',
        build: jest.fn().mockResolvedValue({}),
        terminate: jest.fn(),
      };
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('fake');
        return {};
      });
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { fake: fakeClientType },
      });

      const result = await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        secrets: { authType: 'oauth_authorization_code' },
        authMode: 'per-user',
      });

      expect(result).toMatchObject({
        status: 'error',
        retry: false,
        errorSource: TaskErrorSource.USER,
      });
      expect(fakeClientType.build).not.toHaveBeenCalled();
    });

    it('refuses to lease when a per-user auth type resolves to a shared identity', async () => {
      const fakeClientType = {
        id: 'fake',
        build: jest.fn().mockResolvedValue({}),
        terminate: jest.fn(),
      };
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('fake');
        return {};
      });
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { fake: fakeClientType },
      });

      // `authMode` is inferred once at connector-creation time, so it can be stale or absent while
      // the auth type in `secrets` is per-user. Leasing under a shared identity would serve one
      // user's warm client, and its captured credential accessor, to every other user.
      await expect(
        executor({
          ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
          secrets: { authType: 'oauth_authorization_code' },
          authMode: undefined,
          profileUid: 'user-a',
        })
      ).rejects.toThrow(/is per-user but connector "test-connector-id" resolved to "shared"/);
      expect(fakeClientType.build).not.toHaveBeenCalled();
    });

    it('shares one client when a shared auth type carries a stray per-user authMode', async () => {
      const fakeClientType = {
        id: 'fake',
        build: jest.fn().mockResolvedValue({}),
        terminate: jest.fn(),
      };
      const capturedGetClients: GetClient[] = [];
      const pool = new LeasePool<unknown>();
      const handler = jest.fn(async (ctx: ActionContext) => {
        capturedGetClients.push(ctx.getClient as unknown as GetClient);
        return {};
      });
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => pool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { fake: fakeClientType },
      });

      // The auth type is shared, so one credential serves every user and reuse is correct even
      // though the executions carry different profile UIDs.
      await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        secrets: { authType: 'bearer' },
        authMode: 'per-user',
        profileUid: 'user-a',
      });
      await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        secrets: { authType: 'bearer' },
        authMode: 'per-user',
        profileUid: 'user-b',
      });
      await Promise.all(capturedGetClients.map((getClient) => getClient('fake')));

      expect(fakeClientType.build).toHaveBeenCalledTimes(1);
    });

    it('throws a framework error when connectorVersion is missing', async () => {
      const fakeClientType = {
        id: 'fake',
        build: jest.fn().mockResolvedValue({}),
        terminate: jest.fn(),
      };
      const handler = jest.fn(async (ctx: ActionContext) => {
        await (ctx.getClient as unknown as GetClient)('fake');
        return {};
      });
      const executor = generateExecutorFunction({
        actions: { testAction: { isTool: true, scope: 'read', input: {} as never, handler } },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
        clientTypes: { fake: fakeClientType },
      });

      await expect(
        executor({
          ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
          connectorVersion: undefined,
        })
      ).rejects.toThrow('Missing saved-object version');
      expect(fakeClientType.build).not.toHaveBeenCalled();
    });
  });

  describe('unrecognized subAction', () => {
    it('throws and logs an error for an unknown subAction', async () => {
      const executor = makeExecutor();

      await expect(
        executor(makeExecOptions({ subAction: 'unknownAction', subActionParams: {} }))
      ).rejects.toThrow('[Action][ExternalService] Unsupported subAction type unknownAction.');

      expect(logger.error).toHaveBeenCalledWith(
        '[Action][ExternalService] Unsupported subAction type unknownAction.'
      );
    });

    it('does not call the handler when subAction is not registered', async () => {
      const executor = makeExecutor();

      await expect(
        executor(makeExecOptions({ subAction: 'notRegistered', subActionParams: {} }))
      ).rejects.toThrow();

      expect(mockHandler).not.toHaveBeenCalled();
    });
  });

  describe('handler error handling', () => {
    it('returns status error with the error message when handler throws an Error', async () => {
      mockHandler.mockRejectedValue(new Error('handler failed'));

      const executor = makeExecutor();

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'error',
        message: 'handler failed',
        actionId: connectorId,
        failure: { class: 'handler', errorName: 'Error' },
      });
    });

    it('includes content-length from Axios error response headers', async () => {
      const error = new Error('maxContentLength size of 1048576 exceeded') as Error & {
        response?: { headers?: Record<string, string> };
      };
      error.response = { headers: { 'content-length': '10485760' } };
      mockHandler.mockRejectedValue(error);

      const executor = makeExecutor();

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'error',
        message: 'maxContentLength size of 1048576 exceeded',
        actionId: connectorId,
        failure: { class: 'handler', errorName: 'Error' },
        errorMeta: { contentLengthBytes: 10 * 1024 * 1024 },
      });
    });

    it('uses action responseSizeHeader when extracting Axios error response size', async () => {
      const error = new Error('maxContentLength size of 1048576 exceeded') as Error & {
        request?: { res?: { headers?: Record<string, string> } };
      };
      error.request = { res: { headers: { 'x-resource-size': '2048' } } };
      mockHandler.mockRejectedValue(error);

      const executor = generateExecutorFunction({
        actions: {
          testAction: {
            isTool: true,
            scope: 'read' as const,
            input: {} as never,
            responseSizeHeader: 'x-resource-size',
            handler: mockHandler,
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'error',
        message: 'maxContentLength size of 1048576 exceeded',
        actionId: connectorId,
        failure: { class: 'handler', errorName: 'Error' },
        errorMeta: { contentLengthBytes: 2048 },
      });
    });

    it('merges connector-provided error metadata with Axios header metadata', async () => {
      const error = new Error('maxContentLength size of 1048576 exceeded') as Error & {
        response?: { headers?: Record<string, string> };
      };
      error.response = { headers: { 'content-length': '10485760' } };
      setConnectorActionErrorMeta(error, {
        contentLengthBytes: 20 * 1024 * 1024,
        estimatedOutputBytes: 28 * 1024 * 1024,
      });
      mockHandler.mockRejectedValue(error);

      const executor = makeExecutor();

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'error',
        message: 'maxContentLength size of 1048576 exceeded',
        actionId: connectorId,
        failure: { class: 'handler', errorName: 'Error' },
        errorMeta: {
          contentLengthBytes: 20 * 1024 * 1024,
          estimatedOutputBytes: 28 * 1024 * 1024,
        },
      });
    });

    describe('HTTP status and retry date', () => {
      const now = Date.parse('2026-10-23T12:00:00Z');
      const inSeconds = (seconds: number) => new Date(now + seconds * 1000);

      const makeHttpError = (
        status: number,
        headers: Record<string, string> = {}
      ): Error & { response: { status: number; headers: Record<string, string> } } =>
        Object.assign(new Error(`Request failed with status code ${status}`), {
          response: { status, headers },
        });

      const executeWithError = async (error: unknown) => {
        mockHandler.mockRejectedValue(error);
        return makeExecutor()(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));
      };

      let dateNowSpy: jest.SpyInstance<number, []>;

      beforeEach(() => {
        dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(now);
      });

      afterEach(() => {
        dateNowSpy.mockRestore();
      });

      it('returns the status code and retries at Retry-After seconds for a 429', async () => {
        const result = await executeWithError(makeHttpError(429, { 'Retry-After': '30' }));

        expect(result).toEqual({
          status: 'error',
          message: 'Request failed with status code 429',
          actionId: connectorId,
          failure: { class: 'vendor_4xx', statusCode: 429, errorName: 'Error' },
          errorMeta: { statusCode: 429 },
          retry: inSeconds(30),
        });
      });

      it('retries at an HTTP-date Retry-After', async () => {
        const retryAt = new Date(now + 90_000).toUTCString();

        const result = await executeWithError(makeHttpError(503, { 'retry-after': retryAt }));

        expect(result.retry).toEqual(inSeconds(90));
      });

      it('retries now for an HTTP-date Retry-After in the past', async () => {
        const retryAt = new Date(now - 60_000).toUTCString();

        const result = await executeWithError(makeHttpError(429, { 'retry-after': retryAt }));

        expect(result.retry).toEqual(new Date(now));
      });

      it('falls back to a delta-seconds ratelimit-reset header', async () => {
        const result = await executeWithError(makeHttpError(429, { 'ratelimit-reset': '12' }));

        expect(result.retry).toEqual(inSeconds(12));
      });

      it('falls back to an epoch-seconds x-ratelimit-reset header', async () => {
        const resetAt = String(now / 1000 + 45);

        const result = await executeWithError(makeHttpError(403, { 'x-ratelimit-reset': resetAt }));

        expect(result).toMatchObject({ errorMeta: { statusCode: 403 }, retry: inSeconds(45) });
      });

      it('uses the reset header when the quota is exhausted', async () => {
        const result = await executeWithError(
          makeHttpError(403, {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(now / 1000 + 45),
          })
        );

        expect(result.retry).toEqual(inSeconds(45));
      });

      it('ignores the reset header on a 403 while quota remains', async () => {
        const result = await executeWithError(
          makeHttpError(403, {
            'x-ratelimit-remaining': '4999',
            'x-ratelimit-reset': String(now / 1000 + 45),
          })
        );

        expect(result).toMatchObject({ errorMeta: { statusCode: 403 } });
        expect(result).not.toHaveProperty('retry');
      });

      it('ignores a Retry-After too large to be a valid date', async () => {
        const result = await executeWithError(
          makeHttpError(429, { 'retry-after': '8640000000000' })
        );

        expect(result).toMatchObject({ errorMeta: { statusCode: 429 } });
        expect(result).not.toHaveProperty('retry');
      });

      it('ignores a reset header too large to be a valid date', async () => {
        const result = await executeWithError(
          makeHttpError(429, { 'x-ratelimit-reset': '9000000000000' })
        );

        expect(result).not.toHaveProperty('retry');
      });

      it('prefers Retry-After over rate-limit reset headers', async () => {
        const result = await executeWithError(
          makeHttpError(429, { 'retry-after': '5', 'x-ratelimit-reset': '60' })
        );

        expect(result.retry).toEqual(inSeconds(5));
      });

      it('returns only the status code when no retry header is present', async () => {
        const result = await executeWithError(makeHttpError(400));

        expect(result.errorMeta).toEqual({ statusCode: 400 });
        expect(result).not.toHaveProperty('retry');
      });

      it('ignores an unparseable Retry-After', async () => {
        const result = await executeWithError(makeHttpError(429, { 'retry-after': 'soon' }));

        expect(result.errorMeta).toEqual({ statusCode: 429 });
        expect(result).not.toHaveProperty('retry');
      });

      it('keeps retry false for errors classified as user errors', async () => {
        const error = createTaskRunError(
          makeHttpError(429, { 'retry-after': '30' }),
          TaskErrorSource.USER
        );

        const result = await executeWithError(error);

        expect(result).toMatchObject({ retry: false, errorSource: TaskErrorSource.USER });
      });

      it('keeps connector-provided metadata alongside the status code', async () => {
        const error = makeHttpError(413, { 'content-length': '2048' });
        setConnectorActionErrorMeta(error, { estimatedOutputBytes: 4096 });

        const result = await executeWithError(error);

        expect(result.errorMeta).toEqual({
          contentLengthBytes: 2048,
          estimatedOutputBytes: 4096,
          statusCode: 413,
        });
      });

      it('classifies a vendor 5xx so an outage is not read as a connector bug', async () => {
        const result = await executeWithError(makeHttpError(503));

        expect(result).toMatchObject({ status: 'error', failure: { class: 'vendor_5xx' } });
      });

      it('names a crash on the response, which is what a changed vendor looks like', async () => {
        let thrown: unknown;
        try {
          const response = { data: undefined } as { data?: { items: string[] } };
          // eslint-disable-next-line @typescript-eslint/no-unused-expressions
          response.data!.items.length;
        } catch (err) {
          thrown = err;
        }

        const result = await executeWithError(thrown);

        expect(result).toMatchObject({
          failure: { class: 'handler', errorName: 'TypeError' },
        });
      });

      it('names a failure the connector raised deliberately', async () => {
        const result = await executeWithError(new Error('no document id in the response'));

        expect(result).toMatchObject({ failure: { class: 'handler', errorName: 'Error' } });
      });

      it('carries the vendor status alongside the class', async () => {
        const result = await executeWithError(makeHttpError(429));

        expect(result).toMatchObject({ failure: { class: 'vendor_4xx', statusCode: 429 } });
      });

      it('carries the status for a transport that is not axios', async () => {
        const result = await executeWithError(
          new RelayRequestError('/chat.postMessage', 503, 'upstream unavailable')
        );

        expect(result).toMatchObject({ failure: { class: 'vendor_5xx', statusCode: 503 } });
      });

      it('leaves the status out when the vendor never answered', async () => {
        const result = await executeWithError(new Error('no document id in the response'));

        expect(result.failure).not.toHaveProperty('statusCode');
      });

      it('classifies a transport failure as network', async () => {
        const error = Object.assign(new Error('connect ECONNREFUSED'), {
          request: {},
          code: 'ECONNREFUSED',
        });

        const result = await executeWithError(error);

        expect(result).toMatchObject({ status: 'error', failure: { class: 'network' } });
      });

      it('classifies an allowlist denial as denied, since the call never left Kibana', async () => {
        const result = await executeWithError(new AllowlistDeniedError('target url is not added'));

        expect(result).toMatchObject({ status: 'error', failure: { class: 'denied' } });
      });

      it('adds neither to errors without a response status', async () => {
        const error = Object.assign(new Error('socket hang up'), {
          response: { headers: { 'retry-after': '30' } },
        });

        const result = await executeWithError(error);

        expect(result).toEqual({
          status: 'error',
          message: 'socket hang up',
          actionId: connectorId,
          failure: { class: 'handler', errorName: 'Error' },
        });
      });
    });

    it('logs the error message when the handler throws', async () => {
      mockHandler.mockRejectedValue(new Error('handler failed'));

      const executor = makeExecutor();

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));

      expect(logger.error).toHaveBeenCalledWith(`error on ${connectorId} event: handler failed`);
    });

    it('returns status error with stringified value when handler throws a non-Error', async () => {
      mockHandler.mockRejectedValue('string error');

      const executor = makeExecutor();

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'error',
        message: 'string error',
        actionId: connectorId,
        failure: { class: 'handler' },
      });
    });

    it('does not throw when handler fails — returns error result instead', async () => {
      mockHandler.mockRejectedValue(new Error('boom'));

      const executor = makeExecutor();

      await expect(
        executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }))
      ).resolves.toMatchObject({ status: 'error' });
    });

    it('returns status error with the allowedHosts message and no retry when ctx.client rejects with a policy error', async () => {
      const policyMessage =
        'target url "https://denied.example.com/api" is not added to the Kibana config xpack.actions.allowedHosts';
      // What the axios allowlist interceptor throws for a denied host.
      const policyError = new AllowlistDeniedError(policyMessage);

      const denyingClient = { get: jest.fn().mockRejectedValue(policyError) };
      mockGetAxiosInstanceWithAuth.mockResolvedValue(denyingClient as never);

      mockHandler.mockImplementation(async (ctx: { client: typeof denyingClient }) => {
        return ctx.client.get('https://denied.example.com/api');
      });

      const executor = makeExecutor();

      const result = await executor(
        makeExecOptions({ subAction: 'testAction', subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'error',
        message: policyMessage,
        actionId: connectorId,
        failure: { class: 'denied', errorName: 'AllowlistDeniedError' },
      });
      expect(result).not.toHaveProperty('retry');
    });
  });

  describe('_test subAction', () => {
    it('returns status ok when the test handler resolves', async () => {
      const testHandler = jest.fn().mockResolvedValue({ message: 'connected' });
      const actions: ConnectorSpec['actions'] = {
        [TEST_CONNECTOR_SUB_ACTION]: {
          isTool: false,
          scope: 'read',
          input: {} as never,
          handler: testHandler,
        },
      };

      const executor = generateExecutorFunction({
        actions,
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const result = await executor(
        makeExecOptions({ subAction: TEST_CONNECTOR_SUB_ACTION, subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'ok',
        data: { message: 'connected' },
        actionId: connectorId,
      });
    });

    it('returns status error when the test handler throws', async () => {
      const testHandler = jest.fn().mockRejectedValue(new Error('connection failed'));
      const actions: ConnectorSpec['actions'] = {
        [TEST_CONNECTOR_SUB_ACTION]: {
          isTool: false,
          scope: 'read',
          input: {} as never,
          handler: testHandler,
        },
      };

      const executor = generateExecutorFunction({
        actions,
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const result = await executor(
        makeExecOptions({ subAction: TEST_CONNECTOR_SUB_ACTION, subActionParams: {} })
      );

      expect(result).toEqual({
        status: 'error',
        message: 'connection failed',
        actionId: connectorId,
        failure: { class: 'handler', errorName: 'Error' },
      });
    });
  });

  describe('dynamicActions', () => {
    const mockDynamicHandler = jest.fn();

    const makeDynamicExecutor = () =>
      generateExecutorFunction({
        actions: makeActions(),
        dynamicActions: { handler: mockDynamicHandler },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

    beforeEach(() => {
      mockDynamicHandler.mockReset().mockResolvedValue({ dynamic: true });
    });

    it('runs a selected unknown action through the dynamic handler with its name', async () => {
      const opts = makeExecOptions({ subAction: 'remote_tool', subActionParams: { q: 'x' } });

      const result = await makeDynamicExecutor()({
        ...opts,
        config: { selectedActions: ['remote_tool'] },
      });

      expect(result).toEqual({ status: 'ok', data: { dynamic: true }, actionId: connectorId });
      expect(mockDynamicHandler).toHaveBeenCalledWith(expect.anything(), 'remote_tool', { q: 'x' });
    });

    it('rejects an unknown action that is not in selectedActions', async () => {
      const opts = makeExecutorOptionsForUnknown();

      await expect(
        makeDynamicExecutor()({ ...opts, config: { selectedActions: ['other_tool'] } })
      ).rejects.toThrow("Action 'remote_tool' is not enabled for this connector.");
      expect(mockDynamicHandler).not.toHaveBeenCalled();
    });

    it.each([undefined, null])(
      'rejects an unknown action when selectedActions is %s (no implicit "any name")',
      async (selectedActions) => {
        const opts = makeExecutorOptionsForUnknown();

        await expect(
          makeDynamicExecutor()({ ...opts, config: { selectedActions } })
        ).rejects.toThrow('Unsupported subAction type remote_tool');
        expect(mockDynamicHandler).not.toHaveBeenCalled();
      }
    );

    it('runs the discovery action even when selectedActions excludes it', async () => {
      const executor = generateExecutorFunction({
        actions: makeActions(),
        dynamicActions: { discoveryAction: 'testAction', handler: mockDynamicHandler },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });
      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });

      const result = await executor({ ...opts, config: { selectedActions: ['remote_tool'] } });

      expect(result.status).toBe('ok');
    });

    it('still blocks other actions outside selectedActions when a discovery action is set', async () => {
      const executor = generateExecutorFunction({
        actions: makeActions(),
        dynamicActions: { discoveryAction: 'someOtherAction', handler: mockDynamicHandler },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });
      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });

      await expect(
        executor({ ...opts, config: { selectedActions: ['remote_tool'] } })
      ).rejects.toThrow("Action 'testAction' is not enabled for this connector.");
    });

    const makeExecutorOptionsForUnknown = () =>
      makeExecOptions({ subAction: 'remote_tool', subActionParams: {} });
  });

  describe('discovery action cache', () => {
    const discoveryHandler = jest.fn();

    const makeDiscoveryExecutor = () =>
      generateExecutorFunction({
        actions: makeActions(discoveryHandler),
        dynamicActions: { discoveryAction: 'testAction', handler: jest.fn() },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

    const run = (
      overrides: { profileUid?: string; config?: Record<string, unknown>; refresh?: boolean } = {}
    ) => {
      const { profileUid, config, refresh } = overrides;
      return makeDiscoveryExecutor()({
        ...makeExecOptions({
          subAction: 'testAction',
          subActionParams: refresh ? { refresh: true } : {},
        }),
        profileUid,
        ...(config ? { config } : {}),
      });
    };

    beforeEach(() => {
      clearDiscoveryCache();
      discoveryHandler.mockReset().mockResolvedValue([{ name: 'tool' }]);
    });

    it('asks the server once for repeated listings by the same user', async () => {
      await run({ profileUid: 'u1' });
      const second = await run({ profileUid: 'u1' });

      expect(second).toMatchObject({ status: 'ok', data: [{ name: 'tool' }] });
      expect(discoveryHandler).toHaveBeenCalledTimes(1);
    });

    it('does not share a listing between users', async () => {
      await run({ profileUid: 'u1' });
      await run({ profileUid: 'u2' });

      expect(discoveryHandler).toHaveBeenCalledTimes(2);
    });

    it('asks again after the connector settings change', async () => {
      await run({ profileUid: 'u1' });
      await run({ profileUid: 'u1', config: { url: 'https://other.example.com' } });

      expect(discoveryHandler).toHaveBeenCalledTimes(2);
    });

    it('asks again when refresh is requested', async () => {
      await run({ profileUid: 'u1' });
      await run({ profileUid: 'u1', refresh: true });

      expect(discoveryHandler).toHaveBeenCalledTimes(2);
    });

    it('does not cache a failure', async () => {
      discoveryHandler.mockRejectedValueOnce(new Error('429'));

      const failed = await run({ profileUid: 'u1' });
      const retried = await run({ profileUid: 'u1' });

      expect(failed.status).toBe('error');
      expect(retried).toMatchObject({ status: 'ok' });
    });
  });

  describe('selectedActions enforcement', () => {
    it('allows all actions when selectedActions is undefined (unset)', async () => {
      const executor = generateExecutorFunction({
        actions: makeActions(),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });
      const result = await executor({ ...opts, config: { selectedActions: undefined } });

      expect(result.status).toBe('ok');
      expect(mockHandler).toHaveBeenCalled();
    });

    it('allows non-isTool actions when selectedActions is undefined (unset)', async () => {
      const hitlHandler = jest.fn().mockResolvedValue({ ok: true });
      const executor = generateExecutorFunction({
        actions: {
          toolAction: {
            isTool: true,
            scope: 'read' as const,
            input: {} as never,
            handler: mockHandler,
          },
          hitlAction: {
            isTool: false,
            scope: 'read' as const,
            input: {} as never,
            handler: hitlHandler,
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({ subAction: 'hitlAction', subActionParams: {} });
      const result = await executor({ ...opts, config: {} });

      expect(result.status).toBe('ok');
      expect(hitlHandler).toHaveBeenCalled();
    });

    it('allows execution when subAction is in selectedActions', async () => {
      const executor = generateExecutorFunction({
        actions: makeActions(),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });
      const result = await executor({ ...opts, config: { selectedActions: ['testAction'] } });

      expect(result.status).toBe('ok');
      expect(mockHandler).toHaveBeenCalled();
    });

    it('allows non-isTool actions when explicitly listed in selectedActions', async () => {
      const hitlHandler = jest.fn().mockResolvedValue({ ok: true });
      const executor = generateExecutorFunction({
        actions: {
          hitlAction: {
            isTool: false,
            scope: 'read' as const,
            input: {} as never,
            handler: hitlHandler,
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({ subAction: 'hitlAction', subActionParams: {} });
      const result = await executor({ ...opts, config: { selectedActions: ['hitlAction'] } });

      expect(result.status).toBe('ok');
      expect(hitlHandler).toHaveBeenCalled();
    });

    it('throws and logs when subAction is not in selectedActions', async () => {
      const executor = generateExecutorFunction({
        actions: makeActions(),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });
      await expect(
        executor({ ...opts, config: { selectedActions: ['otherAction'] } })
      ).rejects.toThrow(
        "[Action][ExternalService] Action 'testAction' is not enabled for this connector."
      );

      expect(logger.error).toHaveBeenCalledWith(
        "[Action][ExternalService] Action 'testAction' is not enabled for this connector."
      );
      expect(mockHandler).not.toHaveBeenCalled();
    });

    it('throws when selectedActions is an empty array', async () => {
      const executor = generateExecutorFunction({
        actions: makeActions(),
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({ subAction: 'testAction', subActionParams: {} });
      await expect(executor({ ...opts, config: { selectedActions: [] } })).rejects.toThrow(
        "[Action][ExternalService] Action 'testAction' is not enabled for this connector."
      );
    });

    it('allows _test even when selectedActions is a restricted allowlist', async () => {
      const testHandler = jest.fn().mockResolvedValue({ connected: true });
      const executor = generateExecutorFunction({
        actions: {
          testAction: {
            isTool: true,
            scope: 'read' as const,
            input: {} as never,
            handler: mockHandler,
          },
          [TEST_CONNECTOR_SUB_ACTION]: {
            isTool: false,
            scope: 'read' as const,
            input: {} as never,
            handler: testHandler,
          },
        },
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const opts = makeExecOptions({
        subAction: TEST_CONNECTOR_SUB_ACTION,
        subActionParams: {},
      });
      const result = await executor({ ...opts, config: { selectedActions: ['testAction'] } });

      expect(result.status).toBe('ok');
      expect(testHandler).toHaveBeenCalled();
      expect(mockHandler).not.toHaveBeenCalled();
    });
  });

  describe('multiple registered actions', () => {
    it('dispatches to the correct handler based on subAction', async () => {
      const handler1 = jest.fn().mockResolvedValue({ from: 'action1' });
      const handler2 = jest.fn().mockResolvedValue({ from: 'action2' });

      const actions: ConnectorSpec['actions'] = {
        action1: { isTool: true, scope: 'read', input: {} as never, handler: handler1 },
        action2: { isTool: true, scope: 'read', input: {} as never, handler: handler2 },
      };

      const executor = generateExecutorFunction({
        actions,
        getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
        getCredential: mockGetCredential,
        getClientLeasePool: () => fakeLeasePool,
        networkSettings: mockNetwork,
        platform: mockPlatform,
      });

      const result1 = await executor(
        makeExecOptions({ subAction: 'action1', subActionParams: {} })
      );
      const result2 = await executor(
        makeExecOptions({ subAction: 'action2', subActionParams: {} })
      );

      expect(result1).toEqual({ status: 'ok', data: { from: 'action1' }, actionId: connectorId });
      expect(result2).toEqual({ status: 'ok', data: { from: 'action2' }, actionId: connectorId });
      expect(handler1).toHaveBeenCalledTimes(1);
      expect(handler2).toHaveBeenCalledTimes(1);
    });
  });

  describe('sessionCache', () => {
    it('exposes sessionCache when connectorTokenClient is present on shared connectors', async () => {
      const mockTokenClient = {
        get: jest.fn().mockResolvedValue({
          hasErrors: false,
          connectorToken: {
            id: 'shared:tok-1',
            connectorId,
            token: 'cached-sid',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        }),
      };
      const handler = jest.fn(async (ctx: ActionContext) => ({
        sid: await ctx.sessionCache?.get(),
      }));
      const executor = makeExecutor(handler);

      const result = await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        connectorTokenClient: mockTokenClient as never,
      });

      expect(result).toEqual({ status: 'ok', data: { sid: 'cached-sid' }, actionId: connectorId });
    });

    it('omits sessionCache when connectorTokenClient is absent or authMode is per-user', async () => {
      const seenCaches: Array<ActionContext['sessionCache']> = [];
      const handler = jest.fn(async (ctx: ActionContext) => {
        seenCaches.push(ctx.sessionCache);
        return {};
      });
      const executor = makeExecutor(handler);

      await executor(makeExecOptions({ subAction: 'testAction', subActionParams: {} }));
      await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        connectorTokenClient: {} as never,
        authMode: 'per-user',
      });
      await executor({
        ...makeExecOptions({ subAction: 'testAction', subActionParams: {} }),
        connectorTokenClient: {} as never,
        secrets: { authType: 'oauth_authorization_code' },
        authMode: undefined,
      });

      expect(seenCaches).toEqual([undefined, undefined, undefined]);
    });
  });
});
