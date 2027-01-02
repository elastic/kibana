/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import type { RequestHandler, RouteValidatorConfig } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import type { DeeplyMockedKeys } from '@kbn/utility-types-jest';
import { z } from '@kbn/zod';
import type { ZodType } from '@kbn/zod';

import { defineCreateApiKeyRoutes } from './create';
import type { InternalAuthenticationServiceStart } from '../../authentication';
import { authenticationServiceMock } from '../../authentication/authentication_service.mock';
import { routeDefinitionParamsMock } from '../index.mock';

describe('Create API Key route', () => {
  function getMockContext(
    licenseCheckResult: { state: string; message?: string } = { state: 'valid' }
  ) {
    return coreMock.createCustomRequestHandlerContext({
      licensing: { license: { check: jest.fn().mockReturnValue(licenseCheckResult) } },
    });
  }

  let routeHandler: RequestHandler<any, any, any, any>;
  let bodyValidation: ZodType;
  let authc: DeeplyMockedKeys<InternalAuthenticationServiceStart>;
  beforeEach(() => {
    authc = authenticationServiceMock.createStart();
    const mockRouteDefinitionParams = routeDefinitionParamsMock.create();
    mockRouteDefinitionParams.getAuthenticationService.mockReturnValue(authc);

    defineCreateApiKeyRoutes(mockRouteDefinitionParams);

    const [apiKeyRouteConfig, apiKeyRouteHandler] =
      mockRouteDefinitionParams.router.post.mock.calls.find(
        ([{ path }]) => path === '/internal/security/api_key'
      )!;
    routeHandler = apiKeyRouteHandler;
    bodyValidation = (apiKeyRouteConfig.validate as RouteValidatorConfig<{}, {}, {}>)
      .body as ZodType;
  });

  describe('payload validation', () => {
    test('exposes all three variants as a JSON schema union', () => {
      expect(z.toJSONSchema(bodyValidation)).toHaveProperty('anyOf', expect.any(Array));
      expect(z.toJSONSchema(bodyValidation).anyOf).toHaveLength(3);
    });

    test('accepts a REST API key payload', () => {
      expect(() =>
        bodyValidation.parse({
          name: 'my api key',
          expiration: '12d',
          role_descriptors: { role_1: {} },
          metadata: { foo: 'bar' },
        })
      ).not.toThrow();
    });

    test('parses JSON strings from the API key flyout', () => {
      expect(
        bodyValidation.parse({ name: 'my api key', metadata: '{}', role_descriptors: '{}' })
      ).toEqual({ name: 'my api key', metadata: {}, role_descriptors: {} });
    });

    test('accepts a cross-cluster API key payload', () => {
      expect(() =>
        bodyValidation.parse({
          type: 'cross_cluster',
          name: 'my cc api key',
          access: {
            search: [{ names: ['logs*'] }],
            replication: [{ names: ['logs*'] }],
          },
        })
      ).not.toThrow();
    });

    test('parses cross-cluster metadata and access supplied as JSON strings', () => {
      const searchRule = JSON.stringify({ names: '["logs*"]' });
      expect(
        bodyValidation.parse({
          type: 'cross_cluster',
          name: 'my cc api key',
          metadata: '{}',
          access: JSON.stringify({ search: JSON.stringify([searchRule]) }),
        })
      ).toEqual({
        type: 'cross_cluster',
        name: 'my cc api key',
        metadata: {},
        access: { search: [{ names: ['logs*'] }] },
      });
    });

    test('preserves Kibana role descriptors and rejects overlapping spaces', () => {
      const payload = {
        name: 'my api key',
        kibana_role_descriptors: {
          role_1: {
            elasticsearch: {
              indices: [
                {
                  names: ['logs-*'],
                  privileges: ['read'],
                  field_security: { grant: ['message'] },
                },
              ],
            },
            kibana: [{ spaces: ['marketing'], feature: { dashboard: ['read'] } }],
          },
        },
      };
      expect(bodyValidation.parse(payload)).toEqual(payload);
      expect(() =>
        bodyValidation.parse({
          ...payload,
          kibana_role_descriptors: {
            role_1: {
              elasticsearch: {},
              kibana: [
                { spaces: ['marketing'], feature: { dashboard: ['read'] } },
                { spaces: ['marketing'], feature: { dashboard: ['read'] } },
              ],
            },
          },
        })
      ).toThrow();
    });

    test('defaults REST role descriptors and rejects unknown top-level fields', () => {
      expect(bodyValidation.parse({ name: 'my api key' })).toEqual({
        name: 'my api key',
        role_descriptors: {},
      });
      expect(() => bodyValidation.parse({ name: 'my api key', unexpected: true })).toThrow();
    });

    test('accepts empty strings and rejects mixed REST role descriptor variants', () => {
      expect(
        bodyValidation.parse({ name: '', expiration: '', role_descriptors: { '': {} } })
      ).toEqual({ name: '', expiration: '', role_descriptors: { '': {} } });
      expect(() =>
        bodyValidation.parse({
          name: 'my api key',
          role_descriptors: {},
          kibana_role_descriptors: {},
        })
      ).toThrow();
    });

    test('rejects a name longer than 256 characters', () => {
      expect(() => bodyValidation.parse({ name: 'a'.repeat(257), role_descriptors: {} })).toThrow();
    });

    test('rejects an expiration longer than 64 characters', () => {
      expect(() =>
        bodyValidation.parse({
          name: 'my api key',
          expiration: '1'.repeat(65),
          role_descriptors: {},
        })
      ).toThrow();
    });

    test('rejects a role descriptor name longer than 1024 characters', () => {
      expect(() =>
        bodyValidation.parse({
          name: 'my api key',
          role_descriptors: { ['r'.repeat(1025)]: {} },
        })
      ).toThrow();
    });

    test('rejects a cross-cluster index name expression longer than 4096 characters', () => {
      expect(() =>
        bodyValidation.parse({
          type: 'cross_cluster',
          name: 'my cc api key',
          access: { search: [{ names: ['l'.repeat(4097)] }] },
        })
      ).toThrow();
    });
  });

  describe('failure', () => {
    test('returns result of license checker', async () => {
      const mockContext = getMockContext({ state: 'invalid', message: 'test forbidden message' });
      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );

      expect(response.status).toBe(403);
      expect(response.payload).toEqual({ message: 'test forbidden message' });
      expect((await mockContext.licensing).license.check).toHaveBeenCalledWith('security', 'basic');
    });

    test('returns error from cluster client', async () => {
      const error = Boom.notAcceptable('test not acceptable message');
      authc.apiKeys.create.mockRejectedValue(error);

      const response = await routeHandler(
        getMockContext(),
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );

      expect(response.status).toBe(406);
      expect(response.payload).toEqual(error);
    });
  });

  describe('success', () => {
    test('allows an API Key to be created', async () => {
      authc.apiKeys.create.mockResolvedValue({
        api_key: 'abc123',
        id: 'key_id',
        name: 'my api key',
        encoded: 'encoded123',
      });

      const payload = {
        name: 'my api key',
        expires: '12d',
        role_descriptors: {
          role_1: {},
        },
        metadata: {
          foo: 'bar',
        },
      };

      const request = httpServerMock.createKibanaRequest({
        body: {
          ...payload,
        },
      });

      const response = await routeHandler(getMockContext(), request, kibanaResponseFactory);
      expect(authc.apiKeys.create).toHaveBeenCalledWith(request, payload);

      expect(response.status).toBe(200);
      expect(response.payload).toEqual({
        api_key: 'abc123',
        id: 'key_id',
        name: 'my api key',
        encoded: 'encoded123',
      });
    });

    test('returns a message if API Keys are disabled', async () => {
      authc.apiKeys.create.mockResolvedValue(null);

      const payload = {
        name: 'my api key',
        expires: '12d',
        role_descriptors: {
          role_1: {},
        },
      };

      const request = httpServerMock.createKibanaRequest({
        body: {
          ...payload,
        },
      });

      const response = await routeHandler(getMockContext(), request, kibanaResponseFactory);
      expect(authc.apiKeys.create).toHaveBeenCalledWith(request, payload);

      expect(response.status).toBe(400);
      expect(response.payload).toEqual({
        message: 'API Keys are not available',
      });
    });
  });
});
