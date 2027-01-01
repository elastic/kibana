/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Privilege, PrivilegeSet } from '@kbn/core-http-server';
import type { NotificationNamespaceDefinition } from '../../common/notification_registry_types';

type Registry = Readonly<Record<string, NotificationNamespaceDefinition>>;
type AuthzResult = Readonly<Record<string, boolean>> | undefined;

export interface NotificationTypeRef {
  namespace: string;
  type: string;
}

const leavesOf = (declaration: Privilege | PrivilegeSet): Privilege[] => {
  if (typeof declaration === 'string') {
    return [declaration];
  }
  const entries = [...(declaration.anyRequired ?? []), ...(declaration.allRequired ?? [])];
  return entries.flatMap((entry) =>
    typeof entry === 'string' ? [entry] : 'allOf' in entry ? entry.allOf : entry.anyOf
  );
};

/**
 * Every privilege name any registry type gates on. Routes report these through
 * `extendedPrivileges`, which takes names only, so sets are flattened to their leaves. The union
 * is the list of questions to ask the caller, not a requirement: types without a declaration
 * need none and are never blocked by it.
 */
export const collectLeafPrivileges = (registry: Registry): Privilege[] => {
  const leaves = new Set<Privilege>();
  for (const { types } of Object.values(registry)) {
    for (const { visible_with_privilege: declaration } of Object.values(types)) {
      if (declaration !== undefined) {
        leavesOf(declaration).forEach((leaf) => leaves.add(leaf));
      }
    }
  }
  return [...leaves];
};

/**
 * Whether the caller's `authzResult` satisfies one declaration. A privilege the result does not
 * mention counts as not held, so an unknown name fails closed. A set needs every section it
 * defines to hold, and an empty set holds nothing.
 */
export const isSatisfiedBy = (declaration: Privilege | PrivilegeSet, authzResult: AuthzResult) => {
  const holds = (privilege: Privilege) => authzResult?.[privilege] === true;
  if (typeof declaration === 'string') {
    return holds(declaration);
  }
  const { anyRequired, allRequired } = declaration;
  if (!anyRequired?.length && !allRequired?.length) {
    return false;
  }
  const anyHolds =
    !anyRequired?.length ||
    anyRequired.some((entry) =>
      typeof entry === 'string' ? holds(entry) : entry.allOf.every(holds)
    );
  const allHold =
    !allRequired?.length ||
    allRequired.every((entry) =>
      typeof entry === 'string' ? holds(entry) : entry.anyOf.some(holds)
    );
  return anyHolds && allHold;
};

/** The `(namespace, type)` pairs this caller cannot see, known before any search runs. */
export const resolveDeniedTypes = (
  registry: Registry,
  authzResult: AuthzResult
): NotificationTypeRef[] =>
  Object.entries(registry).flatMap(([namespace, { types }]) =>
    Object.entries(types)
      .filter(
        ([, { visible_with_privilege: declaration }]) =>
          declaration !== undefined && !isSatisfiedBy(declaration, authzResult)
      )
      .map(([type]) => ({ namespace, type }))
  );

/** The gated `(namespace, type)` pairs this caller's privileges unlock. */
export const resolveGrantedTypes = (
  registry: Registry,
  authzResult: AuthzResult
): NotificationTypeRef[] =>
  Object.entries(registry).flatMap(([namespace, { types }]) =>
    Object.entries(types)
      .filter(
        ([, { visible_with_privilege: declaration }]) =>
          declaration !== undefined && isSatisfiedBy(declaration, authzResult)
      )
      .map(([type]) => ({ namespace, type }))
  );

/**
 * Registry privilege names no Kibana feature registers as an API privilege. A typo here would
 * silently deny the type to everyone, so start logs a warning for it instead.
 */
export const findUnregisteredPrivileges = (
  registry: Registry,
  registered: ReadonlySet<Privilege>
): Privilege[] => collectLeafPrivileges(registry).filter((leaf) => !registered.has(leaf));
