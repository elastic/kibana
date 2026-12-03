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
 * Returns the names of the secret headers a request actually sends with their secret value, so a
 * redirect does not drop a public header that only shares its name with an unused secret header.
 */
export const getSentSecretHeaderNames = (
  secretHeaders: Record<string, string> | null | undefined,
  sentHeaders: Record<string, unknown> | null | undefined
): string[] => {
  // Axios matches header names after trimming and ignoring case, and the last value set wins.
  const sentValues = new Map<string, unknown>();
  for (const [name, value] of Object.entries(sentHeaders ?? {})) {
    sentValues.set(name.trim().toLowerCase(), value);
  }
  return Object.entries(secretHeaders ?? {})
    .filter(([name, value]) => sentValues.get(name.trim().toLowerCase()) === value)
    .map(([name]) => name);
};
