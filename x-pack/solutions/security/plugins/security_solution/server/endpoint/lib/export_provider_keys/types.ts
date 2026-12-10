/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger } from '@kbn/core/server';
import type { ExportProvider } from '../../../../common/endpoint/types';

/** Attributes of an `EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE` object. The object is never updated. */
export interface ExportProviderKeyAttributes {
  /** Owner package policy. In AAD. Mapped, to find and delete keys by owner */
  package_policy_id: string;
  /** In AAD */
  type: 'account_key';
  /** The Azure storage account the key was saved for. In AAD */
  account_name: string;
  /** The container the key was saved for. In AAD */
  container: string;
  /** The provider's `service_url` when the key was saved; absent when it had none. In AAD */
  service_url?: string;
  /** Encrypted */
  account_key: string;
  /** ISO timestamp; not in AAD */
  created_at: string;
}

/** What can be read about a key object without decrypting it */
export interface ExportProviderKeyMetadata {
  id: string;
  package_policy_id: string;
  /** The destination the key was saved for (in AAD, so stored in clear) */
  account_name: string;
  container: string;
  service_url?: string;
  created_at: string;
}

/** Read side, for the response actions that upload files to the provider */
export interface ExportProviderKeyService {
  /**
   * The decrypted key for `provider`, or `undefined` when the provider has no reference, the object is
   * missing or can't be decrypted (`EncryptionError`), it belongs to another package policy, its
   * destination (`account_name`, `container` or `service_url`) differs from the provider's, or
   * encryption is unavailable. Logs those cases at debug. A corrupt object (e.g. a non-string
   * attribute) and other read errors (e.g. Elasticsearch unavailable) are thrown.
   */
  getAccountKey(packagePolicyId: string, provider: ExportProvider): Promise<string | undefined>;
}

/**
 * Server-internal access to the key objects, used by the key route, the package policy callbacks
 * and the cleanup task. Reads and deletes go through the internal (unscoped) saved objects client.
 */
export interface ExportProviderKeyClientInterface extends ExportProviderKeyService {
  /** `false` without the encryptedSavedObjects plugin or without `xpack.encryptedSavedObjects.encryptionKey` */
  isEncryptionAvailable(): boolean;

  /**
   * Creates a new key object (`type: 'account_key'`, `created_at: now`) and returns its id. Objects
   * are never updated. Throws when encryption is unavailable. Never logs the key.
   */
  createAccountKey(options: {
    packagePolicyId: string;
    accountName: string;
    container: string;
    /** Stored only when given */
    serviceUrl?: string;
    accountKey: string;
  }): Promise<string>;

  /**
   * Records that the key route is saving a reference to `keyId` in the request with this handler
   * `context`, so the update callback of that same request accepts the reference before the stored
   * policy holds it. Fleet passes the context given to `packagePolicy.update` to the update callbacks
   * as is; no other request has the same context object.
   */
  markKeyBeingSaved(context: object, keyId: string): void;

  /** Whether `markKeyBeingSaved(context, keyId)` was called and not cleared since */
  isKeyBeingSaved(context: object, keyId: string): boolean;

  /** Undoes `markKeyBeingSaved`, once the route's policy update succeeded or failed */
  clearKeyBeingSaved(context: object, keyId: string): void;

  /**
   * Metadata of the given key objects. Ids that don't exist are left out; other errors throw.
   * A 404 from the bulk read is checked again with a single read, because `bulkGet` also
   * reports a failed item as not found.
   */
  getKeyMetadata(ids: readonly string[]): Promise<Map<string, ExportProviderKeyMetadata>>;

  /** Pages through every key object (metadata only, all spaces), one batch per page. */
  findAllKeys(options?: { perPage?: number }): AsyncGenerator<ExportProviderKeyMetadata[]>;

  /**
   * Deletes the given key objects one by one and audits each delete
   * (`endpoint_export_provider_key_delete`) with `options.auditLogger`, or without a request when it
   * isn't given. Never throws: a failure is audited and logged at warn, and the rest continue. An
   * object that is already gone counts as deleted. Returns the deleted ids.
   */
  deleteKeys(
    keys: ReadonlyArray<Pick<ExportProviderKeyMetadata, 'id' | 'package_policy_id'>>,
    options?: ExportProviderKeyDeleteOptions
  ): Promise<string[]>;

  /** Finds and deletes (as `deleteKeys`) every key object owned by these package policies. Never throws. */
  deleteKeysForPackagePolicies(
    packagePolicyIds: readonly string[],
    options?: ExportProviderKeyDeleteOptions
  ): Promise<void>;
}

export interface ExportProviderKeyDeleteOptions {
  /** Audits the deletes for this logger's user, e.g. `security.audit.asScoped(request)` */
  auditLogger?: AuditLogger;
  /** Stops before the next delete once aborted; returns the ids deleted so far */
  signal?: AbortSignal;
}
