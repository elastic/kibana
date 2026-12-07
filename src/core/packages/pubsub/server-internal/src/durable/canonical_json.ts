/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

const isJsonObject = (value: Json): value is { readonly [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const canonicalize = (value: Json): Json => {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (!isJsonObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonicalize(value[key])])
  );
};

/** sha256 of serialized JSON with object keys sorted, so that key order does not change the hash. */
export const hashCanonicalJson = (serialized: string): string =>
  createHash('sha256')
    .update(JSON.stringify(canonicalize(JSON.parse(serialized))))
    .digest('hex');
