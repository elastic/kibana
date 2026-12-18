/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getCloudUserProfileId } from './cloud_user_profile_id';

const CLOUD_USER_PROFILE_ID = 'u_WZRHGrsBESr8wYFZ9sx0tPURuZgG2lmzyvWpwXPKz8U_0';

describe('getCloudUserProfileId', () => {
  it('derives the Elasticsearch profile ID for numeric and string Cloud user IDs', () => {
    expect(getCloudUserProfileId(12345)).toBe(CLOUD_USER_PROFILE_ID);
    expect(getCloudUserProfileId('12345')).toBe(CLOUD_USER_PROFILE_ID);
  });

  it('produces identical profile IDs for a UIAM API key creator number and a UIAM Bearer username string', () => {
    const apiKeyCreatorUserId = 987654321;
    const bearerUsername = '987654321';

    const fromApiKeyCreator = getCloudUserProfileId(apiKeyCreatorUserId);
    const fromBearerUser = getCloudUserProfileId(bearerUsername);

    expect(fromBearerUser).toBe(fromApiKeyCreator);
    expect(fromBearerUser).toMatch(/^u_[A-Za-z0-9_-]+_0$/);
    expect(fromBearerUser).not.toBe(CLOUD_USER_PROFILE_ID);
  });
});
