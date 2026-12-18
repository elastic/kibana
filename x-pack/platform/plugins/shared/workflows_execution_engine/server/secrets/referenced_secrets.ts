/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { analyzeSecretsInText } from '@kbn/workflows-yaml';
import type { SecretsInText } from '@kbn/workflows-yaml';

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
export const usesSecrets = (value: unknown): boolean =>
  collectStrings(value).some((text) => analyzeSecretsInText(text) !== undefined);

/**
 * Returns how the templates of a value use secrets, as the rules of `@kbn/workflows-yaml` read
 * them: each name once, and whether any template transforms a secret.
 */
export const findReferencedSecrets = (value: unknown): SecretsInText => {
  const uses = collectStrings(value).flatMap((text) => analyzeSecretsInText(text) ?? []);
  return {
    names: [...new Set(uses.flatMap(({ names }) => names))],
    transformsSecrets: uses.some(({ transformsSecrets }) => transformsSecrets),
  };
};
