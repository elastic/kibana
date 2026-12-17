/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type http from 'http';
import type {
  RequestHandlerContext,
  KibanaRequest,
  KibanaResponseFactory,
  IKibanaResponse,
  IRouter,
} from '@kbn/core/server';
import type { ProxyArgs } from './simulator';
import { Simulator } from './simulator';

export const tinesStory1 = { name: 'story 1', id: 1, team: 'team', published: true };
export const tinesStory2 = { name: 'story 2', id: 2, team: 'team', published: true };

export const tinesAgentWebhook = {
  name: 'agent 1',
  id: 1,
  story_id: 1,
  options: { secret: 'secret', path: 'path' },
  type: 'Agents::WebhookAgent',
};
export const tinesAgentNotWebhook = {
  name: 'agent 2',
  id: 2,
  story_id: 1,
  options: { url: 'url' },
  type: 'Agents::HttpRequest',
};

export const tinesStoriesResponse = {
  stories: [tinesStory1, tinesStory2],
  meta: {
    pages: 1,
  },
};

export const tinesAgentsResponse = {
  agents: [tinesAgentWebhook, tinesAgentNotWebhook],
  meta: {
    pages: 1,
  },
};

export const tinesActionsResponse = structuredClone(tinesAgentWebhook);

export const tinesWebhookSuccessResponse = {
  status: 'ok',
};

export const tinesFailedResponse = {
  result: 'error',
  errors: {
    message: 'failed',
  },
  took: 0.107,
  requestId: '43a29c5c-3dbf-4fa4-9c26-f4f71023e120',
};

export class TinesSimulator extends Simulator {
  private readonly returnError: boolean;

  constructor({ returnError = false, proxy }: { returnError?: boolean; proxy?: ProxyArgs }) {
    super(proxy);

    this.returnError = returnError;
  }

  public async handler(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    data: Record<string, unknown>
  ) {
    if (this.returnError) {
      return TinesSimulator.sendErrorResponse(response);
    }
    return TinesSimulator.sendResponse(request, response);
  }

  private static sendResponse(request: http.IncomingMessage, response: http.ServerResponse) {
    response.statusCode = 202;
    response.setHeader('Content-Type', 'application/json');
    let body;
    if (request.url?.match('/stories')) {
      body = tinesStoriesResponse;
    } else if (request.url?.match('/agents')) {
      body = tinesAgentsResponse;
    } else if (request.url?.match('/webhook')) {
      body = tinesWebhookSuccessResponse;
    } else if (request.url?.match('/actions/1')) {
      body = tinesActionsResponse;
    }
    response.end(JSON.stringify(body, null, 4));
  }

  private static sendErrorResponse(response: http.ServerResponse) {
    response.statusCode = 422;
    response.setHeader('Content-Type', 'application/json;charset=UTF-8');
    response.end(JSON.stringify(tinesFailedResponse, null, 4));
  }
}

export function initPlugin(router: IRouter, path: string) {
  router.get(
    {
      path: `${path}/api/v1/stories`,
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
      return res.ok({ body: tinesStoriesResponse });
    }
  );

  router.get(
    {
      path: `${path}/api/v1/actions/1`,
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
      return res.ok({ body: tinesActionsResponse });
    }
  );

  router.get(
    {
      path: `${path}/api/v1/agents`,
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
      return res.ok({ body: tinesAgentsResponse });
    }
  );

  router.post(
    {
      path: `${path}/webhook/path/secret`,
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
      return res.ok({ body: tinesWebhookSuccessResponse });
    }
  );
}
