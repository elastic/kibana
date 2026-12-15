/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Privilege, PrivilegeSet } from '@kbn/core-http-server';
import { NOTIFICATION_REGISTRY } from '../../common/notification_registry';
import type { NotificationNamespaceDefinition } from '../../common/notification_registry_types';
import { apiPrivileges } from '../api_privileges';

/** A registered `(namespace, type)` pair. */
export interface NotificationTypeKey {
  namespace: string;
  type: string;
}

/** A registered type that declares `visible_with_privilege`. */
export interface GatedNotificationType extends NotificationTypeKey {
  privilege: Privilege | PrivilegeSet;
}

/** Result of checking the caller against every gated type. Empty lists mean no gating applies. */
export interface TypeAccess {
  visible: NotificationTypeKey[];
  hidden: NotificationTypeKey[];
}

type Registry = Readonly<Record<string, NotificationNamespaceDefinition>>;

/** Every leaf privilege name in a privilege or privilege set, including nested `anyOf`/`allOf`. */
export const flattenPrivilegeLeaves = (privilege: Privilege | PrivilegeSet): Privilege[] => {
  if (typeof privilege === 'string') {
    return [privilege];
  }
  const entries = [...(privilege.anyRequired ?? []), ...(privilege.allRequired ?? [])];
  return entries.flatMap((entry) =>
    typeof entry === 'string' ? [entry] : [...('anyOf' in entry ? entry.anyOf : entry.allOf)]
  );
};

/**
 * Whether the caller holds the privilege. A name missing from `authzResult` counts as not held,
 * so a mistyped or unregistered privilege hides the type rather than exposing it.
 */
export const hasPrivilege = (
  privilege: Privilege | PrivilegeSet,
  authzResult: Readonly<Record<string, boolean>> = {}
): boolean => {
  const held = (name: Privilege) => authzResult[name] === true;
  if (typeof privilege === 'string') {
    return held(privilege);
  }
  const { anyRequired, allRequired } = privilege;
  if (!anyRequired?.length && !allRequired?.length) {
    return false;
  }
  const anyOk =
    !anyRequired?.length ||
    anyRequired.some((entry) => (typeof entry === 'string' ? held(entry) : entry.allOf.every(held)));
  const allOk =
    !allRequired?.length ||
    allRequired.every((entry) => (typeof entry === 'string' ? held(entry) : entry.anyOf.some(held)));
  return anyOk && allOk;
};

/** Types in the registry that declare `visible_with_privilege`. */
export const collectGatedTypes = (registry: Registry): GatedNotificationType[] =>
  Object.entries(registry).flatMap(([namespace, definition]) =>
    Object.entries(definition.types).flatMap(([type, { visible_with_privilege: privilege }]) =>
      privilege ? [{ namespace, type, privilege }] : []
    )
  );

/**
 * Union of every leaf privilege the registry names. The route reports these on
 * `request.authzResult` without enforcing them. Throws when a type names the route's own required
 * privilege, which core would reject at route registration anyway.
 */
export const collectGatedPrivileges = (gated: readonly GatedNotificationType[]): Privilege[] => {
  const names = new Set(gated.flatMap(({ privilege }) => flattenPrivilegeLeaves(privilege)));
  if (names.has(apiPrivileges.readNotifications)) {
    throw new Error(
      `visible_with_privilege cannot name ${apiPrivileges.readNotifications}; it is already required by the routes`
    );
  }
  return [...names];
};

export const GATED_NOTIFICATION_TYPES = collectGatedTypes(NOTIFICATION_REGISTRY);

/** Static, built at module load. Empty at v1, in which case the route omits it. */
export const REGISTRY_EXTENDED_PRIVILEGES = collectGatedPrivileges(GATED_NOTIFICATION_TYPES);

/** Split the gated types by whether the caller holds the privilege each one names. */
export const resolveTypeAccess = (
  authzResult: Readonly<Record<string, boolean>> | undefined,
  gated: readonly GatedNotificationType[] = GATED_NOTIFICATION_TYPES
): TypeAccess => {
  const access: TypeAccess = { visible: [], hidden: [] };
  for (const { namespace, type, privilege } of gated) {
    (hasPrivilege(privilege, authzResult) ? access.visible : access.hidden).push({
      namespace,
      type,
    });
  }
  return access;
};
