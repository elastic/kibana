/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export class GitReaderError extends Error {
  constructor(
    public readonly code: GitReaderErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'GitReaderError';
  }
}

export type GitReaderErrorCode =
  | 'malformed_bundle'
  | 'malformed_pack'
  | 'malformed_object'
  | 'unsupported_object_type'
  | 'policy_violation'
  | 'checksum_mismatch'
  | 'unexpected_object'
  | 'signature_invalid'
  | 'unsupported_signature';
