/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { UserProfileServiceStart } from '@kbn/core-user-profile-server';
import { isUserProfileId } from '@kbn/agent-builder-common';
import type { TracingPrivacySettings } from './privacy_settings';

export interface TracedUserProfile {
  email?: string;
  fullName?: string;
}

/**
 * Loads the email and full name reported on a trace for a user that has a profile.
 * Resolves to an empty profile when traces carry no user data or the profile cannot be read.
 */
export const loadTracedUserProfile = async ({
  userId,
  privacySettings,
  userProfile,
  logger,
}: {
  userId: string | undefined;
  privacySettings: TracingPrivacySettings;
  userProfile: Pick<UserProfileServiceStart, 'bulkGet'>;
  logger: Logger;
}): Promise<TracedUserProfile> => {
  const { enabled, includeUserData } = privacySettings;
  if (!enabled || !includeUserData || !isUserProfileId(userId)) {
    return {};
  }

  try {
    const [profile] = await userProfile.bulkGet({ uids: new Set([userId]) });
    if (!profile) {
      return {};
    }
    const { email, full_name: fullName } = profile.user;
    return {
      ...(email ? { email } : {}),
      ...(fullName ? { fullName } : {}),
    };
  } catch (error) {
    // Tracing must never fail the run it describes.
    logger.warn(`Failed to load the user profile for Agent Builder tracing: ${error.message}`);
    return {};
  }
};
