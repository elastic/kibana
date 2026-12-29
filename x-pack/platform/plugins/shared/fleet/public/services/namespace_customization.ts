/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NamespaceConflictWarning } from '../../common/types';
import { sendUpdatePackage } from '../hooks/use_request/epm';
import type { RequestError } from '../hooks';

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

export interface UpdateNamespaceCustomizationParams {
  pkgName: string;
  pkgVersion: string;
  /** The package's current `namespace_customization_enabled_for` list. */
  enabledFor: string[];
  namespace: string | undefined;
  /** Whether the namespace should be opted in to namespace index templates. */
  enabled: boolean;
}

export type UpdateNamespaceCustomizationResult =
  /** The namespace was already in the state asked for, or empty. No request was sent. */
  | { status: 'unchanged' }
  /** `warnings` lists the conflicting index templates the update reported. */
  | { status: 'updated'; warnings: NamespaceConflictWarning[] }
  | { status: 'failed'; error: RequestError };

/**
 * Opts a namespace in to or out of the package's namespace index templates. Shows no toasts, so
 * each caller decides what to tell the user.
 */
export const updateNamespaceCustomization = async ({
  pkgName,
  pkgVersion,
  enabledFor,
  namespace,
  enabled,
}: UpdateNamespaceCustomizationParams): Promise<UpdateNamespaceCustomizationResult> => {
  const nextEnabledFor = getNextNamespaceCustomizationEnabledFor(enabledFor, namespace, enabled);
  if (nextEnabledFor === undefined) {
    return { status: 'unchanged' };
  }

  const { data, error } = await sendUpdatePackage(pkgName, pkgVersion, {
    namespace_customization_enabled_for: nextEnabledFor,
  });
  if (error) {
    return { status: 'failed', error };
  }
  return { status: 'updated', warnings: data?.warnings ?? [] };
};
