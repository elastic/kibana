/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import { forbidden } from '@hapi/boom';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createDigitalExperienceServerRoute } from './create_digital_experience_server_route';

const ENDPOINT = 'GET /internal/digital_experience/test';

let logger: ReturnType<typeof loggingSystemMock.createLogger>;

beforeEach(() => {
  logger = loggingSystemMock.createLogger();
});

const createResources = (flagEnabled: boolean, isCrossProjectSearch = false) => {
  const getBooleanValue = jest.fn().mockResolvedValue(flagEnabled);
  const request = { id: 'request' };
  const cpsClient = { id: 'space-routed client' };
  const getCpsScopedClient = jest.fn().mockResolvedValue(cpsClient);
  return {
    getBooleanValue,
    request,
    cpsClient,
    getCpsScopedClient,
    resources: {
      logger,
      request,
      context: {
        core: Promise.resolve({
          featureFlags: { getBooleanValue },
          elasticsearch: { client: { id: 'origin client' } },
        }),
        licensing: Promise.resolve({ id: 'licensing' }),
      },
      isCrossProjectSearch: () => isCrossProjectSearch,
      getCpsScopedClient,
    },
  };
};

const run = (handler: () => Promise<{ ok: boolean }>, flagEnabled = true) => {
  const route = createDigitalExperienceServerRoute({
    endpoint: ENDPOINT,
    options: { access: 'internal' },
    security: { authz: { enabled: false, reason: 'test' } },
    handler,
  });
  const wrapped = route[ENDPOINT].handler as unknown as (resources: unknown) => Promise<unknown>;
  return wrapped(createResources(flagEnabled).resources);
};

describe('createDigitalExperienceServerRoute', () => {
  it('answers 404 without calling the handler when the feature flag is off', async () => {
    const handler = jest.fn().mockResolvedValue({ ok: true });

    await expect(run(handler, false)).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 404 },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('leaves a failure to evaluate the feature flag to the route framework, not as a data failure', async () => {
    const handler = jest.fn().mockResolvedValue({ ok: true });
    const { getBooleanValue, resources } = createResources(true);
    const flagError = new Error('flag provider down');
    getBooleanValue.mockRejectedValue(flagError);
    const route = createDigitalExperienceServerRoute({
      endpoint: ENDPOINT,
      options: { access: 'internal' },
      security: { authz: { enabled: false, reason: 'test' } },
      handler,
    });
    const wrapped = route[ENDPOINT].handler as unknown as (resources: unknown) => Promise<unknown>;

    await expect(wrapped(resources)).rejects.toBe(flagError);
    expect(handler).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('evaluates the feature flag with a false fallback and calls the handler when it is on', async () => {
    const handler = jest.fn().mockResolvedValue({ ok: true });
    const { getBooleanValue, resources } = createResources(true);
    const route = createDigitalExperienceServerRoute({
      endpoint: ENDPOINT,
      options: { access: 'internal' },
      security: { authz: { enabled: false, reason: 'test' } },
      handler,
    });
    const wrapped = route[ENDPOINT].handler as unknown as (resources: unknown) => Promise<unknown>;

    await expect(wrapped(resources)).resolves.toEqual({ ok: true });
    expect(getBooleanValue).toHaveBeenCalledWith('digitalExperience.enabled', false);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('returns what the handler returns', async () => {
    await expect(run(async () => ({ ok: true }))).resolves.toEqual({ ok: true });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs a failure and answers without its details', async () => {
    await expect(
      run(async () => {
        throw new Error('no such index [logs-generic.otel-default]');
      })
    ).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 500 },
      message: 'Could not load the data. Check the Kibana server logs for details.',
    });
    expect(logger.error).toHaveBeenCalledWith(
      `${ENDPOINT} failed: no such index [logs-generic.otel-default]`
    );
  });

  it('rethrows the errors a route chose and aborted requests without logging them', async () => {
    const chosen = forbidden('no access');
    const aborted = new esErrors.RequestAbortedError('aborted');

    await expect(
      run(async () => {
        throw chosen;
      })
    ).rejects.toBe(chosen);
    await expect(
      run(async () => {
        throw aborted;
      })
    ).rejects.toBe(aborted);
    expect(logger.error).not.toHaveBeenCalled();
  });

  describe('cross-project search', () => {
    const wrap = (handler: jest.Mock) => {
      const route = createDigitalExperienceServerRoute({
        endpoint: ENDPOINT,
        options: { access: 'internal' },
        security: { authz: { enabled: false, reason: 'test' } },
        handler,
      });
      return route[ENDPOINT].handler as unknown as (resources: unknown) => Promise<unknown>;
    };

    it("routes the request's Elasticsearch client by space, and marks it for the views", async () => {
      const handler = jest.fn().mockResolvedValue({ ok: true });
      const { resources, request, cpsClient, getCpsScopedClient } = createResources(true, true);

      await wrap(handler)(resources);

      expect(getCpsScopedClient).toHaveBeenCalledWith(request);
      const [{ context }] = handler.mock.calls[0];
      const core = await context.core;
      expect(core.elasticsearch).toEqual({ client: cpsClient });
      expect(core.isCrossProjectSearch).toBe(true);
      // The rest of the context is the request's own.
      await expect(context.licensing).resolves.toEqual({ id: 'licensing' });
    });

    it('keeps the rest of the core context, whose fields are getters of its class over private fields', async () => {
      // As the real `CoreRouteHandlerContext`: a spread or `Object.create` of it loses these.
      class ClassBackedCoreContext {
        #savedObjects = { client: { id: 'saved objects client' } };
        #uiSettings = { client: { id: 'ui settings client' } };

        public get savedObjects() {
          return this.#savedObjects;
        }

        public get uiSettings() {
          return this.#uiSettings;
        }

        public get elasticsearch() {
          return { client: { id: 'origin client' } };
        }

        public get featureFlags() {
          return { getBooleanValue: async () => true };
        }
      }
      const handler = jest.fn().mockResolvedValue({ ok: true });
      const { resources, cpsClient } = createResources(true, true);
      const classBacked = {
        ...resources,
        context: {
          core: Promise.resolve(new ClassBackedCoreContext()),
          licensing: Promise.resolve({ id: 'licensing' }),
        },
      };

      await wrap(handler)(classBacked);

      const [{ context }] = handler.mock.calls[0];
      const core = await context.core;
      expect(core.savedObjects.client).toEqual({ id: 'saved objects client' });
      expect(core.uiSettings.client).toEqual({ id: 'ui settings client' });
      expect(core.elasticsearch.client).toBe(cpsClient);
      expect(core.isCrossProjectSearch).toBe(true);
      expect('isCrossProjectSearch' in core).toBe(true);
      await expect(context.licensing).resolves.toEqual({ id: 'licensing' });
    });

    it('leaves the client as it is without cross-project search', async () => {
      const handler = jest.fn().mockResolvedValue({ ok: true });
      const { resources, getCpsScopedClient } = createResources(true, false);

      await wrap(handler)(resources);

      expect(getCpsScopedClient).not.toHaveBeenCalled();
      const [{ context }] = handler.mock.calls[0];
      await expect(context.core).resolves.toEqual(
        expect.objectContaining({ elasticsearch: { client: { id: 'origin client' } } })
      );
      await expect(context.core).resolves.not.toHaveProperty('isCrossProjectSearch');
    });
  });
});
