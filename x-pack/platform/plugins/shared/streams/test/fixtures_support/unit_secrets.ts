/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every `{ credential: <name> }` reference in a unit, in order of first use. */
export const credentialNamesOf = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return [...new Set(value.flatMap(credentialNamesOf))];
  }
  if (!isRecord(value)) {
    return [];
  }

  const { credential } = value;
  const nested = Object.values(value).flatMap(credentialNamesOf);
  return [...new Set(typeof credential === 'string' ? [credential, ...nested] : nested)];
};

/**
 * Stand-in secret values for a recorded unit. The recording keeps the credential names but never
 * the values, and the replay mock ignores the sealed credentials, so any value stores the unit.
 */
export const dummySecretsFor = (unit: unknown): Record<string, string> =>
  Object.fromEntries(credentialNamesOf(unit).map((name) => [name, 'replayed-test-secret']));
