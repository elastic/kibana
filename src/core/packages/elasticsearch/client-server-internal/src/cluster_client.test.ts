/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  configureClientMock,
  createTransportMock,
  createInternalErrorHandlerMock,
} from './cluster_client.test.mocks';
import type { Client, TransportRequestParams } from '@elastic/elasticsearch';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { httpServerMock, httpServiceMock } from '@kbn/core-http-server-mocks';
import type {
  ElasticsearchClientConfig,
  ElasticsearchClient,
} from '@kbn/core-elasticsearch-server';
import { getRequestHandlerFactory } from './cps_request_handler';
import { ClusterClient } from './cluster_client';
import type { OnRequestHandler } from './create_transport';
import {
  DEFAULT_HEADERS,
  ES_SECONDARY_AUTH_HEADER,
  AUTHORIZATION_HEADER,
  getDefaultHeaders,
  ES_SECONDARY_CLIENT_AUTH_HEADER,
  ES_CLIENT_AUTHENTICATION_HEADER,
} from './headers';
import { AgentManager } from './agent_manager';
import { duration } from 'moment';
import { securityServiceMock } from '@kbn/core-security-server-mocks';
import {
  HTTPAuthorizationHeader,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
  markExternalUiamCredential,
  deriveInternalCallerAttestation,
} from '@kbn/core-security-server';

const createConfig = (
  parts: Partial<ElasticsearchClientConfig> = {}
): ElasticsearchClientConfig => {
  return {
    sniffOnStart: false,
    sniffOnConnectionFault: false,
    sniffInterval: false,
    maxSockets: Infinity,
    maxIdleSockets: 200,
    idleSocketTimeout: duration('30s'),
    compression: false,
    requestHeadersWhitelist: ['authorization'],
    customHeaders: {},
    hosts: ['http://localhost'],
    dnsCacheTtl: duration(0, 'seconds'),
    ...parts,
  };
};

const kibanaVersion = '1.0.0';
const defaultHeaders = getDefaultHeaders(kibanaVersion);

const createClient = () =>
  ({ close: jest.fn(), child: jest.fn() }) as unknown as jest.Mocked<Client>;

describe('ClusterClient', () => {
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let authHeaders: ReturnType<typeof httpServiceMock.createAuthHeaderStorage>;
  let internalClient: jest.Mocked<Client>;
  let scopedClient: jest.Mocked<Client>;
  let agentFactoryProvider: AgentManager;
  let client: ElasticsearchClient;

  const mockTransport = { mockTransport: true };
  const mockOnRequestHandlerFactory = jest.fn();

  // Synthetic ES search params used to exercise the onRequest CPS hook.
  const makeSearchParams = (): TransportRequestParams => ({
    method: 'GET',
    path: '/_search',
    meta: { name: 'search', acceptedParams: ['project_routing'] },
    body: {},
  });

  // Helper: capture the onRequest handler injected into createTransport for the
  // first call, so behavioral tests can invoke it directly with synthetic params.
  const captureTransportOnRequest = (): { get: () => OnRequestHandler } => {
    const ref = { get: () => undefined as unknown as OnRequestHandler };
    createTransportMock.mockImplementation(({ onRequest }: { onRequest: OnRequestHandler }) => {
      ref.get = () => onRequest;
      return mockTransport;
    });
    return ref;
  };

  beforeEach(() => {
    // Call through to the real factory so routing-specific handlers are produced correctly.
    mockOnRequestHandlerFactory.mockImplementation(getRequestHandlerFactory(true));
    logger = loggingSystemMock.createLogger();
    internalClient = createClient();
    scopedClient = createClient();
    agentFactoryProvider = new AgentManager(logger, { dnsCacheTtlInSeconds: 0 });

    authHeaders = httpServiceMock.createAuthHeaderStorage();
    authHeaders.get.mockImplementation(() => ({
      authorization: 'auth',
      foo: 'bar',
    }));

    configureClientMock.mockImplementation((config, { scoped = false }) => {
      return scoped ? scopedClient : internalClient;
    });
    createTransportMock.mockReturnValue(mockTransport);
  });

  afterEach(() => {
    configureClientMock.mockReset();
    createTransportMock.mockReset();
    createInternalErrorHandlerMock.mockReset();
  });

  it('creates a single internal and scoped client during initialization', () => {
    const config = createConfig();
    const getExecutionContextMock = jest.fn();

    new ClusterClient({
      config,
      logger,
      authHeaders,
      type: 'custom-type',
      getExecutionContext: getExecutionContextMock,
      agentFactoryProvider,
      kibanaVersion,
      onRequestHandlerFactory: mockOnRequestHandlerFactory,
    });

    expect(configureClientMock).toHaveBeenCalledTimes(2);
    expect(configureClientMock).toHaveBeenCalledWith(config, {
      logger,
      agentFactoryProvider,
      kibanaVersion,
      type: 'custom-type',
      getExecutionContext: getExecutionContextMock,
      onRequest: expect.any(Function),
    });
    expect(configureClientMock).toHaveBeenCalledWith(config, {
      logger,
      agentFactoryProvider,
      kibanaVersion,
      type: 'custom-type',
      getExecutionContext: getExecutionContextMock,
      scoped: true,
      onRequest: expect.any(Function),
    });
  });

  describe('#asInternalUser', () => {
    it('returns the internal client', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      expect(clusterClient.asInternalUser).toBe(internalClient);
    });

    describe('CPS routing', () => {
      it('injects origin-only routing into project_routing', () => {
        new ClusterClient({
          config: createConfig(),
          logger,
          type: 'custom-type',
          authHeaders,
          agentFactoryProvider,
          kibanaVersion,
          onRequestHandlerFactory: mockOnRequestHandlerFactory,
        });

        // asInternalUser is created via configureClient (not createTransport), so capture
        // the onRequest handler from the configureClientMock call arguments.
        const onRequest: OnRequestHandler = configureClientMock.mock.calls[0][1].onRequest;
        const params = makeSearchParams();
        onRequest({} as never, params, {}, logger);

        expect((params.body as Record<string, unknown>).project_routing).toBe('_alias:_origin');
      });
    });
  });

  describe('#asScoped().asCurrentUser', () => {
    it('lazily instantiate the client when first called', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest();

      expect(scopedClient.child).not.toHaveBeenCalled();

      const scopedClusterClient = clusterClient.asScoped(request);

      expect(scopedClient.child).not.toHaveBeenCalled();

      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith({
        headers: expect.any(Object),
        Transport: mockTransport,
      });

      expect(client).toBe(scopedClient.child.mock.results[0].value);
    });

    it('returns a scoped cluster client bound to the request', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest();

      const scopedClusterClient = clusterClient.asScoped(request);

      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith({
        headers: expect.any(Object),
        Transport: mockTransport,
      });

      expect(scopedClusterClient.asInternalUser).toBe(clusterClient.asInternalUser);
      expect(scopedClusterClient.asCurrentUser).toBe(scopedClient.child.mock.results[0].value);
    });

    it('calls `createTransport` with the correct parameters', () => {
      const getExecutionContext = jest.fn();
      const getUnauthorizedErrorHandler = jest.fn();
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        getExecutionContext,
        getUnauthorizedErrorHandler,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest();

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(createTransportMock).toHaveBeenCalledTimes(1);
      expect(createTransportMock).toHaveBeenCalledWith({
        scoped: true,
        getExecutionContext,
        getUnauthorizedErrorHandler: expect.any(Function),
        onRequest: expect.any(Function),
        logger,
      });
    });

    it('calls `createInternalErrorHandler` lazily', () => {
      const getExecutionContext = jest.fn();
      const getUnauthorizedErrorHandler = jest.fn();
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        getExecutionContext,
        getUnauthorizedErrorHandler,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest();

      const scopedClusterClient = clusterClient.asScoped(request);
      client = scopedClusterClient.asCurrentUser;

      expect(createTransportMock).toHaveBeenCalledTimes(1);
      expect(createTransportMock).toHaveBeenCalledWith({
        scoped: true,
        getExecutionContext,
        getUnauthorizedErrorHandler: expect.any(Function),
        onRequest: expect.any(Function),
        logger,
      });

      const { getUnauthorizedErrorHandler: getHandler } = createTransportMock.mock.calls[0][0];

      expect(createInternalErrorHandlerMock).not.toHaveBeenCalled();

      getHandler();

      expect(createInternalErrorHandlerMock).toHaveBeenCalledTimes(1);
      expect(createInternalErrorHandlerMock).toHaveBeenCalledWith({
        request,
        getHandler: getUnauthorizedErrorHandler,
        setAuthHeaders: authHeaders.set,
      });
    });

    describe('CPS routing', () => {
      it("injects the space NPRE when projectRouting is 'space'", () => {
        // asScoped().asCurrentUser goes through createTransport, so capture onRequest from there.
        const onRequest = captureTransportOnRequest();

        const clusterClient = new ClusterClient({
          config: createConfig(),
          logger,
          type: 'custom-type',
          authHeaders,
          agentFactoryProvider,
          kibanaVersion,
          onRequestHandlerFactory: mockOnRequestHandlerFactory,
        });

        const request = httpServerMock.createKibanaRequest({ spaceId: 'my-space' });
        client = clusterClient.asScoped(request, { projectRouting: 'space' }).asCurrentUser;

        const params = makeSearchParams();
        onRequest.get()({} as never, params, {}, logger);

        expect((params.body as Record<string, unknown>).project_routing).toBe(
          '@kibana_space_my-space_default'
        );
      });

      it("injects '_alias:_origin' when no projectRouting opts are provided (default)", () => {
        const onRequest = captureTransportOnRequest();

        const clusterClient = new ClusterClient({
          config: createConfig(),
          logger,
          type: 'custom-type',
          authHeaders,
          agentFactoryProvider,
          kibanaVersion,
          onRequestHandlerFactory: mockOnRequestHandlerFactory,
        });

        const request = httpServerMock.createKibanaRequest();
        client = clusterClient.asScoped(request).asCurrentUser;

        const params = makeSearchParams();
        onRequest.get()({} as never, params, {}, logger);

        expect((params.body as Record<string, unknown>).project_routing).toBe('_alias:_origin');
      });
    });

    it('returns a distinct scoped cluster client on each call', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest();

      const scopedClusterClient1 = clusterClient.asScoped(request);
      const scopedClusterClient2 = clusterClient.asScoped(request);

      // trigger client instantiation via getter
      client = scopedClusterClient1.asCurrentUser;
      client = scopedClusterClient2.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(2);

      expect(scopedClusterClient1).not.toBe(scopedClusterClient2);
      expect(scopedClusterClient1.asInternalUser).toBe(scopedClusterClient2.asInternalUser);
    });

    it('creates a scoped client with filtered request headers', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['foo'],
      });
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          foo: 'bar',
          hello: 'dolly',
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: { ...defaultHeaders, foo: 'bar', 'x-opaque-id': expect.any(String) },
        })
      );
    });

    it('does not filter auth headers', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization'],
      });
      authHeaders.get.mockReturnValue({
        authorization: 'auth',
        other: 'yep',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({});

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            authorization: 'auth',
            other: 'yep',
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('respects auth headers precedence', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization'],
      });
      authHeaders.get.mockReturnValue({
        authorization: 'auth',
        other: 'yep',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: 'override',
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            authorization: 'auth',
            other: 'yep',
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('includes the `customHeaders` from the config without filtering them', () => {
      const config = createConfig({
        customHeaders: {
          foo: 'bar',
          hello: 'dolly',
        },
        requestHeadersWhitelist: ['authorization'],
      });
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({});

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            foo: 'bar',
            hello: 'dolly',
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('adds the x-opaque-id header based on the request id', () => {
      const config = createConfig();
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        kibanaRequestState: {
          requestId: 'my-fake-id',
          requestUuid: 'ignore-this-id',
          startTime: Date.now(),
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            'x-opaque-id': 'my-fake-id',
          },
        })
      );
    });

    it('respect the precedence of auth headers over config headers', () => {
      const config = createConfig({
        customHeaders: {
          foo: 'config',
          hello: 'dolly',
        },
        requestHeadersWhitelist: ['foo'],
      });
      authHeaders.get.mockReturnValue({
        foo: 'auth',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({});

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            foo: 'auth',
            hello: 'dolly',
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('respect the precedence of request headers over config headers', () => {
      const config = createConfig({
        customHeaders: {
          foo: 'config',
          hello: 'dolly',
        },
        requestHeadersWhitelist: ['foo'],
      });
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: { foo: 'request' },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            foo: 'request',
            hello: 'dolly',
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('respect the precedence of config headers over default headers', () => {
      const headerKey = Object.keys(DEFAULT_HEADERS)[0];
      const config = createConfig({
        customHeaders: {
          ...defaultHeaders,
          [headerKey]: 'foo',
        },
      });
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest();

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [headerKey]: 'foo',
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('respect the precedence of request headers over default headers', () => {
      const headerKey = Object.keys(DEFAULT_HEADERS)[0];
      const config = createConfig({
        requestHeadersWhitelist: [headerKey],
      });
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: { [headerKey]: 'foo' },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [headerKey]: 'foo',
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('respect the precedence of x-opaque-id header over config headers', () => {
      const config = createConfig({
        customHeaders: {
          'x-opaque-id': 'from config',
        },
      });
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: { foo: 'request' },
        kibanaRequestState: {
          requestId: 'from request',
          requestUuid: 'ignore-this-id',
          startTime: Date.now(),
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            'x-opaque-id': 'from request',
          },
        })
      );
    });

    it('filter headers when called with a `FakeRequest`', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization'],
      });
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = {
        headers: {
          authorization: 'auth',
          hello: 'dolly',
        },
      };

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: { ...defaultHeaders, authorization: 'auth' },
        })
      );
    });

    it('does not add auth headers when called with a `FakeRequest`', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization', 'foo'],
      });
      authHeaders.get.mockReturnValue({
        authorization: 'auth',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = {
        headers: {
          foo: 'bar',
          hello: 'dolly',
        },
      };

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: { ...defaultHeaders, foo: 'bar' },
        })
      );
    });

    it('does not specify client authentication for non-UIAM credentials even if in UIAM mode', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization'],
      });
      authHeaders.get.mockReturnValue({ [AUTHORIZATION_HEADER]: 'Bearer yes' });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'Bearer override' },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [AUTHORIZATION_HEADER]: 'Bearer yes',
            'x-opaque-id': expect.any(String),
          },
        })
      );
      expect(scopedClient.child.mock.calls[0][0].headers).not.toHaveProperty(
        ES_CLIENT_AUTHENTICATION_HEADER
      );
    });

    it('does not specify client authentication for UIAM credentials in real requests even if in UIAM mode', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization'],
      });
      authHeaders.get.mockReturnValue({ [AUTHORIZATION_HEADER]: 'Bearer essu_dev_yes' });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'Bearer override' },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [AUTHORIZATION_HEADER]: 'Bearer essu_dev_yes',
            'x-opaque-id': expect.any(String),
          },
        })
      );
      expect(scopedClient.child.mock.calls[0][0].headers).not.toHaveProperty(
        ES_CLIENT_AUTHENTICATION_HEADER
      );
    });

    it('specifies client authentication for UIAM credentials in real requests with a valid attestation', () => {
      const config = createConfig({ requestHeadersWhitelist: ['authorization'] });
      authHeaders.get.mockReturnValue({ [AUTHORIZATION_HEADER]: 'ApiKey essu_dev_yes' });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer override',
          // The attestation is bound to the effective (post-authentication) credential, not to the
          // one that came in on the wire.
          [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
            'some-shared-secret',
            new HTTPAuthorizationHeader('ApiKey', 'essu_dev_yes')
          ),
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [AUTHORIZATION_HEADER]: 'ApiKey essu_dev_yes',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
            'x-opaque-id': expect.any(String),
          },
        })
      );
      // The attestation itself must never be forwarded to Elasticsearch.
      const forwardedHeaders = scopedClient.child.mock.calls[0][0].headers;
      expect(forwardedHeaders).not.toHaveProperty(UIAM_INTERNAL_CALLER_ATTESTATION_HEADER);
    });

    it('does not specify client authentication for UIAM credentials in real requests with an attestation bound to another credential', () => {
      const config = createConfig({ requestHeadersWhitelist: ['authorization'] });
      authHeaders.get.mockReturnValue({ [AUTHORIZATION_HEADER]: 'Bearer essu_dev_yes' });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer override',
          // Genuinely minted with the shared secret, but for a different credential, so replaying it
          // here must not authorize the shared secret.
          [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
            'some-shared-secret',
            new HTTPAuthorizationHeader('Bearer', 'essu_dev_other')
          ),
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child.mock.calls[0][0].headers).not.toHaveProperty(
        ES_CLIENT_AUTHENTICATION_HEADER
      );
    });

    it('does not specify client authentication for UIAM credentials in real requests with an invalid attestation', () => {
      const config = createConfig({ requestHeadersWhitelist: ['authorization'] });
      authHeaders.get.mockReturnValue({ [AUTHORIZATION_HEADER]: 'Bearer essu_dev_yes' });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer override',
          [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: 'forged-attestation',
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child.mock.calls[0][0].headers).not.toHaveProperty(
        ES_CLIENT_AUTHENTICATION_HEADER
      );
    });

    it('does not specify client authentication for non-UIAM credentials in real requests even with a valid attestation', () => {
      const config = createConfig({ requestHeadersWhitelist: ['authorization'] });
      authHeaders.get.mockReturnValue({ [AUTHORIZATION_HEADER]: 'Bearer not-uiam' });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer override',
          [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
            'some-shared-secret',
            new HTTPAuthorizationHeader('Bearer', 'not-uiam')
          ),
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child.mock.calls[0][0].headers).not.toHaveProperty(
        ES_CLIENT_AUTHENTICATION_HEADER
      );
    });

    it.each(['upstream-shared-secret', ''])(
      'preserves inbound client authentication %j for UIAM credentials in real requests',
      (clientAuthentication) => {
        const config = createConfig({ requestHeadersWhitelist: ['authorization'] });
        const authenticationHeaders = {
          [AUTHORIZATION_HEADER]: 'Bearer essu_ephemeral_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
        };
        authHeaders.get.mockReturnValue(authenticationHeaders);
        const security = securityServiceMock.createInternalSetup();

        const clusterClient = new ClusterClient({
          config,
          logger,
          type: 'custom-type',
          authHeaders,
          security,
          agentFactoryProvider,
          kibanaVersion,
          onRequestHandlerFactory: mockOnRequestHandlerFactory,
        });
        const request = httpServerMock.createKibanaRequest({ headers: authenticationHeaders });

        const scopedClusterClient = clusterClient.asScoped(request);
        // trigger client instantiation via getter
        client = scopedClusterClient.asCurrentUser;

        expect(security.uiam!.getElasticsearchClientAuthentication).toHaveBeenCalledWith(
          expect.objectContaining({
            credentialSource: 'inbound',
            relayedClientAuthentication: clientAuthentication,
          })
        );
        expect(scopedClient.child).toHaveBeenCalledTimes(1);
        expect(scopedClient.child).toHaveBeenCalledWith(
          expect.objectContaining({
            headers: {
              ...defaultHeaders,
              ...authenticationHeaders,
              'x-opaque-id': expect.any(String),
            },
          })
        );
      }
    );

    it("attaches Kibana's shared secret for a UIAM OAuth ephemeral token", () => {
      // `UiamService.getAuthenticationHeaders` hands the ephemeral token to the auth service
      // together with Kibana's own secret, so the passthrough carries it to Elasticsearch.
      const authenticationHeaders = {
        [AUTHORIZATION_HEADER]: 'Bearer essu_ephemeral_token',
        [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
      };
      authHeaders.get.mockReturnValue(authenticationHeaders);

      const clusterClient = new ClusterClient({
        config: createConfig({ requestHeadersWhitelist: ['authorization'] }),
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'Bearer oauth-access-token' },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            ...authenticationHeaders,
            'x-opaque-id': expect.any(String),
          },
        })
      );

      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [ES_SECONDARY_AUTH_HEADER]: 'Bearer essu_ephemeral_token',
            [ES_SECONDARY_CLIENT_AUTH_HEADER]: 'some-shared-secret',
          },
        })
      );
    });

    it.each([
      {
        label: "forwards a non-empty inbound client authentication instead of Kibana's secret",
        inbound: 'upstream-shared-secret',
      },
      {
        label: "forwards an empty inbound client authentication instead of Kibana's secret",
        inbound: '',
      },
    ])('$label', ({ inbound }) => {
      const authorization = new HTTPAuthorizationHeader('Bearer', 'essu_ephemeral_token');
      const authenticationHeaders = {
        [AUTHORIZATION_HEADER]: authorization.toString(),
        [ES_CLIENT_AUTHENTICATION_HEADER]: inbound,
      };
      authHeaders.get.mockReturnValue(authenticationHeaders);
      const security = securityServiceMock.createInternalSetup();

      const clusterClient = new ClusterClient({
        config: createConfig({ requestHeadersWhitelist: ['authorization'] }),
        logger,
        type: 'custom-type',
        authHeaders,
        security,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          ...authenticationHeaders,
          [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
            'some-shared-secret',
            authorization
          ),
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      // Client authentication that rode in with the token speaks for it, so a valid attestation
      // changes nothing.
      expect(security.uiam!.getElasticsearchClientAuthentication).toHaveBeenCalledWith(
        expect.objectContaining({
          credentialSource: 'inbound',
          relayedClientAuthentication: inbound,
        })
      );
      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            ...authenticationHeaders,
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it("attaches Kibana's secret for an attested UIAM bearer token that carried none", () => {
      const authorization = new HTTPAuthorizationHeader('Bearer', 'essu_ephemeral_token');
      const authenticationHeaders = { [AUTHORIZATION_HEADER]: authorization.toString() };
      authHeaders.get.mockReturnValue(authenticationHeaders);
      const security = securityServiceMock.createInternalSetup();

      const clusterClient = new ClusterClient({
        config: createConfig({ requestHeadersWhitelist: ['authorization'] }),
        logger,
        type: 'custom-type',
        authHeaders,
        security,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          ...authenticationHeaders,
          [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
            'some-shared-secret',
            authorization
          ),
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      // Nothing else resolved the client authentication, so the attestation is what decides. Only
      // a caller holding Kibana's shared secret can mint one, which is what tells a Kibana
      // loopback call apart from a token relayed by some other client.
      expect(security.uiam!.getElasticsearchClientAuthentication).toHaveBeenCalledWith(
        expect.objectContaining({ credentialSource: 'inbound' })
      );
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            ...authenticationHeaders,
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('attaches no client authentication for an unattested UIAM bearer token that carried none', () => {
      const authenticationHeaders = { [AUTHORIZATION_HEADER]: 'Bearer essu_ephemeral_token' };
      authHeaders.get.mockReturnValue(authenticationHeaders);
      const security = securityServiceMock.createInternalSetup();

      const clusterClient = new ClusterClient({
        config: createConfig({ requestHeadersWhitelist: ['authorization'] }),
        logger,
        type: 'custom-type',
        authHeaders,
        security,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      const scopedClusterClient = clusterClient.asScoped(
        httpServerMock.createKibanaRequest({ headers: authenticationHeaders })
      );
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            ...authenticationHeaders,
            'x-opaque-id': expect.any(String),
          },
        })
      );
    });

    it('does not consult the UIAM service at all when the request carries no credential', () => {
      const config = createConfig({ requestHeadersWhitelist: ['authorization'] });
      authHeaders.get.mockReturnValue({});
      const security = securityServiceMock.createInternalSetup();

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      const scopedClusterClient = clusterClient.asScoped(
        httpServerMock.createKibanaRequest({ headers: {} })
      );
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      // Nothing to authenticate, so there is no question for the UIAM service to answer.
      expect(security.uiam!.getElasticsearchClientAuthentication).not.toHaveBeenCalled();
      expect(scopedClient.child.mock.calls[0][0].headers).not.toHaveProperty(
        ES_CLIENT_AUTHENTICATION_HEADER
      );
    });

    it('specifies client authentication for UIAM credentials in fake requests if in UIAM mode ', () => {
      const config = createConfig({ requestHeadersWhitelist: ['authorization'] });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'Bearer essu_dev_yes' },
      });

      const scopedClusterClient = clusterClient.asScoped(fakeRequest);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [AUTHORIZATION_HEADER]: 'Bearer essu_dev_yes',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
          },
        })
      );
    });

    it("replaces client authentication copied onto a fake request with Kibana's own", () => {
      // Reporting replays a job's stored headers with a Kibana-granted API key swapped in, so a
      // secret the job's creator sent rides along with a credential it was never issued for.
      const security = securityServiceMock.createInternalSetup();
      const clusterClient = new ClusterClient({
        config: createConfig({
          requestHeadersWhitelist: ['authorization', ES_CLIENT_AUTHENTICATION_HEADER],
        }),
        logger,
        type: 'custom-type',
        authHeaders,
        security,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'ApiKey essu_granted_key',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'upstream-shared-secret',
        },
      });

      client = clusterClient.asScoped(fakeRequest).asCurrentUser;

      expect(security.uiam!.getElasticsearchClientAuthentication).toHaveBeenCalledWith(
        expect.objectContaining({ credentialSource: 'internal' })
      );
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [AUTHORIZATION_HEADER]: 'ApiKey essu_granted_key',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
          },
        })
      );

      client = clusterClient.asScoped(fakeRequest).asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [ES_SECONDARY_AUTH_HEADER]: 'ApiKey essu_granted_key',
            [ES_SECONDARY_CLIENT_AUTH_HEADER]: 'some-shared-secret',
          },
        })
      );
    });

    it('does not specify client authentication for UIAM credentials in fake requests marked as carrying an external credential', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'ApiKey essu_user_created_key' },
      });
      markExternalUiamCredential(fakeRequest);

      const scopedClusterClient = clusterClient.asScoped(fakeRequest);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledTimes(1);
      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [AUTHORIZATION_HEADER]: 'ApiKey essu_user_created_key',
          },
        })
      );
      expect(scopedClient.child.mock.calls[0][0].headers).not.toHaveProperty(
        ES_CLIENT_AUTHENTICATION_HEADER
      );
    });

    it('specifies client authentication for an unmarked fake request carrying a UIAM credential', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      // A separate request object with the very same headers must not inherit the verdict: the
      // marker is bound to the request instance, not to its credential.
      markExternalUiamCredential(
        httpServerMock.createFakeKibanaRequest({
          headers: { [AUTHORIZATION_HEADER]: 'ApiKey essu_user_created_key' },
        })
      );
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'ApiKey essu_user_created_key' },
      });

      const scopedClusterClient = clusterClient.asScoped(fakeRequest);
      // trigger client instantiation via getter
      client = scopedClusterClient.asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
          }),
        })
      );
    });
  });

  describe('fake requests carrying a relayed UIAM bearer token', () => {
    const createClusterClient = (withUiam = true) =>
      new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        ...(withUiam ? { security: securityServiceMock.createInternalSetup() } : {}),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

    it.each([ES_CLIENT_AUTHENTICATION_HEADER, 'X-Client-Authentication'])(
      'refuses asCurrentUser when a fake request pairs a UIAM bearer token with %s',
      (headerName) => {
        const fakeRequest = httpServerMock.createFakeKibanaRequest({
          headers: {
            [AUTHORIZATION_HEADER]: 'Bearer essu_presented_token',
            [headerName]: 'presenting-service-secret',
          },
        });

        expect(() => createClusterClient().asScoped(fakeRequest).asCurrentUser).toThrow(
          'must not carry a UIAM bearer token together with'
        );
        expect(scopedClient.child).not.toHaveBeenCalled();
      }
    );

    it('refuses asSecondaryAuthUser when a fake request pairs a UIAM bearer token with client authentication', () => {
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer essu_presented_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'presenting-service-secret',
        },
      });

      expect(() => createClusterClient().asScoped(fakeRequest).asSecondaryAuthUser).toThrow(
        'must not carry a UIAM bearer token together with'
      );
      expect(internalClient.child).not.toHaveBeenCalled();
    });

    it("accepts Kibana's own client authentication next to a UIAM bearer token on asCurrentUser", () => {
      // The authentication providers check a UIAM session this way: a plain object with the
      // session's access token and Kibana's own client authentication.
      const providerRequest = {
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer essu_session_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
        },
      };

      client = createClusterClient().asScoped(providerRequest).asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            [AUTHORIZATION_HEADER]: 'Bearer essu_session_token',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
          }),
        })
      );
    });

    it("accepts Kibana's own client authentication next to a UIAM bearer token on asSecondaryAuthUser", () => {
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer essu_session_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
        },
      });

      expect(() => createClusterClient().asScoped(fakeRequest).asSecondaryAuthUser).not.toThrow();
    });

    it("refuses a client authentication that only starts like Kibana's own", () => {
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer essu_presented_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret-and-more',
        },
      });

      expect(() => createClusterClient().asScoped(fakeRequest).asCurrentUser).toThrow(
        'must not carry a UIAM bearer token together with'
      );
    });

    it('sends the shared secret for a fake request that carries only a UIAM bearer token Kibana holds', () => {
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'Bearer essu_exchanged_token' },
      });

      client = createClusterClient().asScoped(fakeRequest).asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [AUTHORIZATION_HEADER]: 'Bearer essu_exchanged_token',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
          },
        })
      );
    });

    it('keeps the current behavior for a UIAM API key next to a stray client authentication header', () => {
      // Reporting merges the original request's headers into a request built from the task's
      // Kibana-minted API key, so a stray header can sit next to an internal credential.
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'ApiKey essu_granted_key',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'stray-secret',
        },
      });

      client = createClusterClient().asScoped(fakeRequest).asCurrentUser;

      expect(scopedClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            [AUTHORIZATION_HEADER]: 'ApiKey essu_granted_key',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'some-shared-secret',
          }),
        })
      );
    });

    it('does not apply when UIAM is not configured', () => {
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer essu_presented_token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'presenting-service-secret',
        },
      });

      expect(() => createClusterClient(false).asScoped(fakeRequest).asCurrentUser).not.toThrow();
    });
  });

  describe('#asScoped().asSecondaryAuthUser', () => {
    it('lazily instantiate the client when first called', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest();

      expect(internalClient.child).not.toHaveBeenCalled();

      const scopedClusterClient = clusterClient.asScoped(request);

      expect(internalClient.child).not.toHaveBeenCalled();

      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith({
        headers: expect.any(Object),
      });

      expect(client).toBe(internalClient.child.mock.results[0].value);
    });

    it('returns a scoped cluster client bound to the request', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest();

      const scopedClusterClient = clusterClient.asScoped(request);

      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(scopedClusterClient.asSecondaryAuthUser).toBe(
        internalClient.child.mock.results[0].value
      );
    });

    it('creates a scoped client using the proper `es-secondary-authorization` header', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['foo'],
      });
      authHeaders.get.mockReturnValue({
        [AUTHORIZATION_HEADER]: 'Bearer yes',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          foo: 'bar',
          hello: 'dolly',
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: { ...defaultHeaders, [ES_SECONDARY_AUTH_HEADER]: 'Bearer yes' },
        })
      );
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.not.objectContaining({
          headers: { [AUTHORIZATION_HEADER]: 'Bearer yes' },
        })
      );
    });

    it('throws when used with a request without authorization header', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['foo'],
      });
      authHeaders.get.mockReturnValue({});

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          foo: 'bar',
          hello: 'dolly',
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      expect(() => {
        client = scopedClusterClient.asSecondaryAuthUser;
      }).toThrowErrorMatchingInlineSnapshot(
        `"asSecondaryAuthUser called from a client scoped to a request without 'authorization' header."`
      );
    });

    it('includes the `customHeaders` from the config without filtering them', () => {
      const config = createConfig({
        customHeaders: {
          foo: 'bar',
          hello: 'dolly',
        },
        requestHeadersWhitelist: ['authorization'],
      });
      authHeaders.get.mockReturnValue({
        [AUTHORIZATION_HEADER]: 'Bearer foo',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({});

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [ES_SECONDARY_AUTH_HEADER]: 'Bearer foo',
            foo: 'bar',
            hello: 'dolly',
          },
        })
      );
    });

    it('does not add the x-opaque-id header based on the request id', () => {
      const config = createConfig();
      authHeaders.get.mockReturnValue({
        [AUTHORIZATION_HEADER]: 'Bearer foo',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        kibanaRequestState: {
          requestId: 'my-fake-id',
          requestUuid: 'ignore-this-id',
          startTime: Date.now(),
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.not.objectContaining({
            'x-opaque-id': expect.any(String),
          }),
        })
      );
    });

    it('uses the authorization header from the request when using a `FakeRequest`', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization', 'foo'],
      });
      authHeaders.get.mockReturnValue({
        [AUTHORIZATION_HEADER]: 'Bearer will_not_be_used',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = {
        headers: {
          [AUTHORIZATION_HEADER]: 'Bearer yes',
          hello: 'dolly',
        },
      };

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({ [ES_SECONDARY_AUTH_HEADER]: 'Bearer yes' }),
        })
      );
    });

    it('uses the authorization header from the request when using a `KibanaFakeRequest`', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization', 'foo'],
      });
      authHeaders.get.mockReturnValue({
        [AUTHORIZATION_HEADER]: 'Bearer will_not_be_used',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      const request = httpServerMock.createFakeKibanaRequest({
        headers: {
          authorization: 'Bearer fake_request_auth',
        },
      });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            [ES_SECONDARY_AUTH_HEADER]: request.headers.authorization,
          }),
        })
      );
    });

    it('throws when used with a `FakeRequest` without authorization header', () => {
      const config = createConfig({
        requestHeadersWhitelist: ['authorization', 'foo'],
      });
      authHeaders.get.mockReturnValue({
        [AUTHORIZATION_HEADER]: 'will_not_be_used',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = {
        headers: {
          hello: 'dolly',
        },
      };

      const scopedClusterClient = clusterClient.asScoped(request);

      expect(() => {
        // trigger client instantiation via getter
        client = scopedClusterClient.asSecondaryAuthUser;
      }).toThrowErrorMatchingInlineSnapshot(
        `"asSecondaryAuthUser called from a client scoped to a request without 'authorization' header."`
      );
    });

    it('does not specify secondary client authentication for non-UIAM credentials even if in UIAM mode', () => {
      const config = createConfig({ requestHeadersWhitelist: ['foo'] });
      authHeaders.get.mockReturnValue({ [AUTHORIZATION_HEADER]: 'Bearer yes' });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({ headers: { foo: 'bar' } });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: { ...defaultHeaders, [ES_SECONDARY_AUTH_HEADER]: 'Bearer yes' },
        })
      );
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.not.objectContaining({
          headers: { [ES_SECONDARY_CLIENT_AUTH_HEADER]: 'some-shared-secret' },
        })
      );
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.not.objectContaining({
          headers: { [AUTHORIZATION_HEADER]: 'Bearer yes' },
        })
      );
    });

    it('specifies secondary client authentication for UIAM API keys if in UIAM mode', () => {
      const config = createConfig({ requestHeadersWhitelist: ['foo'] });
      authHeaders.get.mockReturnValue({
        [AUTHORIZATION_HEADER]: 'ApiKey essu_dev_yes',
      });

      const clusterClient = new ClusterClient({
        config,
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({ headers: { foo: 'bar' } });

      const scopedClusterClient = clusterClient.asScoped(request);
      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [ES_SECONDARY_AUTH_HEADER]: 'ApiKey essu_dev_yes',
            [ES_SECONDARY_CLIENT_AUTH_HEADER]: 'some-shared-secret',
          },
        })
      );
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.not.objectContaining({
          headers: { [AUTHORIZATION_HEADER]: 'ApiKey essu_dev_yes' },
        })
      );
    });

    it('does not specify secondary client authentication for a UIAM bearer token that carried none', () => {
      authHeaders.get.mockReturnValue({ [AUTHORIZATION_HEADER]: 'Bearer essu_dev_yes' });
      const security = securityServiceMock.createInternalSetup();

      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        security,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      client = clusterClient.asScoped(httpServerMock.createKibanaRequest()).asSecondaryAuthUser;

      // The service is consulted and declines: without an attestation there is nothing to vouch
      // for a bearer token Kibana did not mint.
      expect(security.uiam!.getElasticsearchClientAuthentication).toHaveBeenCalledWith(
        expect.objectContaining({ credentialSource: 'inbound' })
      );
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [ES_SECONDARY_AUTH_HEADER]: 'Bearer essu_dev_yes',
          },
        })
      );
    });

    it('specifies secondary client authentication for a Kibana-minted bearer token on a fake request', () => {
      // Service account requests bind a Kibana-minted ephemeral token to a fake request without
      // any client authentication of their own, so Kibana still has to vouch for it.
      const security = securityServiceMock.createInternalSetup();
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        security,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'Bearer essu_service_account_token' },
      });

      client = clusterClient.asScoped(fakeRequest).asSecondaryAuthUser;

      expect(security.uiam!.getElasticsearchClientAuthentication).toHaveBeenCalledWith(
        expect.objectContaining({ credentialSource: 'internal' })
      );
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [ES_SECONDARY_AUTH_HEADER]: 'Bearer essu_service_account_token',
            [ES_SECONDARY_CLIENT_AUTH_HEADER]: 'some-shared-secret',
          },
        })
      );
    });

    it('reattaches secondary client authentication for an attested loopback request', () => {
      const authorization = new HTTPAuthorizationHeader('Bearer', 'essu_internal_token');
      const headers = { authorization: authorization.toString() };
      authHeaders.get.mockReturnValue(headers);
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const request = httpServerMock.createKibanaRequest({
        headers: {
          ...headers,
          [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
            'some-shared-secret',
            authorization
          ),
        },
      });

      client = clusterClient.asScoped(request).asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: {
            ...defaultHeaders,
            [ES_SECONDARY_AUTH_HEADER]: headers.authorization,
            [ES_SECONDARY_CLIENT_AUTH_HEADER]: 'some-shared-secret',
          },
        })
      );
    });

    it('does not specify secondary client authentication for UIAM credentials in fake requests marked as carrying an external credential', () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        security: securityServiceMock.createInternalSetup(),
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });
      const fakeRequest = httpServerMock.createFakeKibanaRequest({
        headers: { [AUTHORIZATION_HEADER]: 'ApiKey essu_user_created_key' },
      });
      markExternalUiamCredential(fakeRequest);

      const scopedClusterClient = clusterClient.asScoped(fakeRequest);
      // trigger client instantiation via getter
      client = scopedClusterClient.asSecondaryAuthUser;

      expect(internalClient.child).toHaveBeenCalledTimes(1);
      expect(internalClient.child).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            [ES_SECONDARY_AUTH_HEADER]: 'ApiKey essu_user_created_key',
          }),
        })
      );
      expect(internalClient.child.mock.calls[0][0].headers).not.toHaveProperty(
        ES_SECONDARY_CLIENT_AUTH_HEADER
      );
    });

    describe('CPS routing', () => {
      it('always uses origin-only routing, regardless of the projectRouting option', () => {
        authHeaders.get.mockReturnValue({ authorization: 'auth' });

        const clusterClient = new ClusterClient({
          config: createConfig(),
          logger,
          type: 'custom-type',
          authHeaders,
          agentFactoryProvider,
          kibanaVersion,
          onRequestHandlerFactory: mockOnRequestHandlerFactory,
        });

        // Even when the scoped client is created with 'space' routing, asSecondaryAuthUser
        // is always a child of asInternalUser, which uses origin-only routing.
        const request = httpServerMock.createKibanaRequest({ spaceId: 'my-space' });
        client = clusterClient.asScoped(request, {
          projectRouting: 'space',
        }).asSecondaryAuthUser;

        // No Transport override means the child inherits asInternalUser's origin-only Transport.
        expect(internalClient.child).toHaveBeenCalledWith(
          expect.not.objectContaining({ Transport: expect.anything() })
        );
      });
    });
  });

  describe('#close', () => {
    it('closes both underlying clients', async () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      await clusterClient.close();

      expect(internalClient.close).toHaveBeenCalledTimes(1);
      expect(scopedClient.close).toHaveBeenCalledTimes(1);
    });

    it('waits for both clients to close', (done) => {
      expect.assertions(4);

      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      let internalClientClosed = false;
      let scopedClientClosed = false;
      let clusterClientClosed = false;

      let closeInternalClient: () => void;
      let closeScopedClient: () => void;

      internalClient.close.mockReturnValue(
        new Promise<void>((resolve) => {
          closeInternalClient = resolve;
        }).then(() => {
          expect(clusterClientClosed).toBe(false);
          internalClientClosed = true;
        })
      );
      scopedClient.close.mockReturnValue(
        new Promise<void>((resolve) => {
          closeScopedClient = resolve;
        }).then(() => {
          expect(clusterClientClosed).toBe(false);
          scopedClientClosed = true;
        })
      );

      clusterClient.close().then(() => {
        clusterClientClosed = true;
        expect(internalClientClosed).toBe(true);
        expect(scopedClientClosed).toBe(true);
        done();
      });

      closeInternalClient!();
      closeScopedClient!();
    });

    it('return a rejected promise is any client rejects', async () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      internalClient.close.mockRejectedValue(new Error('error closing client'));

      expect(clusterClient.close()).rejects.toThrowErrorMatchingInlineSnapshot(
        `"error closing client"`
      );
    });

    it('does nothing after the first call', async () => {
      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      await clusterClient.close();

      expect(internalClient.close).toHaveBeenCalledTimes(1);
      expect(scopedClient.close).toHaveBeenCalledTimes(1);

      await clusterClient.close();
      await clusterClient.close();

      expect(internalClient.close).toHaveBeenCalledTimes(1);
      expect(scopedClient.close).toHaveBeenCalledTimes(1);
    });
  });

  describe('without CPS (project_routing stripping)', () => {
    // When CPS is disabled, the handler must strip any pre-existing project_routing
    // value from the request body so it never reaches Elasticsearch.
    const makeSearchParamsWithRouting = (): TransportRequestParams => ({
      method: 'GET',
      path: '/_search',
      meta: { name: 'search', acceptedParams: ['project_routing'] },
      body: { project_routing: 'some-value', query: { match_all: {} } },
    });

    beforeEach(() => {
      mockOnRequestHandlerFactory.mockImplementation(getRequestHandlerFactory(false));
    });

    it('strips project_routing from asInternalUser requests', () => {
      new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      const onRequest: OnRequestHandler = configureClientMock.mock.calls[0][1].onRequest;
      const params = makeSearchParamsWithRouting();
      onRequest({} as never, params, {}, logger);

      expect((params.body as Record<string, unknown>).project_routing).toBeUndefined();
    });

    it('does not inject project_routing into asInternalUser requests', () => {
      new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      const onRequest: OnRequestHandler = configureClientMock.mock.calls[0][1].onRequest;
      const params = makeSearchParams();
      onRequest({} as never, params, {}, logger);

      expect((params.body as Record<string, unknown>).project_routing).toBeUndefined();
    });

    it('strips project_routing from asScoped requests', () => {
      const onRequest = captureTransportOnRequest();

      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      const request = httpServerMock.createKibanaRequest();
      client = clusterClient.asScoped(request).asCurrentUser;

      const params = makeSearchParamsWithRouting();
      onRequest.get()({} as never, params, {}, logger);

      expect((params.body as Record<string, unknown>).project_routing).toBeUndefined();
    });

    it('does not inject project_routing into asScoped requests', () => {
      const onRequest = captureTransportOnRequest();

      const clusterClient = new ClusterClient({
        config: createConfig(),
        logger,
        type: 'custom-type',
        authHeaders,
        agentFactoryProvider,
        kibanaVersion,
        onRequestHandlerFactory: mockOnRequestHandlerFactory,
      });

      const request = httpServerMock.createKibanaRequest();
      client = clusterClient.asScoped(request).asCurrentUser;

      const params = makeSearchParams();
      onRequest.get()({} as never, params, {}, logger);

      expect((params.body as Record<string, unknown>).project_routing).toBeUndefined();
    });
  });
});
