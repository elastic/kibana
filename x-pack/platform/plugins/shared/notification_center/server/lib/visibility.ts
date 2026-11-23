/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import { apiPrivileges } from '../../common/features';

/**
 * Who the caller is allowed to see notifications for.
 * Applied before collapse so it defines the set, not a copy inside it.
 */
export interface NotificationVisibility {
  /** Space the caller is currently in. */
  spaceId: string;
  /** Absent for API keys and other callers with no user profile. */
  profileUid?: string;
  /** All privilege: also include notifications that name no target user. */
  includeSystem: boolean;
}

/**
 * Space and audience clauses.
 *
 * A notification is in the current space when `space_ids` lists it, or when it
 * lists no spaces (visible everywhere). Notifications for other spaces are excluded.
 *
 * Read privilege matches `profile_uid`. All privilege also matches documents
 * with no `profile_uid`. A caller who is neither addressed nor an admin matches nothing.
 */
export const buildNotificationVisibilityFilters = (
  visibility: NotificationVisibility
): QueryDslQueryContainer[] => {
  const spaceFilter: QueryDslQueryContainer = {
    bool: {
      should: [
        { term: { space_ids: visibility.spaceId } },
        { bool: { must_not: { exists: { field: 'space_ids' } } } },
      ],
      minimum_should_match: 1,
    },
  };

  const audience: QueryDslQueryContainer[] = [];
  if (visibility.profileUid) {
    audience.push({ term: { profile_uid: visibility.profileUid } });
  }
  if (visibility.includeSystem) {
    audience.push({ bool: { must_not: { exists: { field: 'profile_uid' } } } });
  }

  const audienceFilter: QueryDslQueryContainer =
    audience.length === 0
      ? { match_none: {} }
      : { bool: { should: audience, minimum_should_match: 1 } };

  return [spaceFilter, audienceFilter];
};

/** Resolve visibility from the caller's space, profile, and feature privileges. */
export const resolveNotificationVisibility = (
  request: KibanaRequest,
  security: SecurityServiceStart
): NotificationVisibility => {
  const profileUid = security.authc.getCurrentUser(request)?.profile_uid;
  return {
    spaceId: request.spaceId,
    ...(profileUid && { profileUid }),
    includeSystem: request.authzResult?.[apiPrivileges.readSystemNotifications] === true,
  };
};
