/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { GitReaderError } from './errors';
export type { GitReaderErrorCode } from './errors';
export { readBundle, readPackStream } from './bundle';
export type { Bundle, BundleHeader, PackObject } from './bundle';
export { parseCommit, parseTag, parseTree } from './objects';
export type { CommitObject, TagObject, TreeEntry } from './objects';
export { computeObjectId } from './object_id';
export { STRICT_STATIC_POLICY, createRepoPolicy } from './policy';
export type { GitObjectType, HashAlgorithm, ReaderPolicy } from './policy';
export { verifySshSignature } from './ssh_signature';
