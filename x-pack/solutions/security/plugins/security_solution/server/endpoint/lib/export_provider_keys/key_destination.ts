/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExportProviderKeyMetadata } from './types';

/** The provider fields a key object is bound to */
export type ExportProviderKeyDestinationField = 'account_name' | 'container' | 'service_url';

/**
 * The first destination field where `provider` differs from what `key` was saved for, or
 * `undefined` when they match. An absent `service_url` only matches an absent one, and a non-string
 * value (from an unvalidated policy) counts as different.
 */
export const getExportProviderKeyDestinationMismatch = (
  key: Pick<ExportProviderKeyMetadata, 'account_name' | 'container' | 'service_url'>,
  provider: { account_name?: unknown; container?: unknown; service_url?: unknown }
): ExportProviderKeyDestinationField | undefined => {
  if (provider.account_name !== key.account_name) {
    return 'account_name';
  }

  if (provider.container !== key.container) {
    return 'container';
  }

  if ((provider.service_url ?? null) !== (key.service_url ?? null)) {
    return 'service_url';
  }

  return undefined;
};
