/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * DEMO ONLY, not for merge: prepends `prefix` to the key unless it is already there, so users can
 * paste the bare token while a stored full value (`<prefix><key>`) keeps working unchanged.
 */
// Kept out of api_key_header.ts: auth type files are `export *`ed and every export is registered
// as an auth type.
export const withValuePrefix = (prefix: string, value: string): string => {
  const trimmed = value.trim();
  if (trimmed.length === 0) return trimmed;
  return trimmed.toLowerCase().startsWith(prefix.toLowerCase()) ? trimmed : `${prefix}${trimmed}`;
};
