/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type {
  DefaultRouteCreateOptions,
  ServerRouteRepository,
} from '@kbn/server-route-repository-utils';
import {
  SLOError,
  SLOIdConflict,
  SLIIndexRoundingScheduleFull,
  SLONotFound,
  SLOOperationTimeout,
  SLOResourcesNotInstalled,
  SLOTemplateNotFound,
  SecurityException,
} from '../../errors';
import { createSloServerRoute, handleSLOError } from './create_slo_server_route';

const getRouteOptions = (route: ServerRouteRepository[string]): DefaultRouteCreateOptions =>
  'options' in route ? route.options : {};

const ENDPOINT = 'GET /api/observability/slos 2023-10-31';

describe('createSloServerRoute', () => {
  const security = {
    authz: {
      requiredPrivileges: ['slo_read'],
    },
  };

  it('tags the route with the slo OpenAPI tag', () => {
    const routes = createSloServerRoute({
      endpoint: ENDPOINT,
      options: { access: 'public' },
      security,
      handler: jest.fn(),
    });

    expect(getRouteOptions(routes[ENDPOINT])).toEqual({ access: 'public', tags: ['oas-tag:slo'] });
  });

  it('keeps the tags already set on the route', () => {
    const routes = createSloServerRoute({
      endpoint: ENDPOINT,
      options: { access: 'public', tags: ['existing'] },
      security,
      handler: jest.fn(),
    });

    expect(getRouteOptions(routes[ENDPOINT]).tags).toEqual(['existing', 'oas-tag:slo']);
  });

  it('keeps the route guards out of the registered route', () => {
    const routes = createSloServerRoute({
      endpoint: ENDPOINT,
      options: { access: 'public', license: false, requiresResources: true },
      security,
      handler: jest.fn(),
    });

    expect(getRouteOptions(routes[ENDPOINT])).toEqual({ access: 'public', tags: ['oas-tag:slo'] });
  });

  describe('route guards', () => {
    const createResources = ({
      licenseType = 'platinum',
      ensureInstalled = jest.fn().mockResolvedValue(undefined),
    }: {
      licenseType?: 'platinum' | 'basic';
      ensureInstalled?: jest.Mock;
    } = {}) => {
      const licensing = licensingMock.createStart();
      licensing.getLicense.mockResolvedValue(
        licensingMock.createLicense({ license: { type: licenseType } })
      );
      const licensingStart = jest.fn().mockResolvedValue(licensing);

      return {
        licensingStart,
        ensureInstalled,
        resources: {
          request: {},
          plugins: { licensing: { start: licensingStart } },
          resourceInstallState: { ensureInstalled },
        } as never,
      };
    };

    const createHandler = (guards: { license?: false; requiresResources?: true } = {}) => {
      const innerHandler = jest.fn().mockResolvedValue({ ok: true });
      const routes = createSloServerRoute({
        endpoint: ENDPOINT,
        options: { access: 'public', ...guards },
        security,
        handler: innerHandler,
      });

      return { innerHandler, handler: routes[ENDPOINT].handler };
    };

    it('responds 403 without a platinum license by default', async () => {
      const { innerHandler, handler } = createHandler();
      const { resources } = createResources({ licenseType: 'basic' });

      await expect(handler(resources)).rejects.toMatchObject({ output: { statusCode: 403 } });
      expect(innerHandler).not.toHaveBeenCalled();
    });

    it('runs the handler with a platinum license without waiting for the resources', async () => {
      const { innerHandler, handler } = createHandler();
      const { resources, ensureInstalled } = createResources();

      await expect(handler(resources)).resolves.toEqual({ ok: true });
      expect(innerHandler).toHaveBeenCalledTimes(1);
      expect(ensureInstalled).not.toHaveBeenCalled();
    });

    it('skips the license check when the route opts out', async () => {
      const { innerHandler, handler } = createHandler({ license: false });
      const { resources, licensingStart } = createResources({ licenseType: 'basic' });

      await expect(handler(resources)).resolves.toEqual({ ok: true });
      expect(innerHandler).toHaveBeenCalledTimes(1);
      expect(licensingStart).not.toHaveBeenCalled();
    });

    it('waits for the resources before running the handler when the route requires them', async () => {
      const { innerHandler, handler } = createHandler({ requiresResources: true });
      const { resources, ensureInstalled } = createResources();

      await expect(handler(resources)).resolves.toEqual({ ok: true });
      expect(ensureInstalled).toHaveBeenCalledTimes(1);
      expect(innerHandler).toHaveBeenCalledTimes(1);
    });

    it('responds 503 when the required resources are not installed', async () => {
      const { innerHandler, handler } = createHandler({ requiresResources: true });
      const { resources } = createResources({
        ensureInstalled: jest.fn().mockRejectedValue(new SLOResourcesNotInstalled('not ready')),
      });

      await expect(handler(resources)).rejects.toMatchObject({
        output: { statusCode: 503 },
        message: 'not ready',
      });
      expect(innerHandler).not.toHaveBeenCalled();
    });

    it('checks the license before the resources', async () => {
      const { handler } = createHandler({ requiresResources: true });
      const { resources, ensureInstalled } = createResources({ licenseType: 'basic' });

      await expect(handler(resources)).rejects.toMatchObject({ output: { statusCode: 403 } });
      expect(ensureInstalled).not.toHaveBeenCalled();
    });
  });
});

describe('handleSLOError', () => {
  it.each([
    [new SLONotFound('not found'), 404],
    [new SLOTemplateNotFound('template not found'), 404],
    [new SLOIdConflict('conflict'), 409],
    [new SLIIndexRoundingScheduleFull('schedule full'), 409],
    [new SecurityException('forbidden'), 403],
    [new SLOOperationTimeout('timeout'), 503],
    [new SLOResourcesNotInstalled('resources not installed'), 503],
    [new SLOError('bad request'), 400],
  ])('maps %p to a %p response', (error, statusCode) => {
    const boom = handleSLOError(error);

    expect(boom.output.statusCode).toBe(statusCode);
    expect(boom.message).toBe(error.message);
  });
});
