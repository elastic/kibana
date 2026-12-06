/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import type { ZodType } from '@kbn/zod';

import { defineRoleMappingPostRoutes } from './post';
import { routeDefinitionParamsMock } from '../index.mock';

describe('POST role mappings', () => {
  describe('request validation', () => {
    const getBodySchema = () => {
      const routeParams = routeDefinitionParamsMock.create();
      defineRoleMappingPostRoutes(routeParams);
      const [[{ validate }]] = routeParams.router.post.mock.calls;
      return (validate as { body: ZodType }).body;
    };

    it('applies defaults and preserves arbitrary Elasticsearch rules and metadata', () => {
      const body = getBodySchema();
      expect(body.parse({ enabled: 'TRUE' })).toEqual({
        enabled: true,
        roles: [],
        role_templates: [],
        rules: {},
        metadata: {},
      });
      const input = {
        enabled: false,
        rules: { all: [{ field: { username: 'test' } }] },
        metadata: { arbitrary: { value: 1 } },
        role_templates: [{ template: null, format: 'json' }],
      };
      expect(body.parse(input)).toEqual({ ...input, roles: [] });
    });

    it('rejects invalid fields, unknown keys, and arrays over the existing limit', () => {
      const body = getBodySchema();
      expect(body.safeParse({ enabled: true, extra: true }).success).toBe(false);
      expect(body.safeParse({ enabled: true, role_templates: [{}] }).success).toBe(false);
      expect(
        body.safeParse({ enabled: true, role_templates: [{ template: {}, extra: 1 }] }).success
      ).toBe(false);
      expect(
        body.safeParse({ enabled: true, role_templates: [{ template: {}, format: 'yaml' }] })
          .success
      ).toBe(false);
      expect(body.safeParse({ enabled: true, roles: Array(101).fill('role') }).success).toBe(false);
      expect(
        body.safeParse({ enabled: true, role_templates: Array(101).fill({ template: {} }) }).success
      ).toBe(false);
      expect(body.safeParse({ enabled: 'yes' }).success).toBe(false);
    });
  });

  it('allows a role mapping to be created', async () => {
    const mockRouteDefinitionParams = routeDefinitionParamsMock.create();
    const mockContext = {
      core: coreMock.createRequestHandlerContext(),
      licensing: { license: { check: jest.fn().mockReturnValue({ state: 'valid' }) } } as any,
    };
    mockContext.core.elasticsearch.client.asCurrentUser.security.putRoleMapping.mockResponse({
      created: true,
    } as any);

    defineRoleMappingPostRoutes(mockRouteDefinitionParams);

    const [[, handler]] = mockRouteDefinitionParams.router.post.mock.calls;

    const name = 'mapping1';

    const headers = { authorization: 'foo' };
    const mockRequest = httpServerMock.createKibanaRequest({
      method: 'post',
      path: `/internal/security/role_mapping/${name}`,
      params: { name },
      body: {
        enabled: true,
        roles: ['foo', 'bar'],
        rules: {
          field: {
            dn: 'CN=bob,OU=example,O=com',
          },
        },
      },
      headers,
    });

    const response = await handler(
      coreMock.createCustomRequestHandlerContext(mockContext),
      mockRequest,
      kibanaResponseFactory
    );
    expect(response.status).toBe(200);
    expect(response.payload).toEqual({ created: true });

    expect(
      mockContext.core.elasticsearch.client.asCurrentUser.security.putRoleMapping
    ).toHaveBeenCalledWith({
      name,
      body: {
        enabled: true,
        roles: ['foo', 'bar'],
        rules: {
          field: {
            dn: 'CN=bob,OU=example,O=com',
          },
        },
      },
    });
  });

  describe('failure', () => {
    it('returns result of license check', async () => {
      const mockRouteDefinitionParams = routeDefinitionParamsMock.create();
      const mockContext = {
        core: coreMock.createRequestHandlerContext(),
        licensing: {
          license: {
            check: jest.fn().mockReturnValue({
              state: 'invalid',
              message: 'test forbidden message',
            }),
          },
        } as any,
      };

      defineRoleMappingPostRoutes(mockRouteDefinitionParams);

      const [[, handler]] = mockRouteDefinitionParams.router.post.mock.calls;

      const headers = { authorization: 'foo' };
      const mockRequest = httpServerMock.createKibanaRequest({
        method: 'post',
        path: `/internal/security/role_mapping`,
        headers,
      });

      const response = await handler(
        coreMock.createCustomRequestHandlerContext(mockContext),
        mockRequest,
        kibanaResponseFactory
      );
      expect(response.status).toBe(403);
      expect(response.payload).toEqual({ message: 'test forbidden message' });

      expect(
        mockContext.core.elasticsearch.client.asCurrentUser.security.putRoleMapping
      ).not.toHaveBeenCalled();
    });
  });
});
