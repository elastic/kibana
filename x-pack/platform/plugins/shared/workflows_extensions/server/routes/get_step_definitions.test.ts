/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { z } from '@kbn/zod/v4';
import { registerGetStepDefinitionsRoute } from './get_step_definitions';
import { ServerStepRegistry } from '../step_registry';
import type { ServerStepDefinition } from '../step_registry/types';

describe('registerGetStepDefinitionsRoute', () => {
  const router = httpServiceMock.createRouter();
  const logger = loggerMock.create();
  const registry = new ServerStepRegistry(loggerMock.create());

  beforeEach(() => {
    router.get.mockClear();
  });

  it('registers a GET route at the expected path with internal access and authz disabled', () => {
    registerGetStepDefinitionsRoute(router, registry, logger);

    expect(router.get).toHaveBeenCalledTimes(1);
    const [routeConfig] = router.get.mock.calls[0];
    expect(routeConfig.path).toBe('/internal/workflows_extensions/step_definitions');
    expect(routeConfig.options?.access).toBe('internal');
    expect(routeConfig.security?.authz).toHaveProperty('enabled', false);
    expect(routeConfig.validate).toBe(false);
  });

  it('returns steps sorted alphabetically with definition hashes', async () => {
    const stepRegistry = new ServerStepRegistry(logger);
    const sharedHandler = async () => ({ output: {} });
    stepRegistry.register({ id: 'z.step', handler: sharedHandler } as any);
    stepRegistry.register({ id: 'a.step', handler: sharedHandler } as any);
    stepRegistry.register({ id: 'm.step', handler: sharedHandler } as any);

    const testRouter = httpServiceMock.createRouter();
    registerGetStepDefinitionsRoute(testRouter, stepRegistry, logger);

    const [, handler] = testRouter.get.mock.calls[0];
    const response = httpServerMock.createResponseFactory();
    await handler({} as any, httpServerMock.createKibanaRequest(), response);

    expect(response.ok).toHaveBeenCalledTimes(1);
    const { body } = response.ok.mock.calls[0][0]!;
    const { steps } = body as { steps: Array<{ id: string; definitionHash: string }> };

    expect(steps.map((s) => s.id)).toEqual(['a.step', 'm.step', 'z.step']);
    // All share the same handler, so hashes must be identical
    expect(steps[0].definitionHash).toBe(steps[1].definitionHash);
    expect(steps[1].definitionHash).toBe(steps[2].definitionHash);
    // Hashes are non-empty hex strings
    expect(steps[0].definitionHash).toMatch(/^[a-f0-9]+$/);
  });

  it('waits for pending async loaders before returning steps', async () => {
    const stepRegistry = new ServerStepRegistry(logger);
    const handler = async () => ({ output: {} });
    stepRegistry.register({ id: 'sync.step', handler } as any);
    stepRegistry.register(
      () =>
        new Promise<ServerStepDefinition>((resolve) => {
          setTimeout(() => resolve({ id: 'async.step', handler } as any), 0);
        })
    );

    const testRouter = httpServiceMock.createRouter();
    registerGetStepDefinitionsRoute(testRouter, stepRegistry, logger);

    const [, routeHandler] = testRouter.get.mock.calls[0];
    const response = httpServerMock.createResponseFactory();
    await routeHandler({} as any, httpServerMock.createKibanaRequest(), response);

    const { body } = response.ok.mock.calls[0][0]!;
    const { steps } = body as { steps: Array<{ id: string }> };
    expect(steps.map(({ id }) => id)).toEqual(['async.step', 'sync.step']);
  });

  it('returns empty steps array when registry is empty', async () => {
    const emptyRegistry = new ServerStepRegistry(logger);
    const testRouter = httpServiceMock.createRouter();
    registerGetStepDefinitionsRoute(testRouter, emptyRegistry, logger);

    const [, handler] = testRouter.get.mock.calls[0];
    const response = httpServerMock.createResponseFactory();
    await handler({} as any, httpServerMock.createKibanaRequest(), response);

    const { body } = response.ok.mock.calls[0][0]!;
    expect((body as { steps: unknown[] }).steps).toEqual([]);
  });

  it('ignores handler implementation when computing the hash', async () => {
    const stepRegistry = new ServerStepRegistry(logger);
    // Same contract (no schemas/metadata), different handler implementations.
    stepRegistry.register({ id: 'a.step', handler: async () => ({ output: 'a' }) } as any);
    stepRegistry.register({ id: 'b.step', handler: async () => ({ output: 'b' }) } as any);

    const testRouter = httpServiceMock.createRouter();
    registerGetStepDefinitionsRoute(testRouter, stepRegistry, logger);

    const [, handler] = testRouter.get.mock.calls[0];
    const response = httpServerMock.createResponseFactory();
    await handler({} as any, httpServerMock.createKibanaRequest(), response);

    const { body } = response.ok.mock.calls[0][0]!;
    const { steps } = body as { steps: Array<{ id: string; definitionHash: string }> };
    expect(steps[0].definitionHash).toBe(steps[1].definitionHash);
  });

  it('produces different hashes when only the schema differs', async () => {
    const sharedHandler = async () => ({ output: {} });
    const stepRegistry = new ServerStepRegistry(logger);
    stepRegistry.register({
      id: 'a.step',
      handler: sharedHandler,
      inputSchema: z.object({ message: z.string() }),
    } as any);
    stepRegistry.register({
      id: 'b.step',
      handler: sharedHandler,
      inputSchema: z.object({ count: z.number() }),
    } as any);

    const testRouter = httpServiceMock.createRouter();
    registerGetStepDefinitionsRoute(testRouter, stepRegistry, logger);

    const [, handler] = testRouter.get.mock.calls[0];
    const response = httpServerMock.createResponseFactory();
    await handler({} as any, httpServerMock.createKibanaRequest(), response);

    const { body } = response.ok.mock.calls[0][0]!;
    const { steps } = body as { steps: Array<{ id: string; definitionHash: string }> };
    expect(steps[0].definitionHash).not.toBe(steps[1].definitionHash);
  });

  it('hashes a step the same whatever form hints its schema carries', async () => {
    const stepRegistry = new ServerStepRegistry(logger);
    const sharedHandler = async () => ({ output: {} });
    stepRegistry.register({
      id: 'a.step',
      handler: sharedHandler,
      inputSchema: z.object({ source: z.unknown() }),
    } as any);
    stepRegistry.register({
      id: 'b.step',
      handler: sharedHandler,
      inputSchema: z.object({
        source: z.unknown().meta({ workflowForm: { language: 'json-liquid', advanced: false } }),
      }),
    } as any);

    const testRouter = httpServiceMock.createRouter();
    registerGetStepDefinitionsRoute(testRouter, stepRegistry, logger);

    const [, handler] = testRouter.get.mock.calls[0];
    const response = httpServerMock.createResponseFactory();
    await handler({} as any, httpServerMock.createKibanaRequest(), response);

    const { body } = response.ok.mock.calls[0][0]!;
    const { steps } = body as { steps: Array<{ id: string; definitionHash: string }> };
    expect(steps[0].definitionHash).toBe(steps[1].definitionHash);
  });

  it('computes a real hash for schemas with parts JSON Schema cannot represent', async () => {
    const stepRegistry = new ServerStepRegistry(logger);
    // Transforms and z.date() are unrepresentable in JSON Schema; they must not break hashing.
    stepRegistry.register({
      id: 'a.step',
      handler: async () => ({ output: 'a' }),
      inputSchema: z.object({ name: z.string().transform((value) => value.trim()) }),
    } as any);
    stepRegistry.register({
      id: 'b.step',
      handler: async () => ({ output: 'b' }),
      inputSchema: z.date(),
    } as any);

    const testRouter = httpServiceMock.createRouter();
    registerGetStepDefinitionsRoute(testRouter, stepRegistry, logger);

    const [, handler] = testRouter.get.mock.calls[0];
    const response = httpServerMock.createResponseFactory();
    await handler({} as any, httpServerMock.createKibanaRequest(), response);

    const { body } = response.ok.mock.calls[0][0]!;
    const { steps } = body as { steps: Array<{ id: string; definitionHash: string }> };
    expect(steps.map(({ definitionHash }) => definitionHash)).toEqual([
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.stringMatching(/^[a-f0-9]{64}$/),
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs an error and returns a fallback hash when hashing fails', async () => {
    const stepRegistry = new ServerStepRegistry(logger);
    // A value that is not a zod schema makes z.toJSONSchema throw even when unrepresentable types are allowed.
    stepRegistry.register({
      id: 'a.step',
      handler: async () => ({ output: 'a' }),
      inputSchema: {},
    } as any);

    const testRouter = httpServiceMock.createRouter();
    registerGetStepDefinitionsRoute(testRouter, stepRegistry, logger);

    const [, handler] = testRouter.get.mock.calls[0];
    const response = httpServerMock.createResponseFactory();
    await handler({} as any, httpServerMock.createKibanaRequest(), response);

    const { body } = response.ok.mock.calls[0][0]!;
    const { steps } = body as { steps: Array<{ id: string; definitionHash: string }> };
    expect(steps[0].definitionHash).toBe('definition-hashing-error');
    expect(logger.error).toHaveBeenCalled();
  });
});
