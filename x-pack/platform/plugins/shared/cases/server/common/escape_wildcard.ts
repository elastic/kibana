/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Escapes the characters an Elasticsearch `wildcard` pattern treats as special, so they match literally. */
export const escapeWildcard = (value: string): string =>
  value.replace(/[\\*?]/g, (char) => `\\${char}`);
