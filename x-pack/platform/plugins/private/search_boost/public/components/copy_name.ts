/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_NAME_LENGTH } from '../../common/validation';

/**
 * The name suggested for a copy: `{name}-copy`, then `{name}-copy-2` and on, skipping names in use.
 * The name is made valid for a new one: characters it can't have become `-`, leading ones it can't
 * start with are dropped, such as the `_` of converted profiles, and it is cut to fit the length.
 */
export const getCopyName = (
  name: string,
  existing: ReadonlyArray<{ readonly name: string }>
): string => {
  const stem = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/^[^a-z0-9]+/, '');
  const taken = new Set(existing.map((item) => item.name));
  const withSuffix = (suffix: string) =>
    stem ? `${stem.slice(0, MAX_NAME_LENGTH - suffix.length)}${suffix}` : suffix.replace(/^-/, '');
  let candidate = withSuffix('-copy');
  for (let count = 2; taken.has(candidate); count++) {
    candidate = withSuffix(`-copy-${count}`);
  }
  return candidate;
};
