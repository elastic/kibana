/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import { NOTIFICATION_REGISTRY } from '../../common/notification_registry';
import { ALL_SPACES } from '../../common/notification_schema';
import { apiPrivileges } from '../api_privileges';
import {
  resolveDeniedTypes,
  resolveGrantedTypes,
  type NotificationTypeRef,
} from './type_privileges';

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
   * Also include notifications that name no target user. Set for callers who hold the
   * All privilege (`update_notifications`), which superusers get through the security plugin.
   */
  includeSystem: boolean;
  /**
   * Registry types the caller's privileges do not unlock (`visible_with_privilege`). Excluded
   * before collapse and before the result cap, so gated documents never use up a reader's window.
   */
  deniedTypes: readonly NotificationTypeRef[];
  /**
   * Gated registry types the caller's privileges unlock. A gated type is its own audience for
   * system documents: those naming no user are visible to everyone the gate lets through, not only
   * to callers with the All privilege.
   */
  grantedTypes: readonly NotificationTypeRef[];
}

/**
 * Space and audience clauses.
 *
 * A notification is in the current space when `space_ids` lists it or lists `*` (all spaces).
 * Notifications for other spaces are excluded.
 *
 * A regular user matches `profile_uid`. A caller with the All privilege also matches documents
 * with no `profile_uid`. A caller who is neither addressed nor allowed to see system
 * notifications matches nothing. Types gated by a privilege the caller lacks are dropped, and
 * system documents of a gated type are visible to callers the gate lets through.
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
  for (const { namespace, type } of visibility.grantedTypes) {
    audience.push({
      bool: {
        filter: [{ term: { namespace } }, { term: { type } }],
        must_not: { exists: { field: 'profile_uid' } },
      },
    });
  }

  const audienceFilter: QueryDslQueryContainer =
    audience.length === 0
      ? { match_none: {} }
      : { bool: { should: audience, minimum_should_match: 1 } };

  const filters = [spaceFilter, audienceFilter];
  if (visibility.deniedTypes.length > 0) {
    filters.push({
      bool: {
        must_not: visibility.deniedTypes.map(({ namespace, type }) => ({
          bool: { filter: [{ term: { namespace } }, { term: { type } }] },
        })),
      },
    });
  }
  return filters;
};

/**
 * Resolve visibility from the caller's space, profile, and All privilege. Superusers hold the
 * privilege through the security plugin, so no role names are matched here.
 */
export const resolveNotificationVisibility = (
  request: KibanaRequest,
  security: SecurityServiceStart
): NotificationVisibility => {
  const profileUid = security.authc.getCurrentUser(request)?.profile_uid;
  const hasAllPrivilege = request.authzResult?.[apiPrivileges.updateNotifications] === true;
  return {
    spaceId: request.spaceId,
    ...(profileUid && { profileUid }),
    includeSystem: hasAllPrivilege,
    deniedTypes: resolveDeniedTypes(NOTIFICATION_REGISTRY, request.authzResult),
    grantedTypes: resolveGrantedTypes(NOTIFICATION_REGISTRY, request.authzResult),
  };
};
