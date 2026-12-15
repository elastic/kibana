/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestHandler, RouteConfig } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { IRouter } from '@kbn/core-http-server';
import { ES_CLIENT_AUTHENTICATION_HEADER } from '@kbn/core-security-server';

import { defineListServerlessProjectsRoute } from './list_projects';
import type { CloudStart } from '@kbn/cloud-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';

const ACCESS_TOKEN = 'essu_session_token';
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
    start: { cloud: CloudStart; security?: SecurityPluginStart } = {
      cloud: {
        baseUrl: CLOUD_BASE_URL,
        isCloudEnabled: true,
        isInTrial: () => false,
        trialDaysLeft: () => undefined,
      },
      security: {
        authc: {
          getUiamSessionAccessToken: jest.fn().mockResolvedValue({
            status: 'present',
            accessToken: ACCESS_TOKEN,
            clientAuthentication: CLIENT_AUTHENTICATION,
          }),
        },
      } as unknown as SecurityPluginStart,
    }
  ) {
    const router = { get: jest.fn() } as unknown as jest.Mocked<IRouter>;
    const logger = loggingSystemMock.create().get();
    const getStartServices = jest.fn().mockResolvedValue([{}, { cloud: start.cloud }, {}]);
    const getSecurity = jest.fn().mockResolvedValue(start.security);

    defineListServerlessProjectsRoute({
      router,
      logger,
      getStartServices,
      getSecurity,
    });

    const [routeConfig, handler] = router.get.mock.calls.find(
      ([{ path }]) => path === '/internal/serverless/projects'
    )!;

    return {
      logger,
      routeConfig: routeConfig as RouteConfig<any, any, any, 'get'>,
      routeHandler: handler as RequestHandler<any, any, any, any>,
      getUiamSessionAccessToken: start.security!.authc.getUiamSessionAccessToken as jest.Mock,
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
        'This route returns only the projects the project API associates with the logged-in user session token',
    });
  });

  it('rejects a request when the cloud base URL is missing', async () => {
    const { routeHandler } = setup({
      cloud: {
        isCloudEnabled: true,
        isInTrial: () => false,
        trialDaysLeft: () => undefined,
      },
      security: {
        authc: { getUiamSessionAccessToken: jest.fn() },
      } as unknown as SecurityPluginStart,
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

  it('rejects a request with no session', async () => {
    const { routeHandler, getUiamSessionAccessToken } = setup();
    getUiamSessionAccessToken.mockResolvedValue({ status: 'unauthenticated' });

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(401);
    expect(response.payload).toEqual({ message: 'A user session is required' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a session that has no UIAM access token', async () => {
    const { routeHandler, getUiamSessionAccessToken } = setup();
    getUiamSessionAccessToken.mockResolvedValue({ status: 'missing' });

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({ message: 'The current session has no UIAM access token' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists every project type with the session token and Kibana provenance assertion', async () => {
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
            Authorization: `Bearer ${ACCESS_TOKEN}`,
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

  it('does not include the session token when the project API rejects it', async () => {
    const { routeHandler, logger } = setup();
    fetchMock.mockResolvedValue(new Response('', { status: 401 }));

    const response = await routeHandler(
      {} as any,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(401);
    expect(JSON.stringify(response.payload)).not.toContain(ACCESS_TOKEN);
    expect(JSON.stringify(response.payload)).not.toContain(CLIENT_AUTHENTICATION);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(ACCESS_TOKEN);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(CLIENT_AUTHENTICATION);
  });
});
