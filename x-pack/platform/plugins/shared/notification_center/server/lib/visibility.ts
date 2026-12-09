/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import { ALL_SPACES } from '../../common/notification_schema';
import { apiPrivileges } from '../api_privileges';

/**
 * Who the caller is allowed to see notifications for.
 * Applied before collapse so it defines the set, not a copy inside it.
 */
export interface NotificationVisibility {
  /** Space the caller is currently in. */
  spaceId: string;
  /** Absent for API keys and other callers with no user profile. */
  profileUid?: string;
  /**
   * Also include notifications that name no target user. Granted to superusers and to
   * callers with the All privilege (`update_notifications`).
   */
  includeSystem: boolean;
}

/**
 * Space and audience clauses.
 *
 * A notification is in the current space when `space_ids` lists it or lists `*` (all spaces).
 * Notifications for other spaces are excluded.
 *
 * A regular user matches `profile_uid`. A superuser, or a caller with the All privilege,
 * also matches documents with no `profile_uid`. A caller who is neither addressed nor
 * allowed to see system notifications matches nothing.
 */
export const buildNotificationVisibilityFilters = (
  visibility: NotificationVisibility
): QueryDslQueryContainer[] => {
  const spaceFilter: QueryDslQueryContainer = {
    terms: { space_ids: [visibility.spaceId, ALL_SPACES] },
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

/**
 * Roles treated as admin. `system_indices_superuser` is the superset role local serverless dev
 * clusters authenticate with. `admin` is the project admin role on serverless and cloud realms.
 */
const SUPERUSER_ROLES = ['superuser', 'system_indices_superuser', 'admin'];

/** Resolve visibility from the caller's space, profile, superuser role, and All privilege. */
export const resolveNotificationVisibility = (
  request: KibanaRequest,
  security: SecurityServiceStart
): NotificationVisibility => {
  const user = security.authc.getCurrentUser(request);
  const profileUid = user?.profile_uid;
  const hasAllPrivilege = request.authzResult?.[apiPrivileges.updateNotifications] === true;
  return {
    spaceId: request.spaceId,
    ...(profileUid && { profileUid }),
    includeSystem:
      hasAllPrivilege || SUPERUSER_ROLES.some((role) => user?.roles?.includes(role)),
  };
};
