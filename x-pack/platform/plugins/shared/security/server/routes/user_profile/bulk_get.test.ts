/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestHandler, RouteConfig } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import type { z } from '@kbn/zod';

import { defineBulkGetUserProfilesRoute } from './bulk_get';
import { userProfileMock } from '../../../common/model/user_profile.mock';
import type { SecurityRequestHandlerContext, SecurityRouter } from '../../types';
import type { UserProfileServiceStartInternal } from '../../user_profile';
import { userProfileServiceMock } from '../../user_profile/user_profile_service.mock';
import { routeDefinitionParamsMock } from '../index.mock';

function getMockContext() {
  return {
    licensing: {
      license: { check: jest.fn().mockReturnValue({ check: 'valid' }) },
    },
  } as unknown as SecurityRequestHandlerContext;
}

describe('Bulk get profile routes', () => {
  let router: jest.Mocked<SecurityRouter>;
  let userProfileService: jest.Mocked<UserProfileServiceStartInternal>;
  beforeEach(() => {
    const routeParamsMock = routeDefinitionParamsMock.create();
    router = routeParamsMock.router;

    userProfileService = userProfileServiceMock.createStart();
    routeParamsMock.getUserProfileService.mockReturnValue(userProfileService);

    defineBulkGetUserProfilesRoute(routeParamsMock);
  });

  describe('get user profiles by their ids', () => {
    let routeHandler: RequestHandler<any, any, any, SecurityRequestHandlerContext>;
    let routeConfig: RouteConfig<any, any, any, any>;
    beforeEach(() => {
      const [updateRouteConfig, updateRouteHandler] = router.post.mock.calls.find(
        ([{ path }]) => path === '/internal/security/user_profile/_bulk_get'
      )!;

      routeConfig = updateRouteConfig;
      routeHandler = updateRouteHandler;
    });

    it('correctly defines route.', () => {
      expect(routeConfig.security?.authz).toEqual({ requiredPrivileges: ['bulkGetUserProfiles'] });

      const bodySchema = (routeConfig.validate as any).body as z.ZodType;
      expect(() => bodySchema.parse(0)).toThrow();
      expect(() => bodySchema.parse(null)).toThrow();
      expect(() => bodySchema.parse(undefined)).toThrow();
      expect(() => bodySchema.parse({})).toThrow();
      expect(() => bodySchema.parse({ uids: [] })).toThrow();
      expect(() => bodySchema.parse({ uids: Array(1001).fill('uid') })).toThrow();
      expect(() => bodySchema.parse({ uids: ['uid'], extra: true })).toThrow();
      expect(bodySchema.parse({ uids: ['uid-1', 'uid-2'] })).toEqual({
        uids: ['uid-1', 'uid-2'],
      });
      expect(bodySchema.parse({ uids: ['uid-1', 'uid-2'], dataPath: '*' })).toEqual({
        uids: ['uid-1', 'uid-2'],
        dataPath: '*',
      });
    });

    it('fails if bulk get call fails.', async () => {
      const unhandledException = new Error('Something went wrong.');
      userProfileService.bulkGet.mockRejectedValue(unhandledException);

      await expect(
        routeHandler(
          getMockContext(),
          httpServerMock.createKibanaRequest({ body: { uids: ['uid-1', 'uid-2'], dataPath: '*' } }),
          kibanaResponseFactory
        )
      ).resolves.toEqual(expect.objectContaining({ status: 500, payload: unhandledException }));

      expect(userProfileService.bulkGet).toHaveBeenCalledTimes(1);
      expect(userProfileService.bulkGet).toHaveBeenCalledWith({
        uids: new Set(['uid-1', 'uid-2']),
        dataPath: '*',
      });
    });

    it('returns user profiles.', async () => {
      const userProfiles = [
        userProfileMock.create({ uid: 'uid-1' }),
        userProfileMock.create({ uid: 'uid-2' }),
      ];
      userProfileService.bulkGet.mockResolvedValue(userProfiles);

      await expect(
        routeHandler(
          getMockContext(),
          httpServerMock.createKibanaRequest({ body: { uids: ['uid-1', 'uid-2'], dataPath: '*' } }),
          kibanaResponseFactory
        )
      ).resolves.toEqual(expect.objectContaining({ status: 200, payload: userProfiles }));

      expect(userProfileService.bulkGet).toHaveBeenCalledTimes(1);
      expect(userProfileService.bulkGet).toHaveBeenCalledWith({
        uids: new Set(['uid-1', 'uid-2']),
        dataPath: '*',
      });
    });
  });
});
