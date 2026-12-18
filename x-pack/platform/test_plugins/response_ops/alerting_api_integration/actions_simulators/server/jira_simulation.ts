/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  RequestHandlerContext,
  KibanaRequest,
  KibanaResponseFactory,
  IKibanaResponse,
  IRouter,
} from '@kbn/core/server';

const expectedHeaders = {
  secret: 'secretValue',
  config: 'configValue',
};

export function initPlugin(router: IRouter, path: string) {
  router.post(
    {
      path: `${path}/rest/api/2/issue`,
      // Stands in for a third party service, so Kibana's connector reaches it the way it
      // reaches the real one, without an internal origin header. Undeclared access is
      // internal, which `server.restrictInternalApis` rejects with a 400.
      options: { access: 'public' },
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
        authc: {
          enabled: false,
          reason:
            'This route simulates an external service endpoint and does not require authentication.',
        },
      },
      validate: {},
    },
    async function (
      context: RequestHandlerContext,
      req: KibanaRequest<any, any, any, any>,
      res: KibanaResponseFactory
    ): Promise<IKibanaResponse<any>> {
      // only validate headers if they are defined:
      const headers = req.headers;

      if (headers.secret || headers.config) {
        const match = Object.entries(expectedHeaders).every(
          ([key, expectedValue]) => headers[key] === expectedValue
        );

        if (!match) {
          return jsonResponse(res, 400, {
            error: 'Headers do not match',
          });
        }
      }

      return jsonResponse(res, 200, {
        id: '123',
        key: 'CK-1',
      });
    }
  );

  router.put(
    {
      path: `${path}/rest/api/2/issue/{id}`,
      options: { access: 'public' },
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
        authc: {
          enabled: false,
          reason:
            'This route simulates an external service endpoint and does not require authentication.',
        },
      },
      validate: {},
    },
    async function (
      context: RequestHandlerContext,
      req: KibanaRequest<any, any, any, any>,
      res: KibanaResponseFactory
    ): Promise<IKibanaResponse<any>> {
      return jsonResponse(res, 204, {});
    }
  );

  router.get(
    {
      path: `${path}/rest/api/2/issue/{id}`,
      options: { access: 'public' },
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
        authc: {
          enabled: false,
          reason:
            'This route simulates an external service endpoint and does not require authentication.',
        },
      },
      validate: {},
    },
    async function (
      context: RequestHandlerContext,
      req: KibanaRequest<any, any, any, any>,
      res: KibanaResponseFactory
    ): Promise<IKibanaResponse<any>> {
      return jsonResponse(res, 200, {
        id: '123',
        key: 'CK-1',
        fields: {
          created: '2020-04-27T14:17:45.490Z',
          updated: '2020-04-27T14:17:45.490Z',
          summary: 'title',
          description: 'description',
        },
      });
    }
  );

  router.post(
    {
      path: `${path}/rest/api/2/issue/{id}/comment`,
      options: { access: 'public' },
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
        authc: {
          enabled: false,
          reason:
            'This route simulates an external service endpoint and does not require authentication.',
        },
      },
      validate: {},
    },
    async function (
      context: RequestHandlerContext,
      req: KibanaRequest<any, any, any, any>,
      res: KibanaResponseFactory
    ): Promise<IKibanaResponse<any>> {
      return jsonResponse(res, 200, {
        id: '123',
        created: '2020-04-27T14:17:45.490Z',
        updated: '2020-04-27T14:17:45.490Z',
      });
    }
  );

  router.get(
    {
      path: `${path}/rest/api/2/issue/createmeta/{projectId}/issuetypes`,
      options: { access: 'public' },
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
        authc: {
          enabled: false,
          reason:
            'This route simulates an external service endpoint and does not require authentication.',
        },
      },
      validate: {},
    },
    async function (
      context: RequestHandlerContext,
      req: KibanaRequest<any, any, any, any>,
      res: KibanaResponseFactory
    ): Promise<IKibanaResponse<any>> {
      return jsonResponse(res, 200, {
        issueTypes: [
          {
            id: '10006',
            name: 'Task',
          },
          {
            id: '10007',
            name: 'Sub-task',
          },
        ],
      });
    }
  );
}

function jsonResponse(
  res: KibanaResponseFactory,
  code: number,
  object: Record<string, unknown> = {}
) {
  return res.custom<Record<string, unknown>>({ body: object, statusCode: code });
}
