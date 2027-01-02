/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { SyntheticsMultiSpaceSettingsWithSpaces } from '../../../common/runtime_types';
import { DefaultSyntheticsMultiSpaceSettingsRepository } from '../../services/synthetics_multi_space_settings_repository';
import { getStoredMonitorPolicy } from '../../services/monitor_policy';
import type { RouteContext } from '../types';
import {
  createGetMultiSpaceSettingsRoute,
  createPutMultiSpaceSettingsRoute,
  SyntheticsMultiSpaceSettingsSchema,
} from './multi_space_settings';

jest.mock('../../services/monitor_policy', () => ({
  ...jest.requireActual('../../services/monitor_policy'),
  getStoredMonitorPolicy: jest.fn(),
}));

const NOT_FOUND_SENTINEL = { status: 404 };

const buildServer = ({
  isElasticsearchServerless = false,
  invalidateCache = jest.fn(),
}: {
  isElasticsearchServerless?: boolean;
  invalidateCache?: jest.Mock;
} = {}) =>
  ({
    isElasticsearchServerless,
    syntheticsIndicesCache: { invalidate: invalidateCache, get: jest.fn() },
  }) as unknown as RouteContext['server'];

const buildResponse = () =>
  ({
    notFound: jest.fn().mockReturnValue(NOT_FOUND_SENTINEL),
  }) as unknown as RouteContext['response'];

const buildRouteContext = (overrides: Partial<RouteContext> = {}): RouteContext =>
  ({
    savedObjectsClient: savedObjectsClientMock.create(),
    server: buildServer(),
    response: buildResponse(),
    ...overrides,
  }) as unknown as RouteContext;

describe('multi space settings routes', () => {
  beforeEach(() => {
    jest.mocked(getStoredMonitorPolicy).mockResolvedValue({
      allowedMonitorTypes: [],
      minimumCheckIntervals: {},
      spaces: ['default'],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('SyntheticsMultiSpaceSettingsSchema', () => {
    it('rejects unknown keys so a typo cannot reset settings via applyDefaults', () => {
      const result = SyntheticsMultiSpaceSettingsSchema.safeParse({
        useAllRemoteCluster: true,
      });
      expect(result.success).toBe(false);
    });

    it('accepts known settings', () => {
      expect(
        SyntheticsMultiSpaceSettingsSchema.parse({
          useAllRemoteClusters: true,
          selectedRemoteClusters: ['cluster-a'],
        })
      ).toEqual({
        useAllRemoteClusters: true,
        selectedRemoteClusters: ['cluster-a'],
      });
    });
  });

  describe('createGetMultiSpaceSettingsRoute', () => {
    it('returns the settings produced by the repository on stateful', async () => {
      const expected: SyntheticsMultiSpaceSettingsWithSpaces = {
        useAllRemoteClusters: true,
        selectedRemoteClusters: ['cluster-a'],
        spaces: ['default'],
      };
      const getSpy = jest
        .spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'get')
        .mockResolvedValue(expected);

      const route = createGetMultiSpaceSettingsRoute();
      const result = await route.handler(buildRouteContext());

      expect(getSpy).toHaveBeenCalledTimes(1);
      expect(result).toEqual(expected);
    });

    it('returns 404 when running on serverless', async () => {
      const getSpy = jest.spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'get');
      const response = buildResponse();

      const route = createGetMultiSpaceSettingsRoute();
      const result = await route.handler(
        buildRouteContext({
          server: buildServer({ isElasticsearchServerless: true }),
          response,
        })
      );

      expect(response.notFound).toHaveBeenCalledTimes(1);
      expect(result).toBe(NOT_FOUND_SENTINEL);
      expect(getSpy).not.toHaveBeenCalled();
    });
  });

  describe('createPutMultiSpaceSettingsRoute', () => {
    it('persists attributes via the repository without spaces when none are provided', async () => {
      const expected: SyntheticsMultiSpaceSettingsWithSpaces = {
        useAllRemoteClusters: true,
        selectedRemoteClusters: ['cluster-a'],
        spaces: ['default'],
      };
      const saveSpy = jest
        .spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'save')
        .mockResolvedValue(expected);

      const route = createPutMultiSpaceSettingsRoute();
      const body = { useAllRemoteClusters: true, selectedRemoteClusters: ['cluster-a'] };
      const result = await route.handler(
        buildRouteContext({ request: { body } as unknown as RouteContext['request'] })
      );

      expect(saveSpy).toHaveBeenCalledWith(body, undefined);
      expect(result).toEqual(expected);
    });

    it('forwards the spaces array to the repository', async () => {
      const expected: SyntheticsMultiSpaceSettingsWithSpaces = {
        useAllRemoteClusters: true,
        selectedRemoteClusters: ['cluster-a'],
        spaces: ['default', 'marketing'],
      };
      const saveSpy = jest
        .spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'save')
        .mockResolvedValue(expected);

      const route = createPutMultiSpaceSettingsRoute();
      const body = {
        useAllRemoteClusters: true,
        selectedRemoteClusters: ['cluster-a'],
        spaces: ['default', 'marketing'],
      };
      const result = await route.handler(
        buildRouteContext({ request: { body } as unknown as RouteContext['request'] })
      );

      expect(saveSpy).toHaveBeenCalledWith(
        { useAllRemoteClusters: true, selectedRemoteClusters: ['cluster-a'] },
        ['default', 'marketing']
      );
      expect(result).toEqual(expected);
    });

    it.each([
      ['moves them from a space outside the policy', 'sales', ['sales'], 'conflict'],
      ['changes the spaces without the policy privilege', 'default', ['default'], 'forbidden'],
    ])('rejects a save that %s', async (_, spaceId, spaces, rejection) => {
      jest.mocked(getStoredMonitorPolicy).mockResolvedValue({
        allowedMonitorTypes: [],
        minimumCheckIntervals: { http: 300 },
        spaces: ['default', 'marketing'],
      });
      jest
        .spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'get')
        .mockResolvedValue({ spaces: ['default', 'marketing'] });
      const saveSpy = jest.spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'save');
      const response = {
        conflict: jest.fn().mockReturnValue({ status: 409 }),
        forbidden: jest.fn().mockReturnValue({ status: 403 }),
      };
      const server = {
        ...buildServer(),
        security: {
          authz: {
            mode: { useRbacForRequest: () => true },
            actions: { api: { get: (privilege: string) => privilege } },
            checkPrivilegesWithRequest: () => ({
              atSpaces: jest.fn().mockResolvedValue({ hasAllRequested: false }),
            }),
          },
        },
      };

      await createPutMultiSpaceSettingsRoute().handler(
        buildRouteContext({
          spaceId,
          server: server as unknown as RouteContext['server'],
          response: response as unknown as RouteContext['response'],
          request: { body: { spaces } } as unknown as RouteContext['request'],
        })
      );

      expect(response[rejection as keyof typeof response]).toHaveBeenCalled();
      expect(saveSpy).not.toHaveBeenCalled();
    });

    it('returns 404 on serverless without persisting anything', async () => {
      const saveSpy = jest.spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'save');
      const response = buildResponse();

      const route = createPutMultiSpaceSettingsRoute();
      const result = await route.handler(
        buildRouteContext({
          server: buildServer({ isElasticsearchServerless: true }),
          response,
          request: { body: { useAllRemoteClusters: true } } as unknown as RouteContext['request'],
        })
      );

      expect(response.notFound).toHaveBeenCalledTimes(1);
      expect(result).toBe(NOT_FOUND_SENTINEL);
      expect(saveSpy).not.toHaveBeenCalled();
    });

    it('invalidates the synthetics indices cache after a successful save', async () => {
      jest
        .spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'save')
        .mockResolvedValue({
          useAllRemoteClusters: true,
          selectedRemoteClusters: ['cluster-a'],
          spaces: ['default'],
        });

      const invalidateCache = jest.fn();
      const route = createPutMultiSpaceSettingsRoute();
      await route.handler(
        buildRouteContext({
          server: buildServer({ invalidateCache }),
          request: {
            body: { useAllRemoteClusters: true, selectedRemoteClusters: ['cluster-a'] },
          } as unknown as RouteContext['request'],
        })
      );

      expect(invalidateCache).toHaveBeenCalledTimes(1);
      expect(invalidateCache).toHaveBeenCalledWith();
    });

    it('does not invalidate the cache when the route short-circuits on serverless', async () => {
      jest.spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'save');
      const invalidateCache = jest.fn();

      const route = createPutMultiSpaceSettingsRoute();
      await route.handler(
        buildRouteContext({
          server: buildServer({ isElasticsearchServerless: true, invalidateCache }),
          request: { body: { useAllRemoteClusters: true } } as unknown as RouteContext['request'],
        })
      );

      expect(invalidateCache).not.toHaveBeenCalled();
    });

    it('invalidates the cache even when save throws after a partial update', async () => {
      jest
        .spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'save')
        .mockRejectedValue(new Error('updateObjectsSpaces failed'));

      const invalidateCache = jest.fn();
      const route = createPutMultiSpaceSettingsRoute();

      await expect(
        route.handler(
          buildRouteContext({
            server: buildServer({ invalidateCache }),
            request: {
              body: { useAllRemoteClusters: true, selectedRemoteClusters: ['cluster-a'] },
            } as unknown as RouteContext['request'],
          })
        )
      ).rejects.toThrow('updateObjectsSpaces failed');

      expect(invalidateCache).toHaveBeenCalledTimes(1);
      expect(invalidateCache).toHaveBeenCalledWith();
    });
  });
});
