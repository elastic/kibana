/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExportProvider } from '../../../../common/endpoint/types';
import { getExportProviderKeyStatus } from './get_export_provider_key_status';
import type { ExportProviderKeyMetadata } from './types';

const POLICY_ID = 'policy-1';
const KEY_ID = 'key-1';

const provider: ExportProvider = {
  id: 'azure-1',
  type: 'azure_blob',
  account_name: 'acct',
  container: 'dumps',
  credentials: { type: 'account_key', key_id: KEY_ID },
};

const metadata: ExportProviderKeyMetadata = {
  id: KEY_ID,
  package_policy_id: POLICY_ID,
  account_name: 'acct',
  container: 'dumps',
  created_at: '2026-01-01T00:00:00.000Z',
};

const getStatus = ({
  providerOverrides = {},
  metadataOverrides = {},
  keyMetadata,
  isEncryptionAvailable = true,
}: {
  providerOverrides?: Partial<ExportProvider>;
  metadataOverrides?: Partial<ExportProviderKeyMetadata>;
  keyMetadata?: Map<string, ExportProviderKeyMetadata>;
  isEncryptionAvailable?: boolean;
} = {}) =>
  getExportProviderKeyStatus({
    provider: { ...provider, ...providerOverrides },
    packagePolicyId: POLICY_ID,
    keyMetadata: keyMetadata ?? new Map([[KEY_ID, { ...metadata, ...metadataOverrides }]]),
    isEncryptionAvailable,
  });

describe('getExportProviderKeyStatus', () => {
  it('is missing when the provider has no credentials', () => {
    expect(getStatus({ providerOverrides: { credentials: undefined } })).toEqual({
      provider_id: 'azure-1',
      status: 'missing',
    });
  });

  it('is missing without credentials even when encryption is unavailable', () => {
    expect(
      getStatus({ providerOverrides: { credentials: undefined }, isEncryptionAvailable: false })
    ).toEqual({ provider_id: 'azure-1', status: 'missing' });
  });

  it('is unusable when encryption is unavailable', () => {
    expect(getStatus({ isEncryptionAvailable: false })).toEqual({
      provider_id: 'azure-1',
      status: 'unusable',
      reason: 'encryption_unavailable',
    });
  });

  it('reports encryption_unavailable before key_not_found', () => {
    expect(getStatus({ keyMetadata: new Map(), isEncryptionAvailable: false })).toEqual(
      expect.objectContaining({ reason: 'encryption_unavailable' })
    );
  });

  it('is unusable when the key is not found', () => {
    expect(getStatus({ keyMetadata: new Map() })).toEqual({
      provider_id: 'azure-1',
      status: 'unusable',
      reason: 'key_not_found',
    });
  });

  it('is unusable when another policy owns the key', () => {
    expect(getStatus({ metadataOverrides: { package_policy_id: 'other' } })).toEqual({
      provider_id: 'azure-1',
      status: 'unusable',
      reason: 'other_policy',
    });
  });

  it('reports other_policy before other_destination', () => {
    expect(
      getStatus({ metadataOverrides: { package_policy_id: 'other', container: 'elsewhere' } })
    ).toEqual({ provider_id: 'azure-1', status: 'unusable', reason: 'other_policy' });
  });

  it.each([
    ['account_name', { account_name: 'other-acct' }],
    ['container', { container: 'other-container' }],
  ] as const)('is unusable when the %s differs', (field, metadataOverrides) => {
    expect(getStatus({ metadataOverrides })).toEqual({
      provider_id: 'azure-1',
      status: 'unusable',
      reason: 'other_destination',
      destination_field: field,
    });
  });

  it('flags service_url when only the provider has one', () => {
    expect(
      getStatus({ providerOverrides: { service_url: 'https://a.blob.core.windows.net' } })
    ).toEqual(
      expect.objectContaining({ reason: 'other_destination', destination_field: 'service_url' })
    );
  });

  it('flags service_url when only the key has one', () => {
    expect(
      getStatus({ metadataOverrides: { service_url: 'https://a.blob.core.windows.net' } })
    ).toEqual(
      expect.objectContaining({ reason: 'other_destination', destination_field: 'service_url' })
    );
  });

  it('is stored when neither has a service_url', () => {
    expect(getStatus()).toEqual({ provider_id: 'azure-1', status: 'stored' });
  });

  it('is stored when the service_urls match', () => {
    const serviceUrl = 'https://a.blob.core.windows.net';
    expect(
      getStatus({
        providerOverrides: { service_url: serviceUrl },
        metadataOverrides: { service_url: serviceUrl },
      })
    ).toEqual({ provider_id: 'azure-1', status: 'stored' });
  });
});
