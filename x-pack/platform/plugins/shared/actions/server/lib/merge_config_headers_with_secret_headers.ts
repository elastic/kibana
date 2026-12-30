/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export function mergeConfigHeadersWithSecretHeaders(
  configHeaders?: Record<string, string> | null,
  secretHeaders?: Record<string, string> | null
): Record<string, string> {
  return {
    ...(configHeaders ?? {}),
    ...(secretHeaders ?? {}),
  };
}

/** Returns the names of a connector's secret headers, so redirects can drop them. */
export const getSecretHeaderNames = (secretHeaders?: Record<string, string> | null): string[] =>
  Object.keys(secretHeaders ?? {});

/**
 * Returns the names of the secret headers a request still sends with their secret value, so a
 * redirect does not drop a public header that only shares its name with an unused secret header.
 */
export const getSentSecretHeaderNames = (
  secretHeaders: Record<string, string> | null | undefined,
  sentHeaders: Record<string, unknown> | null | undefined
): string[] => {
  // Axios trims names and ignores case, but which of several spellings it sends depends on its
  // merge order, so a secret stays marked while any spelling of its name still carries it.
  const sentValues = new Map<string, unknown[]>();
  for (const [name, value] of Object.entries(sentHeaders ?? {})) {
    const key = name.trim().toLowerCase();
    sentValues.set(key, [...(sentValues.get(key) ?? []), value]);
  }
  return Object.entries(secretHeaders ?? {})
    .filter(([name, value]) => sentValues.get(name.trim().toLowerCase())?.includes(value))
    .map(([name]) => name);
};
