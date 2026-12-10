/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import { apiPrivileges } from '../api_privileges';
import { resolveNotificationVisibility } from './visibility';

const request = { spaceId: 'ops' } as unknown as KibanaRequest;

const securityFor = (profileUid?: string, roles: string[] = []): SecurityServiceStart =>
  ({
    authc: {
      getCurrentUser: () => (profileUid ? { profile_uid: profileUid, roles } : null),
    },
  }) as unknown as SecurityServiceStart;

describe('resolveNotificationVisibility', () => {
  it('scopes a read user to their profile and the current space', () => {
    expect(resolveNotificationVisibility(request, securityFor('u_reader'))).toEqual({
      spaceId: 'ops',
      profileUid: 'u_reader',
      includeSystem: false,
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
    });
  });

  it.each(['superuser', 'system_indices_superuser', 'admin'])(
    'lets %s include system notifications',
    (role) => {
      expect(resolveNotificationVisibility(request, securityFor('u_root', [role]))).toEqual({
        spaceId: 'ops',
        profileUid: 'u_root',
        includeSystem: true,
      });
    }
  );

  it('omits profileUid when the caller has no user profile', () => {
    expect(resolveNotificationVisibility(request, securityFor())).toEqual({
      spaceId: 'ops',
      includeSystem: false,
    });
  });
});
