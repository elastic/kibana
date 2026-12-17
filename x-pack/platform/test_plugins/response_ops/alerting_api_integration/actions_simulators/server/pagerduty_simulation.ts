/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type {
  RequestHandlerContext,
  KibanaRequest,
  KibanaResponseFactory,
  IKibanaResponse,
  IRouter,
} from '@kbn/core/server';

export function initPlugin(router: IRouter, path: string) {
  router.post(
    {
      path,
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
      validate: {
        body: schema.object(
          {
            dedup_key: schema.maybe(schema.string()),
            payload: schema.object(
              {
                summary: schema.string(),
              },
              {
                unknowns: 'allow',
              }
            ),
          },
          {
            unknowns: 'allow',
          }
        ),
      },
    },
    // Pagerduty simulator: create an action pointing here, and you can get
    // different responses based on the message posted. See the README.md for
    // more info.
    async function (
      context: RequestHandlerContext,
      req: KibanaRequest<any, any, any, any>,
      res: KibanaResponseFactory
    ): Promise<IKibanaResponse<any>> {
      const { body } = req;
      const summary = body?.payload?.summary;

      switch (summary) {
        case 'respond-with-429':
          return jsonErrorResponse(res, 429, new Error(summary));
        case 'respond-with-502':
          return jsonErrorResponse(res, 502, new Error(summary));
        case 'respond-with-418':
          return jsonErrorResponse(res, 418, new Error(summary));
      }

      return jsonResponse(res, 202, {
        status: 'success',
        message: 'Event processed',
        ...(body?.dedup_key ? { dedup_key: body?.dedup_key } : {}),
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

function jsonErrorResponse(res: KibanaResponseFactory, code: number, object: Error) {
  return res.custom<Error>({ body: object, statusCode: code });
}
