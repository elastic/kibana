/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecretMetadata } from '@kbn/secrets';

export const createSecretMetadataMock = (
  name: string,
  overrides: Partial<SecretMetadata> = {}
): SecretMetadata => ({
  name,
  createdBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});
