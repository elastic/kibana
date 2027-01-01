/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import { apiPrivileges } from '../api_privileges';
import { buildNotificationVisibilityFilters, resolveNotificationVisibility } from './visibility';

const request = { spaceId: 'ops' } as unknown as KibanaRequest;

const securityFor = (profileUid?: string, roles: string[] = []): SecurityServiceStart =>
  ({
    authc: {
      getCurrentUser: () => (profileUid ? { profile_uid: profileUid, roles } : null),
    },
  }) as unknown as SecurityServiceStart;

const GATED = { namespace: 'inference', type: 'modelStatus' };

describe('resolveNotificationVisibility', () => {
  it('scopes a read user to their profile and the current space', () => {
    expect(resolveNotificationVisibility(request, securityFor('u_reader'))).toEqual({
      spaceId: 'ops',
      profileUid: 'u_reader',
      includeSystem: false,
      deniedTypes: [GATED],
      grantedTypes: [],
    });
  });

  it('does not treat an All-privilege role name as a superuser', () => {
    expect(
      resolveNotificationVisibility(request, securityFor('u_admin', ['kibana_admin'])).includeSystem
    ).toBe(false);
  });

  it('includes system notifications when the All privilege is granted', () => {
    const requestWithAll = {
      spaceId: 'ops',
      authzResult: { [apiPrivileges.updateNotifications]: true },
    } as unknown as KibanaRequest;

    expect(resolveNotificationVisibility(requestWithAll, securityFor())).toEqual({
      spaceId: 'ops',
      includeSystem: true,
      deniedTypes: [GATED],
      grantedTypes: [],
    });
  });

  it.each(['superuser', 'system_indices_superuser', 'admin'])(
    'does not grant system notifications from the %s role name alone',
    (role) => {
      expect(
        resolveNotificationVisibility(request, securityFor('u_root', [role])).includeSystem
      ).toBe(false);
    }
  );

  it('omits profileUid when the caller has no user profile', () => {
    expect(resolveNotificationVisibility(request, securityFor())).toEqual({
      spaceId: 'ops',
      includeSystem: false,
      deniedTypes: [GATED],
      grantedTypes: [],
    });
  });

  it('denies the gated inference type unless the caller holds its privilege', () => {
    // The privilege name mixes snake_case and camelCase, which the naming rule rejects as an object key.
    const manageSearchInferenceEndpoints = 'manage_searchInferenceEndpoints';
    const withManage = {
      spaceId: 'ops',
      authzResult: { [manageSearchInferenceEndpoints]: true },
    } as unknown as KibanaRequest;

    expect(resolveNotificationVisibility(request, securityFor('u')).deniedTypes).toEqual([GATED]);
    const visibility = resolveNotificationVisibility(withManage, securityFor('u'));
    expect(visibility.deniedTypes).toEqual([]);
    expect(visibility.grantedTypes).toEqual([GATED]);
  });
});

describe('buildNotificationVisibilityFilters', () => {
  const base = {
    spaceId: 'ops',
    profileUid: 'u_1',
    includeSystem: false,
    deniedTypes: [],
    grantedTypes: [],
  };

  it('treats a granted gated type as an audience for system documents of that type', () => {
    const [, audience] = buildNotificationVisibilityFilters({
      ...base,
      deniedTypes: [],
      grantedTypes: [{ namespace: 'inference', type: 'modelStatus' }],
    });
    expect(audience).toEqual({
      bool: {
        should: [
          { term: { profile_uid: 'u_1' } },
          {
            bool: {
              filter: [{ term: { namespace: 'inference' } }, { term: { type: 'modelStatus' } }],
              must_not: { exists: { field: 'profile_uid' } },
            },
          },
        ],
        minimum_should_match: 1,
      },
    });
  });

  it('adds no type exclusion when nothing is denied', () => {
    expect(buildNotificationVisibilityFilters({ ...base, deniedTypes: [] })).toHaveLength(2);
  });

  it('excludes each denied type by namespace and type, ahead of collapse', () => {
    const filters = buildNotificationVisibilityFilters({
      ...base,
      deniedTypes: [
        { namespace: 'inference', type: 'modelStatus' },
        { namespace: 'cases', type: 'assignment' },
      ],
    });
    expect(filters[2]).toEqual({
      bool: {
        must_not: [
          {
            bool: {
              filter: [{ term: { namespace: 'inference' } }, { term: { type: 'modelStatus' } }],
            },
          },
          {
            bool: { filter: [{ term: { namespace: 'cases' } }, { term: { type: 'assignment' } }] },
          },
        ],
      },
    });
  });
});
