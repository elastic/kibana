/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConflictType, NamespaceConflictWarning } from '../types';

/**
 * What a conflicting index template means for the namespace index template Fleet creates:
 * - `blocked`: the namespace index template has no effect for the data stream.
 * - `overridden`: the namespace index template applies, and the existing template stops applying.
 */
export type NamespaceConflictOutcome = 'blocked' | 'overridden';

/**
 * The outcome of each conflict type. A record over every type, so a new type fails to compile
 * here instead of being counted as one of the two by default.
 */
export const NAMESPACE_CONFLICT_OUTCOME: Record<ConflictType, NamespaceConflictOutcome> = {
  // An existing template has a higher priority than the namespace one, or the same priority so the
  // namespace one is not created: either way the namespace index template has no effect.
  overrides_fleet: 'blocked',
  blocked_by_same_priority: 'blocked',
  // The namespace index template has a higher priority than an existing custom one, which stops
  // applying.
  overridden_by_fleet: 'overridden',
};

/**
 * The outcome of a conflict type. A type from a newer server than this client knows counts as
 * `blocked`, the cautious reading.
 */
export const getNamespaceConflictOutcome = (conflictType: ConflictType): NamespaceConflictOutcome =>
  NAMESPACE_CONFLICT_OUTCOME[conflictType] ?? 'blocked';

/** The data streams with at least one conflicting template of the given outcome. */
export const getDataStreamsWithConflictOutcome = (
  warnings: NamespaceConflictWarning[],
  outcome: NamespaceConflictOutcome
): string[] =>
  warnings
    .filter(({ conflictingTemplates }) =>
      conflictingTemplates.some(
        ({ conflictType }) => getNamespaceConflictOutcome(conflictType) === outcome
      )
    )
    .map(({ dataStreamName }) => dataStreamName);

/**
 * The package's `namespace_customization_enabled_for` list with the namespace opted in or out.
 * Returns `undefined` when there is nothing to change: the namespace is empty, or it is already
 * in the state asked for.
 */
export const getNextNamespaceCustomizationEnabledFor = (
  enabledFor: string[],
  namespace: string | undefined,
  enabled: boolean
): string[] | undefined => {
  const trimmed = namespace?.trim();
  if (!trimmed) {
    return undefined;
  }
  const isEnabled = enabledFor.includes(trimmed);
  if (enabled && !isEnabled) {
    return [...enabledFor, trimmed];
  }
  if (!enabled && isEnabled) {
    return enabledFor.filter((ns) => ns !== trimmed);
  }
  return undefined;
};
