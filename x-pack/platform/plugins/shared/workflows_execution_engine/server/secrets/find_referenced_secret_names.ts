/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { analyzeSecretsInText } from '@kbn/workflows-yaml';

// Any word `secrets`, even after a `.`: only the Liquid parser can tell `inputs.secrets.token`
// from `(0..secrets.token)`, so this quick check must find at least what the parser finds.
const SECRETS_VARIABLE = /\bsecrets\b/;

const collectStrings = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
};

/** Fast check on parsed values so runs with no mention of `secrets` skip template parsing. */
export const mentionsSecrets = (value: unknown): boolean =>
  collectStrings(value).some((text) => SECRETS_VARIABLE.test(text));

/**
 * Returns the names written as `secrets.<name>` in the templates of a value, as the rules of
 * `@kbn/workflows-yaml` read them.
 */
export const findReferencedSecretNames = (template: unknown): string[] => [
  ...new Set(collectStrings(template).flatMap((text) => analyzeSecretsInText(text)?.names ?? [])),
];
