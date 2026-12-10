/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** A connector's auth default, when it's a non-empty string. */
export const stringDefault = (
  defaults: Readonly<Record<string, unknown>>,
  key: string
): string | undefined => {
  const value = defaults[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
};
