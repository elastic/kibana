/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import type { RequestHandler, RouteConfig } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { IRouter } from '@kbn/core-http-server';
import { ES_CLIENT_AUTHENTICATION_HEADER } from '@kbn/core-security-server';

import { defineListServerlessProjectsRoute } from './list_projects';
import type { CloudStart } from '@kbn/cloud-plugin/server';

const EPHEMERAL_TOKEN = 'essu_ephemeral_token';
const CLIENT_AUTHENTICATION = 'Assertion signed-jwt';
const CLOUD_BASE_URL = 'https://cloud.elastic.co';

describe('List serverless projects route', () => {
  const fetchMock = jest.spyOn(global, 'fetch');

  beforeEach(() => {
    fetchMock.mockReset();
  });

  afterAll(() => {
    fetchMock.mockRestore();
  });

  function setup(
    start: {
      cloud: CloudStart;
      getEphemeralToken?: jest.Mock | null;
    } = {
      cloud: {
        baseUrl: CLOUD_BASE_URL,
        isCloudEnabled: true,
        isInTrial: () => false,
        trialDaysLeft: () => undefined,
      },
      getEphemeralToken: jest.fn().mockResolvedValue({
        status: 'present',
        token: EPHEMERAL_TOKEN,
        clientAuthentication: CLIENT_AUTHENTICATION,
      }),
    }
  ) {
    const router = { get: jest.fn() } as unknown as jest.Mocked<IRouter>;
    const logger = loggingSystemMock.create().get();
    const getStartServices = jest.fn().mockResolvedValue([
      {
        security: {
          authc: {
            uiam:
              start.getEphemeralToken === null ? null : { getEphemeralToken: start.getEphemeralToken },
          },
        },
      },
      { cloud: start.cloud },
      {},
    ]);

    defineListServerlessProjectsRoute({
      router,
      logger,
      getStartServices,
    });

    const [routeConfig, handler] = router.get.mock.calls.find(
      ([{ path }]) => path === '/internal/serverless/projects'
    )!;

    return {
      logger,
      routeConfig: routeConfig as RouteConfig<any, any, any, 'get'>,
      routeHandler: handler as RequestHandler<any, any, any, any>,
      getEphemeralToken: start.getEphemeralToken as jest.Mock,
    };
  }

  function project(type: string, id: string) {
    return {
      items: [
        {
          id,
          name: `${type} project`,
          alias: `${type}-alias`,
          region_id: 'aws-us-east-1',
          cloud_id: 'cloud-id',
        },
      ],
    };
  }

  it('registers an internal route for the logged-in user', () => {
    const { routeConfig } = setup();

    expect(routeConfig.path).toBe('/internal/serverless/projects');
    expect(routeConfig.options?.access).toBe('internal');
    expect(routeConfig.security?.authz).toEqual({
      enabled: false,
      reason:
        'This route returns only the projects the project API associates with the logged-in user ephemeral token',
    });
  });

  it('rejects a request when the cloud base URL is missing', async () => {
    const { routeHandler } = setup({
      cloud: {
        isCloudEnabled: true,
        isInTrial: () => false,
        trialDaysLeft: () => undefined,
      },
      getEphemeralToken: jest.fn(),
    });

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({ message: 'Cloud base URL is not configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a request when UIAM is not available', async () => {
    const { routeHandler } = setup({
      cloud: {
        baseUrl: CLOUD_BASE_URL,
        isCloudEnabled: true,
        isInTrial: () => false,
        trialDaysLeft: () => undefined,
      },
      getEphemeralToken: null,
    });

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({ message: 'UIAM is not available' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a request with no session', async () => {
    const { routeHandler, getEphemeralToken } = setup();
    getEphemeralToken.mockResolvedValue({ status: 'unauthenticated' });

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(401);
    expect(response.payload).toEqual({ message: 'A user session is required' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 401 when UIAM rejects the session during minting', async () => {
    const { routeHandler, logger, getEphemeralToken } = setup();
    getEphemeralToken.mockRejectedValue(Boom.unauthorized('session essu_secret was rejected'));

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(401);
    expect(response.payload).toEqual({ message: 'UIAM rejected the session' });
    expect(JSON.stringify(response.payload)).not.toContain('essu_secret');
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('essu_secret');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 502 when minting the ephemeral token fails', async () => {
    const { routeHandler, logger, getEphemeralToken } = setup();
    getEphemeralToken.mockRejectedValue(new Error('mint failed for essu_secret'));

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(502);
    expect(response.payload.message).toBe('Failed to mint an ephemeral token');
    expect(JSON.stringify(response.payload)).not.toContain('essu_secret');
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('essu_secret');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a session that has no UIAM access token', async () => {
    const { routeHandler, getEphemeralToken } = setup();
    getEphemeralToken.mockResolvedValue({ status: 'missing' });

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({ message: 'The current session has no UIAM access token' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists every project type with the ephemeral token and Kibana provenance assertion', async () => {
    const { routeHandler } = setup();
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      const type = url.split('/').pop();
      return new Response(JSON.stringify(project(type ?? 'unknown', `${type}-id`)), {
        status: 200,
      });
    });

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.payload).toEqual({
      projects: [
        {
          type: 'elasticsearch',
          id: 'elasticsearch-id',
          name: 'elasticsearch project',
          alias: 'elasticsearch-alias',
          region_id: 'aws-us-east-1',
        },
        {
          type: 'observability',
          id: 'observability-id',
          name: 'observability project',
          alias: 'observability-alias',
          region_id: 'aws-us-east-1',
        },
        {
          type: 'security',
          id: 'security-id',
          name: 'security project',
          alias: 'security-alias',
          region_id: 'aws-us-east-1',
        },
        {
          type: 'vectordb',
          id: 'vectordb-id',
          name: 'vectordb project',
          alias: 'vectordb-alias',
          region_id: 'aws-us-east-1',
        },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      `${CLOUD_BASE_URL}/api/v1/serverless/projects/elasticsearch`,
      `${CLOUD_BASE_URL}/api/v1/serverless/projects/observability`,
      `${CLOUD_BASE_URL}/api/v1/serverless/projects/security`,
      `${CLOUD_BASE_URL}/api/v1/serverless/projects/vectordb`,
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toEqual(
        expect.objectContaining({
          method: 'GET',
          headers: {
            Authorization: `Bearer ${EPHEMERAL_TOKEN}`,
            Accept: 'application/json',
            [ES_CLIENT_AUTHENTICATION_HEADER]: CLIENT_AUTHENTICATION,
          },
        })
      );
    }

    const sentHeaders = fetchMock.mock.calls.map(([, init]) => (init as RequestInit).headers);
    expect(JSON.stringify(sentHeaders)).not.toContain('cookie');
    expect(JSON.stringify(sentHeaders)).not.toContain('shared-secret');
  });

  it('aborts a project list body that is still unread when the deadline expires', async () => {
    jest.useFakeTimers();
    try {
      const { routeHandler } = setup();
      fetchMock.mockImplementation(async (_input, init) => {
        const signal = (init as RequestInit).signal!;
        return {
          ok: true,
          status: 200,
          json: () =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                reject(new Error('aborted'));
              });
            }),
        } as unknown as Response;
      });

      const pending = routeHandler(
        {} as any,
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );
      await jest.advanceTimersByTimeAsync(30_000);
      const response = await pending;

      expect(response.status).toBe(502);
      expect(response.payload.message).toContain('Project API list for');
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not include the ephemeral token when the project API rejects it', async () => {
    const { routeHandler, logger } = setup();
    const cancel = jest.fn().mockResolvedValue(undefined);
    fetchMock.mockResolvedValue({
      status: 401,
      ok: false,
      body: { cancel },
    } as unknown as Response);

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(401);
    expect(JSON.stringify(response.payload)).not.toContain(EPHEMERAL_TOKEN);
    expect(JSON.stringify(response.payload)).not.toContain(CLIENT_AUTHENTICATION);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(EPHEMERAL_TOKEN);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(CLIENT_AUTHENTICATION);
    expect(cancel).toHaveBeenCalled();
  });
});
