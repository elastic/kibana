/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import Boom from '@hapi/boom';

import { kibanaResponseFactory } from '@kbn/core/server';
import type { RequestHandler } from '@kbn/core/server';
import type { CustomRequestHandlerMock, ScopedClusterClientMock } from '@kbn/core/server/mocks';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { DeeplyMockedKeys } from '@kbn/utility-types-jest';
import type { ZodType } from '@kbn/zod/v4';

import { defineQueryApiKeysAndAggregationsRoute } from './query';
import type { InternalAuthenticationServiceStart } from '../../authentication';
import { authenticationServiceMock } from '../../authentication/authentication_service.mock';
import { routeDefinitionParamsMock } from '../index.mock';

describe('Query API Keys route', () => {
  let routeHandler: RequestHandler<any, any, any, any>;
  let authc: DeeplyMockedKeys<InternalAuthenticationServiceStart>;
  let esClientMock: ScopedClusterClientMock;
  let mockContext: CustomRequestHandlerMock<unknown>;
  let requestBodySchema: ZodType;

  beforeEach(async () => {
    const mockRouteDefinitionParams = routeDefinitionParamsMock.create();
    authc = authenticationServiceMock.createStart();
    mockRouteDefinitionParams.getAuthenticationService.mockReturnValue(authc);
    defineQueryApiKeysAndAggregationsRoute(mockRouteDefinitionParams);
    const [[{ validate }, handler]] = mockRouteDefinitionParams.router.post.mock.calls;
    routeHandler = handler;
    requestBodySchema = (validate as { body: ZodType }).body;
    mockContext = coreMock.createCustomRequestHandlerContext({
      core: coreMock.createRequestHandlerContext(),
      licensing: licensingMock.createRequestHandlerContext(),
    });

    esClientMock = (await mockContext.core).elasticsearch.client;

    authc.apiKeys.areAPIKeysEnabled.mockResolvedValue(true);
    authc.apiKeys.areCrossClusterAPIKeysEnabled.mockResolvedValue(true);

    esClientMock.asCurrentUser.security.hasPrivileges.mockResponse({
      cluster: {
        manage_security: true,
        read_security: true,
        manage_api_key: true,
        manage_own_api_key: true,
      },
    } as any);

    esClientMock.asCurrentUser.security.queryApiKeys.mockResponse({
      api_keys: [
        { id: '123', invalidated: false },
        { id: '456', invalidated: true },
      ],
    } as any);

    esClientMock.asCurrentUser.transport.request.mockImplementation(async (request) => ({
      aggregationsTotal: 2,
      aggregations: {},
    }));
  });

  describe('request validation', () => {
    it('accepts query DSL keys while rejecting unknown keys in other objects', () => {
      expect(requestBodySchema.parse(undefined)).toEqual({});
      expect(requestBodySchema.parse({ query: { term: { name: 'key' } } })).toEqual({
        query: { term: { name: 'key' } },
      });
      expect(requestBodySchema.safeParse({ unexpected: true }).success).toBe(false);
      expect(
        requestBodySchema.safeParse({ sort: { field: 'name', direction: 'asc', extra: true } })
          .success
      ).toBe(false);
      expect(requestBodySchema.safeParse({ filters: { unexpected: true } }).success).toBe(false);
    });

    it('preserves array limits and safe number validation', () => {
      expect(
        requestBodySchema.safeParse({
          filters: { usernames: Array.from({ length: 101 }, () => 'user') },
        }).success
      ).toBe(false);
      expect(
        requestBodySchema.safeParse({ searchAfter: Array.from({ length: 11 }, () => 'cursor') })
          .success
      ).toBe(false);
      expect(requestBodySchema.safeParse({ size: 9007199254740992 }).success).toBe(false);
      expect(requestBodySchema.safeParse({ searchAfter: [9007199254740992] }).success).toBe(false);
    });

    it('keeps numeric, boolean, object, and array string coercion', () => {
      expect(
        requestBodySchema.parse({
          query: '{"term":{"name":"key"}}',
          size: '25',
          filters: '{"expired":"FALSE","usernames":"[\\"user\\"]"}',
          searchAfter: '[null,"cursor",42]',
        })
      ).toEqual({
        query: { term: { name: 'key' } },
        size: 25,
        filters: { expired: false, usernames: ['user'] },
        searchAfter: [null, 'cursor', 42],
      });
      expect(requestBodySchema.safeParse({ size: null }).success).toBe(false);
      expect(
        requestBodySchema.parse({ sort: { field: 'f'.repeat(257), direction: 'asc' } })
      ).toEqual({ sort: { field: 'f'.repeat(257), direction: 'asc' } });
    });
  });

  it('should return `404` if API keys are disabled', async () => {
    authc.apiKeys.areAPIKeysEnabled.mockResolvedValue(false);

    const response = await routeHandler(
      mockContext,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(404);
    expect(response.payload).toEqual({
      message:
        "API keys are disabled in Elasticsearch. To use API keys enable 'xpack.security.authc.api_key.enabled' setting.",
    });
  });

  it('should forward error from Elasticsearch Query API keys endpoint', async () => {
    const error = Boom.forbidden('test not acceptable message');
    esClientMock.asCurrentUser.security.queryApiKeys.mockResponseImplementation(() => {
      throw error;
    });

    const response = await routeHandler(
      mockContext,
      httpServerMock.createKibanaRequest(),
      kibanaResponseFactory
    );

    expect(response.status).toBe(403);
    expect(response.payload).toEqual(error);
  });

  describe('when user has `manage_security` permission', () => {
    beforeEach(() => {
      esClientMock.asCurrentUser.security.hasPrivileges.mockResponse({
        cluster: {
          manage_security: true,
          read_security: true,
          manage_api_key: true,
          manage_own_api_key: true,
        },
      } as any);
    });

    it('should calculate user privileges correctly', async () => {
      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );

      expect(response.payload).toEqual(
        expect.objectContaining({
          canManageCrossClusterApiKeys: true,
          canManageApiKeys: true,
          canManageOwnApiKeys: true,
        })
      );
    });

    it('should disable `canManageCrossClusterApiKeys` when not supported by Elasticsearch', async () => {
      authc.apiKeys.areCrossClusterAPIKeysEnabled.mockResolvedValue(false);

      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );

      expect(response.payload).toEqual(
        expect.objectContaining({
          canManageCrossClusterApiKeys: false,
          canManageApiKeys: true,
          canManageOwnApiKeys: true,
        })
      );
    });
  });

  describe('when user has `manage_api_key` permission', () => {
    beforeEach(() => {
      esClientMock.asCurrentUser.security.hasPrivileges.mockResponse({
        cluster: {
          manage_security: false,
          read_security: false,
          manage_api_key: true,
          manage_own_api_key: true,
        },
      } as any);
    });

    it('should calculate user privileges correctly ', async () => {
      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );

      expect(response.payload).toEqual(
        expect.objectContaining({
          canManageCrossClusterApiKeys: false,
          canManageApiKeys: true,
          canManageOwnApiKeys: true,
        })
      );
    });
  });

  describe('when user has `read_security` permission', () => {
    beforeEach(() => {
      esClientMock.asCurrentUser.security.hasPrivileges.mockResponse({
        cluster: {
          manage_security: false,
          read_security: true,
          manage_api_key: false,
          manage_own_api_key: false,
        },
      } as any);
    });

    it('should calculate user privileges correctly ', async () => {
      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );

      expect(response.payload).toEqual(
        expect.objectContaining({
          canManageCrossClusterApiKeys: false,
          canManageApiKeys: false,
          canManageOwnApiKeys: false,
        })
      );
    });
  });

  describe('when user has `manage_own_api_key` permission', () => {
    beforeEach(() => {
      esClientMock.asCurrentUser.security.hasPrivileges.mockResponse({
        cluster: {
          manage_security: false,
          read_security: false,
          manage_api_key: false,
          manage_own_api_key: true,
        },
      } as any);
    });

    it('should calculate user privileges correctly ', async () => {
      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );

      expect(response.payload).toEqual(
        expect.objectContaining({
          canManageCrossClusterApiKeys: false,
          canManageApiKeys: false,
          canManageOwnApiKeys: true,
        })
      );
    });
  });

  describe('validate API Key names', () => {
    it('should substitute an empty string for keys with `null` names', async () => {
      esClientMock.asCurrentUser.security.queryApiKeys.mockRestore();
      esClientMock.asCurrentUser.security.queryApiKeys.mockResponse({
        api_keys: [
          { id: 'with_name', name: 'foo', invalidated: false },
          { id: 'undefined_name', invalidated: false },
          { id: 'null_name', name: null, invalidated: false },
        ],
      } as any);

      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest(),
        kibanaResponseFactory
      );

      expect(response.status).toBe(200);
      expect(response.payload.apiKeys).toEqual([
        {
          id: 'with_name',
          name: 'foo',
          invalidated: false,
        },
        {
          id: 'undefined_name',
          name: 'undefined_name',
          invalidated: false,
        },
        {
          id: 'null_name',
          name: 'null_name',
          invalidated: false,
        },
      ]);
    });
  });

  describe('cursor-based pagination with searchAfter', () => {
    it('should pass searchAfter to Elasticsearch when provided', async () => {
      esClientMock.asCurrentUser.security.queryApiKeys.mockRestore();
      esClientMock.asCurrentUser.security.queryApiKeys.mockResponse({
        api_keys: [{ id: '789', name: 'test-key', invalidated: false, _sort: [1234567890, '789'] }],
        total: 100,
      } as any);

      const searchAfterCursor = [1234567800, '456'];

      await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest({
          body: {
            searchAfter: searchAfterCursor,
            size: 25,
            sort: { field: 'creation', direction: 'desc' },
          },
        }),
        kibanaResponseFactory
      );

      // Verify that search_after was passed to Elasticsearch
      expect(esClientMock.asCurrentUser.security.queryApiKeys).toHaveBeenCalledWith(
        expect.objectContaining({
          search_after: searchAfterCursor,
        })
      );
    });

    it('should return searchAfter cursor from last API key _sort field', async () => {
      const expectedSortValues = [1234567890, 'last-key-id'];

      esClientMock.asCurrentUser.security.queryApiKeys.mockRestore();
      esClientMock.asCurrentUser.security.queryApiKeys.mockResponse({
        api_keys: [
          { id: 'first', name: 'first-key', invalidated: false, _sort: [1234567800, 'first'] },
          { id: 'last', name: 'last-key', invalidated: false, _sort: expectedSortValues },
        ],
        total: 100,
      } as any);

      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest({
          body: {
            size: 25,
            sort: { field: 'creation', direction: 'desc' },
          },
        }),
        kibanaResponseFactory
      );

      expect(response.status).toBe(200);
      expect(response.payload.searchAfter).toEqual(expectedSortValues);
    });

    it.each([
      ['creation', [{ creation: { order: 'desc' } }, { name: { order: 'asc' } }]],
      ['name', [{ name: { order: 'desc' } }, { creation: { order: 'asc' } }]],
      [
        'username',
        [
          { username: { order: 'desc' } },
          { name: { order: 'asc' } },
          { creation: { order: 'asc' } },
        ],
      ],
    ])(
      'should tie-break a `%s` sort on stable fields, never on index order',
      async (field, expectedSort) => {
        esClientMock.asCurrentUser.security.queryApiKeys.mockRestore();
        esClientMock.asCurrentUser.security.queryApiKeys.mockResponse({
          api_keys: [],
          total: 0,
        } as any);

        await routeHandler(
          mockContext,
          httpServerMock.createKibanaRequest({
            body: {
              size: 25,
              sort: { field, direction: 'desc' },
            },
          }),
          kibanaResponseFactory
        );

        expect(esClientMock.asCurrentUser.security.queryApiKeys).toHaveBeenCalledWith(
          expect.objectContaining({ sort: expectedSort })
        );
      }
    );

    it('should return undefined searchAfter when there are no API keys', async () => {
      esClientMock.asCurrentUser.security.queryApiKeys.mockRestore();
      esClientMock.asCurrentUser.security.queryApiKeys.mockResponse({
        api_keys: [],
        total: 0,
      } as any);

      const response = await routeHandler(
        mockContext,
        httpServerMock.createKibanaRequest({
          body: {
            size: 25,
            sort: { field: 'creation', direction: 'desc' },
          },
        }),
        kibanaResponseFactory
      );

      expect(response.status).toBe(200);
      expect(response.payload.searchAfter).toBeUndefined();
    });
  });
});
