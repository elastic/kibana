/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { GitObjectType, HashAlgorithm } from './policy';

export function computeObjectId(
  hash: HashAlgorithm,
  type: GitObjectType,
  body: Uint8Array
): string {
  return createHash(hash).update(`${type} ${body.length}\0`).update(body).digest('hex');
}

export function computeDigest(hash: string, data: Uint8Array): Buffer {
  return createHash(hash).update(data).digest();
}
