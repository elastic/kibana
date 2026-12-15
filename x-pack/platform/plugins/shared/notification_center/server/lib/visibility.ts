/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from "@elastic/elasticsearch/lib/api/types";
import type { KibanaRequest, SecurityServiceStart } from "@kbn/core/server";
import { ALL_SPACES } from "../../common/notification_schema";
import { resolveTypeAccess, type NotificationTypeKey } from "./type_privileges";

/**
 * Who the caller is allowed to see notifications for.
 * Applied before collapse so it defines the set, not a copy inside it.
 */
export interface NotificationVisibility {
  /** Space the caller is currently in. */
  spaceId: string;
  /** Absent for API keys and other callers with no user profile. */
  profileUid?: string;
  /** Superuser: also include notifications that name no target user (system/Elastic). */
  includeSystem: boolean;
  /** Gated types the caller holds the privilege for: their no-user notifications are visible. */
  visibleGatedTypes?: NotificationTypeKey[];
  /** Gated types the caller lacks the privilege for: hidden even when addressed to them. */
  hiddenGatedTypes?: NotificationTypeKey[];
}

const typeClause = ({ namespace, type }: NotificationTypeKey): QueryDslQueryContainer => ({
  bool: { filter: [{ term: { namespace } }, { term: { type } }] },
});

/**
 * Space and audience clauses.
 *
 * A notification is in the current space when `space_ids` lists it or lists `*` (all spaces).
 * Notifications for other spaces are excluded.
 *
 * A regular user matches `profile_uid`. A superuser also matches documents with no
 * `profile_uid`. A caller who is neither addressed nor an admin matches nothing.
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
    audience.push({ bool: { must_not: { exists: { field: "profile_uid" } } } });
  } else {
    // Types gated by a privilege reach everyone who holds it, with no user named.
    for (const gated of visibility.visibleGatedTypes ?? []) {
      audience.push({
        bool: {
          filter: [typeClause(gated)],
          must_not: { exists: { field: "profile_uid" } },
        },
      });
    }
  }

  const audienceFilter: QueryDslQueryContainer =
    audience.length === 0
      ? { match_none: {} }
      : { bool: { should: audience, minimum_should_match: 1 } };

  const hidden = visibility.hiddenGatedTypes ?? [];
  return [
    spaceFilter,
    audienceFilter,
    ...(hidden.length
      ? [{ bool: { must_not: hidden.map(typeClause) } } as QueryDslQueryContainer]
      : []),
  ];
};

/**
 * Roles treated as admin. `system_indices_superuser` is the superset role local serverless dev
 * clusters authenticate with. `admin` is the project admin role on serverless and cloud realms.
 */
const SUPERUSER_ROLES = ["superuser", "system_indices_superuser", "admin"];

/** Resolve visibility from the caller's space, profile, and superuser role. */
export const resolveNotificationVisibility = (
  request: KibanaRequest,
  security: SecurityServiceStart,
  typeAccess = resolveTypeAccess(request.authzResult)
): NotificationVisibility => {
  const user = security.authc.getCurrentUser(request);
  const profileUid = user?.profile_uid;
  return {
    ...(typeAccess.visible.length > 0 && { visibleGatedTypes: typeAccess.visible }),
    ...(typeAccess.hidden.length > 0 && { hiddenGatedTypes: typeAccess.hidden }),
    spaceId: request.spaceId,
    ...(profileUid && { profileUid }),
    includeSystem: SUPERUSER_ROLES.some((role) => user?.roles?.includes(role)),
  };
};
