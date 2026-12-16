/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExportProviderKeyDestinationMismatch } from '../../../../common/endpoint/service/response_actions/export_providers';
import type {
  ExportProvider,
  ExportProviderKeyStatusItem,
} from '../../../../common/endpoint/types';
import type { ExportProviderKeyMetadata } from './types';

export interface GetExportProviderKeyStatusOptions {
  provider: ExportProvider;
  packagePolicyId: string;
  /** Metadata of the referenced keys, as returned by `getKeyMetadata` */
  keyMetadata: Map<string, ExportProviderKeyMetadata>;
  isEncryptionAvailable: boolean;
}

/** Tells whether an export provider's stored key can be used by the given policy; never returns key material. */
export const getExportProviderKeyStatus = ({
  provider,
  packagePolicyId,
  keyMetadata,
  isEncryptionAvailable,
}: GetExportProviderKeyStatusOptions): ExportProviderKeyStatusItem => {
  const { id: providerId, credentials } = provider;

  if (!credentials || credentials.type !== 'account_key') {
    return { provider_id: providerId, status: 'missing' };
  }

  if (!isEncryptionAvailable) {
    return { provider_id: providerId, status: 'unusable', reason: 'encryption_unavailable' };
  }

  const metadata = keyMetadata.get(credentials.key_id);

  if (!metadata) {
    return { provider_id: providerId, status: 'unusable', reason: 'key_not_found' };
  }

  if (metadata.package_policy_id !== packagePolicyId) {
    return { provider_id: providerId, status: 'unusable', reason: 'other_policy' };
  }

  const destinationField = getExportProviderKeyDestinationMismatch(metadata, provider);

  if (destinationField) {
    return {
      provider_id: providerId,
      status: 'unusable',
      reason: 'other_destination',
      destination_field: destinationField,
    };
  }

  return { provider_id: providerId, status: 'stored' };
};
