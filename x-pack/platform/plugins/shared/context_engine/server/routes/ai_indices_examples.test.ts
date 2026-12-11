/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'node:fs';
import { parse } from 'yaml';
import type { Type } from '@kbn/config-schema';
import type { IRouter, RequestHandler, RequestHandlerContext } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import type { AddVersionOpts, VersionedRouteValidation } from '@kbn/core-http-server';
import { loggerMock } from '@kbn/logging-mocks';
import { registerAiIndexRoutes } from './ai_indices';
import { registerRecallRoutes } from './recall';
import { registerSessionEventsRoutes } from './session_events';
import { registerSessionMemoryRoutes } from './session_memory';
import { registerSessionMemoryListRoute } from './session_memory_list';
import type { SessionMemoryClient } from '../session_memory_client/client';
import { ContextEngineDisabledError } from '../session_memory_client/errors';

interface ExampleMediaType {
  content: { 'application/json': { examples: Record<string, { value: unknown }> } };
}

interface CodeSample {
  lang: string;
  source: string;
}

interface ExampleFile {
  requestBody?: ExampleMediaType;
  responses: Record<string, ExampleMediaType>;
  'x-codeSamples'?: CodeSample[];
}

type RouteOpts = AddVersionOpts<unknown, unknown, unknown>;
type RouteHandler = RequestHandler<unknown, unknown, unknown>;

const registered: Array<{ route: string; opts: RouteOpts; handler: RouteHandler }> = [];

const captureMethod =
  (method: string) =>
  ({ path }: { path: string }) => {
    const builder = {
      addVersion: (opts: RouteOpts, handler: RouteHandler) => {
        registered.push({ route: `${method} ${path}`, opts, handler });
        return builder;
      },
    };
    return builder;
  };

const disabledContext = {
  core: Promise.resolve({ uiSettings: { client: { get: async () => false } } }),
} as unknown as RequestHandlerContext;

const routerCapturingRoutes = {
  versioned: {
    get: captureMethod('GET'),
    post: captureMethod('POST'),
    put: captureMethod('PUT'),
    patch: captureMethod('PATCH'),
    delete: captureMethod('DELETE'),
  },
} as unknown as IRouter;

registerAiIndexRoutes({
  router: routerCapturingRoutes,
  logger: loggerMock.create(),
  analyticsService: { reportKiWrite: jest.fn() } as never,
  getAiIndexService: jest.fn(),
  getAiIndexDataReadService: jest.fn(),
  getImprovementsService: jest.fn(),
  aiIndexChanges: { notify: jest.fn() },
  isMemoryEnabled: async () => false,
  getActions: jest.fn(),
  getAgentBuilder: jest.fn(),
  getWorkflowsManagementApi: jest.fn(),
  getDreamingScheduleService: jest.fn(),
  getSpaces: jest.fn(),
});

// The memory write routes learn that Context Engine is off from the session memory client.
const rejectAsDisabled = async () => {
  throw new ContextEngineDisabledError();
};
const disabledSessionMemoryClient = async (): Promise<SessionMemoryClient> => ({
  saveEvents: rejectAsDisabled,
  remember: rejectAsDisabled,
  forget: rejectAsDisabled,
  hasMemories: rejectAsDisabled,
  listMemories: rejectAsDisabled,
  getMemoryWritableAiIndexIds: async () => new Set(),
});

registerSessionEventsRoutes({
  router: routerCapturingRoutes,
  getSessionMemoryClient: disabledSessionMemoryClient,
});

registerSessionMemoryRoutes({
  router: routerCapturingRoutes,
  getSessionMemoryClient: disabledSessionMemoryClient,
});

registerSessionMemoryListRoute({
  router: routerCapturingRoutes,
  getSessionMemoryClient: disabledSessionMemoryClient,
});

registerRecallRoutes({
  router: routerCapturingRoutes,
  logger: loggerMock.create(),
  getRecallClient: async () => {
    throw new ContextEngineDisabledError();
  },
});

const routesWithExamples = registered.flatMap(({ route, opts, handler }) => {
  const examplePath = opts.options?.oasOperationObject?.();
  if (typeof examplePath !== 'string' || opts.validate === false) {
    return [];
  }
  const validation: VersionedRouteValidation<unknown, unknown, unknown> =
    typeof opts.validate === 'function' ? opts.validate() : opts.validate;
  const examples: ExampleFile = parse(fs.readFileSync(examplePath, 'utf8'));
  return [{ route, validation, examples, handler }];
});

const examplesOf = ({ content }: ExampleMediaType) =>
  Object.entries(content['application/json'].examples).map(
    ([name, { value }]) => [name, value] as const
  );

const codeSampleBody = ({ lang, source }: CodeSample) =>
  JSON.parse(
    lang === 'curl'
      ? (/-d '([\s\S]*)'/.exec(source)?.[1] ?? '')
      : source.slice(source.indexOf('\n'))
  );

const codeSampleRequest = ({ lang, source }: CodeSample) => {
  const match =
    lang === 'curl'
      ? /-X (\w+) "\$\{KIBANA_URL\}(\/[^"?]*)/.exec(source)
      : /^(\w+) kbn:(\/[^\s?]*)/.exec(source);
  return match ? `${match[1]} ${match[2]}` : undefined;
};

const routePattern = (route: string) =>
  new RegExp(
    `^${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{[^}]+\\\}/g, '[^/]+')}$`
  );

describe('route examples', () => {
  it('covers every route that links an example file', () => {
    expect(routesWithExamples).toHaveLength(12);
  });

  describe.each(routesWithExamples)('$route', ({ route, validation, examples, handler }) => {
    const responseSchemas = validation.response ?? {};
    const declaredStatuses = Object.keys(responseSchemas).filter((key) => /^\d+$/.test(key));

    it('has an example for exactly the declared response statuses', () => {
      expect(Object.keys(examples.responses).sort()).toEqual(declaredStatuses.sort());
    });

    const notFoundSchema = responseSchemas[404]?.body as (() => Type<unknown>) | undefined;
    if (notFoundSchema) {
      it('returns a 404 matching its schema when the context engine is disabled', async () => {
        const { status, payload } = await handler(
          disabledContext,
          httpServerMock.createKibanaRequest(),
          kibanaResponseFactory
        );

        expect(status).toBe(404);
        expect(() => notFoundSchema().validate(payload)).not.toThrow();
      });
    }

    it.each(
      Object.entries(examples.responses).flatMap(([status, media]) =>
        examplesOf(media).map(([name, value]) => ({ status, name, value }))
      )
    )('response $status example $name matches its schema', ({ status, value }) => {
      const bodySchema = responseSchemas[Number(status)]?.body as () => Type<unknown>;
      expect(() => bodySchema().validate(value)).not.toThrow();
    });

    const requestBodySchema = validation.request?.body as Type<unknown> | undefined;
    if (requestBodySchema && examples.requestBody) {
      it.each(examplesOf(examples.requestBody))(
        'request example %s matches the body schema',
        (_name, value) => {
          expect(() => requestBodySchema.validate(value)).not.toThrow();
        }
      );
    }

    it.each(examples['x-codeSamples'] ?? [])(
      '$lang code sample targets the route method and path',
      (sample) => {
        expect(codeSampleRequest(sample)).toMatch(routePattern(route));
      }
    );

    if (examples.requestBody) {
      const [[, requestExample]] = examplesOf(examples.requestBody);
      it.each(examples['x-codeSamples'] ?? [])(
        '$lang code sample sends the request example',
        (sample) => {
          expect(codeSampleBody(sample)).toEqual(requestExample);
        }
      );
    }
  });
});
