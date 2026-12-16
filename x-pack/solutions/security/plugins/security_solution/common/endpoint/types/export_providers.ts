/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EXPORT_PROVIDER_TYPES,
  ExportProviderKeyDestinationField,
} from '../service/response_actions/export_providers';

export type ExportProviderType = (typeof EXPORT_PROVIDER_TYPES)[number];

/**
 * Points at the stored storage account key of an export provider. The key itself never goes into
 * the policy; set it with `PUT EXPORT_PROVIDER_KEY_ROUTE`.
 */
export interface ExportProviderAccountKeyReference {
  type: 'account_key';
  /** Id of the `security:endpoint-export-provider-key` saved object. Not secret. */
  key_id: string;
}

/**
 * Read by Kibana only; Endpoint ignores it. Other credential types (e.g. identity federation) would
 * join this union later.
 */
export type ExportProviderCredentials = ExportProviderAccountKeyReference;

/** An export provider backed by an Azure Blob Storage container. */
export interface AzureBlobExportProvider {
  /** Name the admin chose; what `--export <id>` uses. Renaming a provider changes it in place */
  id: string;
  type: 'azure_blob';
  account_name: string;
  container: string;
  /**
   * Optional; Endpoint defaults to https://<account_name>.blob.core.windows.net. Only Azure Blob
   * Storage hosts (`AZURE_BLOB_SERVICE_URL_HOST_SUFFIXES`) are accepted.
   */
  service_url?: string;
  /** Reference to the stored storage account key; absent until a key is set */
  credentials?: ExportProviderCredentials;
}

// The union grows with S3 support (elastic/security-team#20836).
export type ExportProvider = AzureBlobExportProvider;

/** The `response_actions` settings of a policy's OS-specific config. */
export interface PolicyResponseActionsConfig {
  /**
   * Readonly so that `Immutable<PolicyConfig>` (UI store) stays assignable to `PolicyConfig`;
   * use `setExportProviders()` to change the list.
   */
  export_providers?: readonly ExportProvider[];
}

/** What the console may see about a provider. Never credentials or service_url. */
export interface ExportProviderSummary {
  id: string;
  type: ExportProviderType;
  account_name: string;
  container: string;
}

/** Response of the internal `EXPORT_PROVIDERS_ROUTE` API. */
export interface ExportProvidersApiResponse {
  data: ExportProviderSummary[];
}

/**
 * `stored`: an export can use the key. `missing`: the provider has no key reference. `unusable`:
 * it has one, but an export would refuse the key.
 */
export type ExportProviderKeyStatus = 'stored' | 'missing' | 'unusable';

export type ExportProviderKeyUnusableReason =
  | 'encryption_unavailable'
  | 'key_not_found'
  | 'other_policy'
  | 'other_destination';

export interface ExportProviderKeyStatusItem {
  provider_id: string;
  status: ExportProviderKeyStatus;
  /** Only when `status` is `unusable` */
  reason?: ExportProviderKeyUnusableReason;
  /** Only when `reason` is `other_destination` */
  destination_field?: ExportProviderKeyDestinationField;
}

/** Response of the internal `EXPORT_PROVIDER_KEY_STATUS_ROUTE` API: one item per provider, in order */
export interface ExportProviderKeyStatusResponse {
  items: ExportProviderKeyStatusItem[];
}
