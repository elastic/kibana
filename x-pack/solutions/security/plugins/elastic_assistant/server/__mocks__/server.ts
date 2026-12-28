/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { httpServiceMock } from '@kbn/core/server/mocks';
import { getRequestValidation } from '@kbn/core-http-server';
import type {
  RequestHandler,
  RouteConfig,
  KibanaRequest,
  RequestHandlerContext,
} from '@kbn/core/server';

import { requestMock } from './request';
import { responseMock as responseFactoryMock } from './response';
import { requestContextMock } from './request_context';
import { responseAdapter } from './test_adapters';
import type { RegisteredVersionedRoute } from '@kbn/core-http-router-server-internal/mocks';

interface Route {
  validate: RouteConfig<
    unknown,
    unknown,
    unknown,
    'get' | 'post' | 'delete' | 'patch' | 'put'
  >['validate'];
  handler: RequestHandler;
}

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

const getClassicRoute = (routerMock: MockServer['router']): Route | undefined => {
  const method = HTTP_METHODS.find((m) => routerMock[m].mock.calls.length > 0);
  if (!method) {
    return undefined;
  }

  const [config, handler] = routerMock[method].mock.calls[0];
  return { validate: config.validate, handler };
};

const getVersionedRoute = (router: MockServer['router']): Route => {
  const method = HTTP_METHODS.find((m) => router.versioned[m].mock.calls.length > 0);
  if (!method) {
    throw new Error('No route registered!');
  }
  const config = router.versioned[method].mock.calls[0][0];
  const routePath = config.path;

  const route: RegisteredVersionedRoute = router.versioned.getRoute(method, routePath);
  const firstVersion = Object.values(route.versions)[0];

  const validation = firstVersion.config.validate
    ? typeof firstVersion.config.validate === 'function'
      ? firstVersion.config.validate().request
      : firstVersion.config.validate.request
    : undefined;

  return {
    validate: validation ?? false,
    handler: firstVersion.handler,
  };
};

const buildResultMock = () => ({ ok: jest.fn((x) => x), badRequest: jest.fn((x) => x) });

const normalizeHeaders = (headers: unknown): Record<string, string> | undefined => {
  if (headers == null) return undefined;

  // WHATWG Headers (e.g. from fetch/undici in Node) are not assignable to Kibana's expected plain record.
  if (
    typeof headers === 'object' &&
    typeof (headers as { entries?: unknown }).entries === 'function'
  ) {
    return Object.fromEntries(
      Array.from((headers as { entries: () => IterableIterator<[string, string]> }).entries()).map(
        ([k, v]) => [k, String(v)]
      )
    );
  }

  if (typeof headers === 'object') {
    return Object.entries(headers as Record<string, unknown>).reduce<Record<string, string>>(
      (acc, [k, v]) => {
        if (typeof v === 'string') {
          acc[k] = v;
        } else if (Array.isArray(v)) {
          acc[k] = v.map(String).join(', ');
        } else if (v != null) {
          acc[k] = String(v);
        }
        return acc;
      },
      {}
    );
  }

  return undefined;
};

class MockServer {
  constructor(
    public readonly router = httpServiceMock.createRouter(),
    private responseMock = responseFactoryMock.create(),
    private contextMock = requestContextMock.convertContext(requestContextMock.create()),
    private resultMock = buildResultMock()
  ) {}

  public validate(request: KibanaRequest) {
    this.validateRequest(request);
    return this.resultMock;
  }

  public async inject(request: KibanaRequest, context: RequestHandlerContext = this.contextMock) {
    const validatedRequest = this.validateRequest(request);
    const [rejection] = this.resultMock.badRequest.mock.calls;
    if (rejection) {
      throw new Error(`Request was rejected with message: '${rejection}'`);
    }

    await this.getRoute().handler(context, validatedRequest, this.responseMock);
    return responseAdapter(this.responseMock);
  }

  private getRoute(): Route {
    return getClassicRoute(this.router) ?? getVersionedRoute(this.router);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private maybeValidate(part: any, validator?: any): any {
    return typeof validator === 'function' ? validator(part, this.resultMock) : part;
  }

  private validateRequest(request: KibanaRequest): KibanaRequest {
    const route = this.getRoute();
    if (!route.validate) {
      return request;
    }

    const validations = getRequestValidation(route.validate);

    const validatedRequest = requestMock.create({
      path: request.route.path,
      method: request.route.method,
      headers: normalizeHeaders(request.headers),
      body: this.maybeValidate(request.body, validations.body),
      query: this.maybeValidate(request.query, validations.query),
      params: this.maybeValidate(request.params, validations.params),
    });

    return validatedRequest;
  }
}

const createMockServer = () => new MockServer();

export const serverMock = {
  create: createMockServer,
};
