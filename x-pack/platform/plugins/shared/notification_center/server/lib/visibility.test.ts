/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import { apiPrivileges } from '../../common/features';
import { resolveNotificationVisibility } from './visibility';

const request = {
  spaceId: 'ops',
  authzResult: { [apiPrivileges.readSystemNotifications]: false },
} as unknown as KibanaRequest;

const securityFor = (profileUid?: string): SecurityServiceStart =>
  ({
    authc: { getCurrentUser: () => (profileUid ? { profile_uid: profileUid } : null) },
  } as unknown as SecurityServiceStart);

describe('resolveNotificationVisibility', () => {
  it('scopes a read user to their profile and the current space', () => {
    expect(resolveNotificationVisibility(request, securityFor('u_reader'))).toEqual({
      spaceId: 'ops',
      profileUid: 'u_reader',
      includeSystem: false,
    });
  });

  it('lets the All privilege include system notifications', () => {
    const adminRequest = {
      spaceId: 'ops',
      authzResult: { [apiPrivileges.readSystemNotifications]: true },
    } as unknown as KibanaRequest;

    expect(resolveNotificationVisibility(adminRequest, securityFor('u_admin'))).toEqual({
      spaceId: 'ops',
      profileUid: 'u_admin',
      includeSystem: true,
    });
  });

  it('omits profileUid when the caller has no user profile', () => {
    expect(resolveNotificationVisibility(request, securityFor())).toEqual({
      spaceId: 'ops',
      includeSystem: false,
    });
  });
});
