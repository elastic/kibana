/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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
