/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { userProfileServiceMock } from '@kbn/core-user-profile-server-mocks';
import { REALM_USER_ID_PREFIX, serviceAccountUserId } from '@kbn/agent-builder-common';
import { DISABLED_TRACING_SETTINGS, type TracingPrivacySettings } from './privacy_settings';
import { loadTracedUserProfile } from './traced_user_profile';

const USER_DATA_SETTINGS: TracingPrivacySettings = {
  ...DISABLED_TRACING_SETTINGS,
  enabled: true,
  includeUserData: true,
};

describe('loadTracedUserProfile', () => {
  const setup = () => {
    const logger = loggerMock.create();
    const userProfile = userProfileServiceMock.createStart();
    userProfile.bulkGet.mockResolvedValue([
      {
        uid: 'profile-1',
        enabled: true,
        user: { username: '1234567890', email: 'jane.doe@example.com', full_name: 'Jane Doe' },
        data: {},
      },
    ]);
    return { logger, userProfile };
  };

  it('returns the email and full name of the user profile', async () => {
    const { logger, userProfile } = setup();

    const profile = await loadTracedUserProfile({
      userId: 'profile-1',
      privacySettings: USER_DATA_SETTINGS,
      userProfile,
      logger,
    });

    expect(profile).toEqual({ email: 'jane.doe@example.com', fullName: 'Jane Doe' });
    expect(userProfile.bulkGet).toHaveBeenCalledWith({ uids: new Set(['profile-1']) });
  });

  it('returns only the fields the profile has', async () => {
    const { logger, userProfile } = setup();
    userProfile.bulkGet.mockResolvedValue([
      { uid: 'profile-1', enabled: true, user: { username: 'jane' }, data: {} },
    ]);

    const profile = await loadTracedUserProfile({
      userId: 'profile-1',
      privacySettings: USER_DATA_SETTINGS,
      userProfile,
      logger,
    });

    expect(profile).toEqual({});
  });

  it('does not read the profile when user data is not included in traces', async () => {
    const { logger, userProfile } = setup();

    const profile = await loadTracedUserProfile({
      userId: 'profile-1',
      privacySettings: { ...USER_DATA_SETTINGS, includeUserData: false },
      userProfile,
      logger,
    });

    expect(profile).toEqual({});
    expect(userProfile.bulkGet).not.toHaveBeenCalled();
  });

  it('does not read the profile when tracing is disabled', async () => {
    const { logger, userProfile } = setup();

    const profile = await loadTracedUserProfile({
      userId: 'profile-1',
      privacySettings: { ...USER_DATA_SETTINGS, enabled: false },
      userProfile,
      logger,
    });

    expect(profile).toEqual({});
    expect(userProfile.bulkGet).not.toHaveBeenCalled();
  });

  it.each([
    ['no id', undefined],
    ['a realm id', `${REALM_USER_ID_PREFIX}["native","native1","jane"]`],
    ['a service account id', serviceAccountUserId('account-1')],
  ])('does not read a profile for %s', async (_label, userId) => {
    const { logger, userProfile } = setup();

    const profile = await loadTracedUserProfile({
      userId,
      privacySettings: USER_DATA_SETTINGS,
      userProfile,
      logger,
    });

    expect(profile).toEqual({});
    expect(userProfile.bulkGet).not.toHaveBeenCalled();
  });

  it('returns nothing when the user has no profile', async () => {
    const { logger, userProfile } = setup();
    userProfile.bulkGet.mockResolvedValue([]);

    const profile = await loadTracedUserProfile({
      userId: 'profile-1',
      privacySettings: USER_DATA_SETTINGS,
      userProfile,
      logger,
    });

    expect(profile).toEqual({});
  });

  it('returns nothing and logs a warning when the profile cannot be read', async () => {
    const { logger, userProfile } = setup();
    userProfile.bulkGet.mockRejectedValue(new Error('security_exception'));

    const profile = await loadTracedUserProfile({
      userId: 'profile-1',
      privacySettings: USER_DATA_SETTINGS,
      userProfile,
      logger,
    });

    expect(profile).toEqual({});
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('security_exception'));
  });
});
