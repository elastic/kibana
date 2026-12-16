/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  APDEX_THRESHOLD_GET_ENDPOINT,
  APDEX_THRESHOLD_SAVE_ENDPOINT,
  apdexRouteRepository,
} from './route';

type Endpoint = keyof typeof apdexRouteRepository;

const runHandler = (
  endpoint: Endpoint,
  params: Record<string, unknown>,
  saved?: { serviceName: string; apdexThresholdMs: number }
) => {
  const coreContext = coreMock.createRequestHandlerContext();
  coreContext.featureFlags.getBooleanValue.mockResolvedValue(true);
  if (saved) {
    coreContext.savedObjects.client.get.mockResolvedValue({ attributes: saved } as never);
  } else {
    coreContext.savedObjects.client.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('type', 'id')
    );
  }
  coreContext.savedObjects.client.create.mockImplementation(
    async (_type, attributes) => ({ attributes }) as never
  );
  const handler = apdexRouteRepository[endpoint].handler as unknown as (
    resources: unknown
  ) => Promise<{ thresholdMs: number; isDefault: boolean }>;
  return {
    coreContext,
    result: handler({
      params,
      context: { core: Promise.resolve(coreContext) },
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
    }),
  };
};

interface Parser {
  safeParse: (value: unknown) => { success: boolean };
}

/** The parts of the route's params, as the settings route test reads them through `shape`. */
const shapeOf = (endpoint: Endpoint) =>
  (apdexRouteRepository[endpoint].params as unknown as { shape: Record<string, Parser> }).shape;

const parsesPath = (endpoint: Endpoint, value: unknown) =>
  shapeOf(endpoint).path.safeParse(value).success;

const parsesBody = (thresholdMs: unknown) =>
  shapeOf(APDEX_THRESHOLD_SAVE_ENDPOINT).body.safeParse({ thresholdMs }).success;

const path = { serviceName: 'shop-web' };

describe('the Apdex threshold routes’ privileges', () => {
  const requiredOf = (endpoint: Endpoint) =>
    (
      apdexRouteRepository[endpoint] as unknown as {
        security: { authz: { requiredPrivileges: string[] } };
      }
    ).security.authz.requiredPrivileges;

  it('needs only read to get the threshold', () => {
    expect(requiredOf(APDEX_THRESHOLD_GET_ENDPOINT)).toEqual(['read_digital_experience']);
  });

  it('needs manage to save it', () => {
    expect(requiredOf(APDEX_THRESHOLD_SAVE_ENDPOINT)).toEqual(['manage_digital_experience']);
  });
});

describe(APDEX_THRESHOLD_GET_ENDPOINT, () => {
  it('answers the default, flagged as such, for an application with no saved threshold', async () => {
    const { result } = runHandler(APDEX_THRESHOLD_GET_ENDPOINT, { path });

    expect(await result).toEqual({ thresholdMs: 3000, isDefault: true });
  });

  it('answers the saved threshold', async () => {
    const { result } = runHandler(
      APDEX_THRESHOLD_GET_ENDPOINT,
      { path },
      { serviceName: 'shop-web', apdexThresholdMs: 2000 }
    );

    expect(await result).toEqual({ thresholdMs: 2000, isDefault: false });
  });

  it('does not take an empty or too long service name', () => {
    expect(parsesPath(APDEX_THRESHOLD_GET_ENDPOINT, path)).toBe(true);
    expect(parsesPath(APDEX_THRESHOLD_GET_ENDPOINT, { serviceName: '' })).toBe(false);
    expect(parsesPath(APDEX_THRESHOLD_GET_ENDPOINT, { serviceName: 'x'.repeat(1025) })).toBe(
      false
    );
  });
});

describe(APDEX_THRESHOLD_SAVE_ENDPOINT, () => {
  it('saves the threshold', async () => {
    const { result, coreContext } = runHandler(APDEX_THRESHOLD_SAVE_ENDPOINT, {
      path,
      body: { thresholdMs: 2000 },
    });

    expect(await result).toEqual({ thresholdMs: 2000, isDefault: false });
    expect(coreContext.savedObjects.client.create).toHaveBeenCalledWith(
      'digital-experience-application-settings',
      { serviceName: 'shop-web', apdexThresholdMs: 2000 },
      expect.objectContaining({ overwrite: true })
    );
  });

  it('restores the default with null', async () => {
    const { result, coreContext } = runHandler(APDEX_THRESHOLD_SAVE_ENDPOINT, {
      path,
      body: { thresholdMs: null },
    });

    expect(await result).toEqual({ thresholdMs: 3000, isDefault: true });
    expect(coreContext.savedObjects.client.delete).toHaveBeenCalled();
    expect(coreContext.savedObjects.client.create).not.toHaveBeenCalled();
  });

  it.each([100, 3000, 60000, null])('takes %s', (thresholdMs) => {
    expect(parsesBody(thresholdMs)).toBe(true);
  });

  it.each([
    ['below the minimum', 99],
    ['above the maximum', 60001],
    ['not whole', 2500.5],
    ['negative', -1],
    ['a string', '3000'],
    ['missing', undefined],
  ])('rejects a threshold that is %s', (_, thresholdMs) => {
    expect(parsesBody(thresholdMs)).toBe(false);
  });
});
