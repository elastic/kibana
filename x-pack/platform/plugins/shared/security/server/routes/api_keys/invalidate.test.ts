/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import type { LicenseCheck } from '@kbn/licensing-types';
import type { ZodType } from '@kbn/zod/v4';

import { defineInvalidateApiKeysRoutes } from './invalidate';
import { routeDefinitionParamsMock } from '../index.mock';

interface TestOptions {
  licenseCheckResult?: LicenseCheck;
  apiResponses?: Array<() => Promise<unknown>>;
  payload?: Record<string, any>;
  asserts: { statusCode: number; result?: Record<string, any>; apiArguments?: unknown[] };
}

describe('Invalidate API keys', () => {
  const postInvalidateTest = (
    description: string,
    { licenseCheckResult = { state: 'valid' }, apiResponses = [], asserts, payload }: TestOptions
  ) => {
    test(description, async () => {
      const mockRouteDefinitionParams = routeDefinitionParamsMock.create();
      const mockCoreContext = coreMock.createRequestHandlerContext();
      const mockLicensingContext = {
        license: { check: jest.fn().mockReturnValue(licenseCheckResult) },
      } as any;
      const mockContext = coreMock.createCustomRequestHandlerContext({
        core: mockCoreContext,
        licensing: mockLicensingContext,
      });

      for (const apiResponse of apiResponses) {
        mockCoreContext.elasticsearch.client.asCurrentUser.security.invalidateApiKey.mockImplementationOnce(
          (async () => ({ body: await apiResponse() })) as any
        );
      }

      defineInvalidateApiKeysRoutes(mockRouteDefinitionParams);
      const [[{ validate }, handler]] = mockRouteDefinitionParams.router.post.mock.calls;

      const headers = { authorization: 'foo' };
      const mockRequest = httpServerMock.createKibanaRequest({
        method: 'post',
        path: '/internal/security/api_key/invalidate',
        body:
          payload !== undefined
            ? ((validate as { body: ZodType }).body.parse(payload) as Record<string, unknown>)
            : undefined,
        headers,
      });

      const response = await handler(mockContext, mockRequest, kibanaResponseFactory);
      expect(response.status).toBe(asserts.statusCode);
      expect(response.payload).toEqual(asserts.result);

      if (Array.isArray(asserts.apiArguments)) {
        for (const apiArguments of asserts.apiArguments) {
          expect(
            mockCoreContext.elasticsearch.client.asCurrentUser.security.invalidateApiKey
          ).toHaveBeenCalledWith(apiArguments);
        }
      }
      expect(mockLicensingContext.license.check).toHaveBeenCalledWith('security', 'basic');
    });
  };

  describe('request validation', () => {
    let requestBodySchema: ZodType;
    beforeEach(() => {
      const mockRouteDefinitionParams = routeDefinitionParamsMock.create();
      defineInvalidateApiKeysRoutes(mockRouteDefinitionParams);

      const [[{ validate }]] = mockRouteDefinitionParams.router.post.mock.calls;
      requestBodySchema = (validate as { body: ZodType }).body;
    });

    test('requires both isAdmin and apiKeys parameters', () => {
      expect(requestBodySchema.safeParse({}).success).toBe(false);
      expect(requestBodySchema.safeParse({ apiKeys: [] }).success).toBe(false);
      expect(requestBodySchema.safeParse({ apiKeys: {}, isAdmin: true }).success).toBe(false);
      expect(
        requestBodySchema.safeParse({
          apiKeys: [{ id: 'some-id', name: 'some-name', unknown: 'some-unknown' }],
          isAdmin: true,
        }).success
      ).toBe(false);
    });

    test('keeps array limits and config-schema coercions', () => {
      expect(
        requestBodySchema.safeParse({
          apiKeys: Array.from({ length: 1001 }, () => ({ id: 'id', name: 'name' })),
          isAdmin: true,
        }).success
      ).toBe(false);
      expect(
        requestBodySchema.parse({
          apiKeys: '[{"id":"id","name":"name"}]',
          isAdmin: 'TRUE',
        })
      ).toEqual({ apiKeys: [{ id: 'id', name: 'name' }], isAdmin: true });
      expect(
        requestBodySchema.parse({
          apiKeys: [{ id: 'i'.repeat(257), name: 'n'.repeat(257) }],
          isAdmin: false,
        })
      ).toEqual({ apiKeys: [{ id: 'i'.repeat(257), name: 'n'.repeat(257) }], isAdmin: false });
    });
  });

  describe('failure', () => {
    postInvalidateTest('returns result of license checker', {
      licenseCheckResult: { state: 'invalid', message: 'test forbidden message' },
      payload: { apiKeys: [{ id: 'si8If24B1bKsmSLTAhJV', name: 'my-api-key' }], isAdmin: true },
      asserts: { statusCode: 403, result: { message: 'test forbidden message' } },
    });

    const error = Boom.notAcceptable('test not acceptable message');
    postInvalidateTest('returns error from cluster client', {
      apiResponses: [
        async () => {
          throw error;
        },
      ],
      payload: {
        apiKeys: [{ id: 'si8If24B1bKsmSLTAhJV', name: 'my-api-key' }],
        isAdmin: true,
      },
      asserts: {
        apiArguments: [{ ids: ['si8If24B1bKsmSLTAhJV'] }],
        statusCode: 200,
        result: {
          itemsInvalidated: [],
          errors: [
            {
              id: 'si8If24B1bKsmSLTAhJV',
              name: 'my-api-key',
              error: Boom.notAcceptable('test not acceptable message'),
            },
          ],
        },
      },
    });
  });

  describe('success', () => {
    postInvalidateTest('invalidates API keys', {
      apiResponses: [async () => null],
      payload: {
        apiKeys: [{ id: 'si8If24B1bKsmSLTAhJV', name: 'my-api-key' }],
        isAdmin: true,
      },
      asserts: {
        apiArguments: [{ ids: ['si8If24B1bKsmSLTAhJV'] }],
        statusCode: 200,
        result: {
          itemsInvalidated: [{ id: 'si8If24B1bKsmSLTAhJV', name: 'my-api-key' }],
          errors: [],
        },
      },
    });

    postInvalidateTest('adds "owner" to body if isAdmin=false', {
      apiResponses: [async () => null],
      payload: {
        apiKeys: [{ id: 'si8If24B1bKsmSLTAhJV', name: 'my-api-key' }],
        isAdmin: false,
      },
      asserts: {
        apiArguments: [{ ids: ['si8If24B1bKsmSLTAhJV'], owner: true }],
        statusCode: 200,
        result: {
          itemsInvalidated: [{ id: 'si8If24B1bKsmSLTAhJV', name: 'my-api-key' }],
          errors: [],
        },
      },
    });

    postInvalidateTest('returns only successful invalidation requests', {
      apiResponses: [
        async () => null,
        async () => {
          throw Boom.notAcceptable('test not acceptable message');
        },
      ],
      payload: {
        apiKeys: [
          { id: 'si8If24B1bKsmSLTAhJV', name: 'my-api-key1' },
          { id: 'ab8If24B1bKsmSLTAhNC', name: 'my-api-key2' },
        ],
        isAdmin: true,
      },
      asserts: {
        apiArguments: [{ ids: ['si8If24B1bKsmSLTAhJV'] }, { ids: ['ab8If24B1bKsmSLTAhNC'] }],
        statusCode: 200,
        result: {
          itemsInvalidated: [{ id: 'si8If24B1bKsmSLTAhJV', name: 'my-api-key1' }],
          errors: [
            {
              id: 'ab8If24B1bKsmSLTAhNC',
              name: 'my-api-key2',
              error: Boom.notAcceptable('test not acceptable message'),
            },
          ],
        },
      },
    });
  });
});
