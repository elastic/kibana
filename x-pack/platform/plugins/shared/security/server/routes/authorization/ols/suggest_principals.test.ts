/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import { elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import type { AccessPolicy } from '@kbn/ols';
import { z } from '@kbn/zod';

import { OLS_ROUTES_POLICY, olsRoutesMock } from './index.mock';
import { defineSuggestPrincipalsRoute } from './suggest_principals';
import type { SecurityLicense } from '../../../../common';
import { userProfileMock } from '../../../../common/model/user_profile.mock';
import { checkPrivilegesFactory } from '../../../authorization/check_privileges';
import type { UserProfileServiceStartInternal } from '../../../user_profile';
import { userProfileServiceMock } from '../../../user_profile/user_profile_service.mock';

const PATH = '/internal/security/ols/{type}/_suggest_principals';

const POLICY: AccessPolicy = { ...OLS_ROUTES_POLICY, entryAccess: ['view', 'use'] };

const getLicenseFeatures = (
  allowUserProfileCollaboration: boolean
): ReturnType<SecurityLicense['getFeatures']> => ({
  showLogin: true,
  allowLogin: true,
  showLinks: true,
  showRoleMappingsManagement: true,
  allowAccessAgreement: true,
  allowAuditLogging: true,
  allowRoleDocumentLevelSecurity: true,
  allowRoleFieldLevelSecurity: true,
  allowRoleRemoteIndexPrivileges: true,
  allowRemoteClusterPrivileges: true,
  allowRbac: true,
  allowSubFeaturePrivileges: true,
  allowUserProfileCollaboration,
  allowFips: false,
});

describe('POST /internal/security/ols/{type}/_suggest_principals', () => {
  let mocks: ReturnType<typeof olsRoutesMock.create>;
  let userProfileService: jest.Mocked<UserProfileServiceStartInternal>;
  let checkPrivilegesAtSpace: jest.Mock;
  let checkUserProfilesAtSpace: jest.Mock;
  beforeEach(() => {
    mocks = olsRoutesMock.create();
    mocks.olsService.getPolicy.mockReturnValue(POLICY);
    mocks.routeParams.license.getFeatures.mockReturnValue(getLicenseFeatures(true));

    checkPrivilegesAtSpace = jest.fn().mockResolvedValue({ hasAllRequested: true });
    mocks.routeParams.authz.checkPrivilegesWithRequest.mockReturnValue({
      atSpace: checkPrivilegesAtSpace,
      atSpaces: jest.fn(),
      globally: jest.fn(),
    });
    checkUserProfilesAtSpace = jest.fn(async (_, { kibana: [action] }: { kibana: string[] }) => ({
      // u_viewer can only view, u_user can view and use.
      hasPrivilegeUids: action === 'level:view' ? ['u_viewer', 'u_user'] : ['u_user'],
      errorUids: [],
    }));
    mocks.routeParams.authz.checkUserProfilesPrivileges.mockReturnValue({
      atSpace: checkUserProfilesAtSpace,
    });

    userProfileService = userProfileServiceMock.createStart();
    userProfileService.suggest.mockResolvedValue([
      userProfileMock.create({ uid: 'u_viewer' }),
      userProfileMock.create({ uid: 'u_user' }),
      userProfileMock.create({ uid: 'u_none' }),
    ]);
    mocks.routeParams.getUserProfileService.mockReturnValue(userProfileService);

    defineSuggestPrincipalsRoute(mocks.routeParams);
  });

  const suggest = async () =>
    olsRoutesMock.getHandler(mocks.routeParams.router, 'post', PATH)(
      mocks.context,
      httpServerMock.createKibanaRequest({
        params: { type: 'widget' },
        body: { name: 'ali', size: 10 },
      }),
      kibanaResponseFactory
    );

  describe('body schema', () => {
    const getBodySchema = () => {
      const route = mocks.routeParams.router.post.mock.calls.find(
        ([config]) => config.path === PATH
      );
      const validate = route?.[0].validate;
      if (!validate || typeof validate === 'function' || !('body' in validate)) {
        throw new Error('The route has no body validation.');
      }
      const { body } = validate;
      if (!(body instanceof z.ZodType)) {
        throw new Error('The body validation is not a schema.');
      }
      return body;
    };

    it('refuses a `name` with fewer than 3 characters', () => {
      expect(() => getBodySchema().parse({ name: 'al' })).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"origin\\": \\"string\\",
            \\"code\\": \\"too_small\\",
            \\"minimum\\": 3,
            \\"inclusive\\": true,
            \\"path\\": [
              \\"name\\"
            ],
            \\"message\\": \\"Too small: expected string to have >=3 characters\\"
          },
          {
            \\"code\\": \\"custom\\",
            \\"path\\": [
              \\"name\\"
            ],
            \\"message\\": \\"must have at least 3 characters, not counting spaces at its start and end\\"
          }
        ]"
      `);
    });

    it('refuses a `name` with fewer than 3 characters that are not spaces', () => {
      expect(() => getBodySchema().parse({ name: '   ' })).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"code\\": \\"custom\\",
            \\"path\\": [
              \\"name\\"
            ],
            \\"message\\": \\"must have at least 3 characters, not counting spaces at its start and end\\"
          }
        ]"
      `);
      expect(() => getBodySchema().parse({ name: ' al ' })).toThrow(
        'must have at least 3 characters'
      );
    });

    it('accepts a `name` with 3 characters and sets the default `size`', () => {
      expect(getBodySchema().parse({ name: 'ali' })).toEqual({ name: 'ali', size: 20 });
    });

    it('refuses a `size` out of range', () => {
      expect(() => getBodySchema().parse({ name: 'ali', size: 0 })).toThrow();
      expect(() => getBodySchema().parse({ name: 'ali', size: 51 })).toThrow();
      expect(() => getBodySchema().parse({ name: 'ali', size: '' })).toThrow();
      expect(() => getBodySchema().parse({ name: 'ali', size: null })).toThrow();
      expect(() => getBodySchema().parse({ name: 'ali', unexpected: true })).toThrow();
      expect(getBodySchema().parse({ name: 'ali', size: '2' })).toEqual({ name: 'ali', size: 2 });
    });
  });

  it('requires the privileges of the `view` and `edit` operations in the current space', async () => {
    checkPrivilegesAtSpace.mockResolvedValue({ hasAllRequested: false });

    const response = await suggest();

    expect(response.status).toBe(403);
    expect(mocks.olsService.getOperationPrivilegeActions).toHaveBeenCalledWith(POLICY, [
      'view',
      'edit',
    ]);
    expect(mocks.olsService.getAccessPrivilegeActions).not.toHaveBeenCalled();
    expect(checkPrivilegesAtSpace).toHaveBeenCalledWith('space-a', {
      kibana: ['operation:view', 'operation:edit'],
    });
    expect(userProfileService.suggest).not.toHaveBeenCalled();
  });

  it('needs only access to the space when the operations need no feature privileges', async () => {
    // The privilege check adds the login action of the space to an empty list.
    mocks.olsService.getOperationPrivilegeActions.mockReturnValue([]);
    checkPrivilegesAtSpace.mockResolvedValue({ hasAllRequested: false });

    expect((await suggest()).status).toBe(403);
    expect(checkPrivilegesAtSpace).toHaveBeenCalledWith('space-a', { kibana: [] });
    expect(userProfileService.suggest).not.toHaveBeenCalled();

    checkPrivilegesAtSpace.mockResolvedValue({ hasAllRequested: true });
    expect((await suggest()).status).toBe(200);
  });

  it('asks the real privilege check for the login action of the space', async () => {
    const application = 'kibana-.kibana';
    const login = 'login:';
    const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    scopedClusterClient.asCurrentUser.security.hasPrivileges.mockResponse({
      has_all_requested: false,
      username: 'user',
      cluster: {},
      index: {},
      application: { [application]: { 'space:space-a': { [login]: false } } },
    });
    const clusterClient = elasticsearchServiceMock.createClusterClient();
    clusterClient.asScoped.mockReturnValue(scopedClusterClient);
    const { checkPrivilegesWithRequest } = checkPrivilegesFactory(
      { login },
      async () => clusterClient,
      application
    );
    mocks.routeParams.authz.checkPrivilegesWithRequest.mockImplementation(
      checkPrivilegesWithRequest
    );
    mocks.olsService.getOperationPrivilegeActions.mockReturnValue([]);

    expect((await suggest()).status).toBe(403);
    expect(scopedClusterClient.asCurrentUser.security.hasPrivileges).toHaveBeenCalledWith(
      expect.objectContaining({
        application: [{ application, resources: ['space:space-a'], privileges: [login] }],
      })
    );
    expect(userProfileService.suggest).not.toHaveBeenCalled();
  });

  it('fails closed when the policy does not define an operation', async () => {
    mocks.olsService.getOperationPrivilegeActions.mockImplementation(() => {
      throw new Error('Operation "edit" is not defined by the access policy.');
    });

    expect((await suggest()).status).toBe(500);
    expect(checkPrivilegesAtSpace).not.toHaveBeenCalled();
    expect(userProfileService.suggest).not.toHaveBeenCalled();
  });

  it('requires a license that allows user profile collaboration', async () => {
    mocks.routeParams.license.getFeatures.mockReturnValue(getLicenseFeatures(false));

    const response = await suggest();

    expect(response.status).toBe(403);
    expect(response.payload).toEqual({
      message: "Current license doesn't support user profile collaboration APIs.",
    });
    expect(userProfileService.suggest).not.toHaveBeenCalled();
  });

  it('suggests only users who can log in to the current space', async () => {
    expect((await suggest()).status).toBe(200);
    expect(userProfileService.suggest).toHaveBeenCalledWith(
      expect.objectContaining({
        requiredPrivileges: {
          spaceId: 'space-a',
          privileges: { kibana: [mocks.routeParams.authz.actions.login] },
        },
      })
    );
  });

  it('suggests users with the access that their feature privileges allow', async () => {
    const response = await suggest();

    expect(response.status).toBe(200);
    expect(userProfileService.suggest).toHaveBeenCalledWith({
      name: 'ali',
      size: 10,
      dataPath: 'avatar',
      requiredPrivileges: { spaceId: 'space-a', privileges: { kibana: ['login:'] } },
    });
    expect(
      response.payload.users.map(
        ({ uid, eligible_access: access }: { uid: string; eligible_access: string[] }) => [
          uid,
          access,
        ]
      )
    ).toEqual([
      ['u_viewer', ['view']],
      ['u_user', ['view', 'use']],
      ['u_none', []],
    ]);
    expect(mocks.routeParams.authz.checkUserProfilesPrivileges).toHaveBeenCalledWith(
      new Set(['u_viewer', 'u_user', 'u_none'])
    );
    expect(checkUserProfilesAtSpace).toHaveBeenCalledTimes(2);
    expect(checkUserProfilesAtSpace).toHaveBeenCalledWith('space-a', { kibana: ['level:view'] });
    expect(checkUserProfilesAtSpace).toHaveBeenCalledWith('space-a', { kibana: ['level:use'] });
  });

  it('checks the access in parallel and keeps the order of the entry access', async () => {
    const pending = new Map<string, (hasPrivilegeUids: string[]) => void>();
    checkUserProfilesAtSpace.mockImplementation(
      (_, { kibana: [action] }: { kibana: string[] }) =>
        new Promise((resolve) => {
          pending.set(action, (hasPrivilegeUids) => resolve({ hasPrivilegeUids, errorUids: [] }));
        })
    );

    const responsePromise = suggest();
    for (let attempt = 0; attempt < 10 && pending.size < 2; attempt++) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    // Both checks start before either one completes.
    expect([...pending.keys()]).toEqual(['level:view', 'level:use']);
    pending.get('level:use')?.(['u_user']);
    pending.get('level:view')?.(['u_viewer', 'u_user']);

    const response = await responsePromise;
    expect(response.status).toBe(200);
    expect(
      response.payload.users.map(
        ({ uid, eligible_access: access }: { uid: string; eligible_access: string[] }) => [
          uid,
          access,
        ]
      )
    ).toEqual([
      ['u_viewer', ['view']],
      ['u_user', ['view', 'use']],
      ['u_none', []],
    ]);
  });

  it('returns only the public user fields', async () => {
    const response = await suggest();

    expect(response.payload.users[0]).toEqual({
      uid: 'u_viewer',
      enabled: true,
      user: expect.objectContaining({ username: expect.any(String) }),
      data: expect.anything(),
      eligible_access: ['view'],
    });
    expect(Object.keys(response.payload.users[0].user).sort()).toEqual(
      ['email', 'full_name', 'username'].sort()
    );
  });

  it('makes no privilege check when no profile matches', async () => {
    userProfileService.suggest.mockResolvedValue([]);

    const response = await suggest();

    expect(response.payload).toEqual({ users: [] });
    expect(mocks.routeParams.authz.checkUserProfilesPrivileges).not.toHaveBeenCalled();
  });
});
