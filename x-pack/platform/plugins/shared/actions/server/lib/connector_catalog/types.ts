/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ActionType,
  ActionTypeConfig,
  ActionTypeParams,
  ActionTypeSecrets,
} from '../../types';

/** The type a catalog definition builds into. */
export type CatalogActionType = ActionType<
  ActionTypeConfig,
  ActionTypeSecrets,
  ActionTypeParams,
  unknown
>;

export interface CatalogDefinitionRef {
  id: string;
  version: string;
}

export interface CatalogManifestDefinitionEntry extends CatalogDefinitionRef {
  /** Relative to the catalog root. */
  path: string;
  contentHash: string;
}

export interface CatalogManifestAssetEntry {
  sha256: string;
  /** Relative to the catalog root. */
  path: string;
}

export interface ParsedCatalogManifest {
  catalogVersion: string;
  definitions: CatalogManifestDefinitionEntry[];
  assets: CatalogManifestAssetEntry[];
  hasSkippedEntries: boolean;
}

export interface CatalogSource {
  getManifest(options?: CatalogRequestOptions): Promise<string>;
  /** The armored detached OpenPGP signature of the manifest last returned by `getManifest`. */
  getManifestSignature?(options?: CatalogRequestOptions): Promise<string | undefined>;
  getDefinition(
    entry: CatalogManifestDefinitionEntry,
    options?: CatalogRequestOptions
  ): Promise<string>;
  getAsset(entry: CatalogManifestAssetEntry, options?: CatalogRequestOptions): Promise<Buffer>;
}

export interface CatalogVerifier {
  verifyManifest(raw: string, signature: string | undefined): Promise<void>;
  verifyDefinition(entry: CatalogManifestDefinitionEntry, yaml: string): Promise<void>;
  verifyAsset(entry: CatalogManifestAssetEntry, content: Buffer): Promise<void>;
}

export interface CatalogManifestVersion {
  raw: string;
  parsed: ParsedCatalogManifest;
}

export interface CatalogManifestUpdate {
  /** The manifest in the index before this sync, if any. */
  stored: CatalogManifestVersion | undefined;
  /** The verified manifest from the source. */
  incoming: CatalogManifestVersion;
}

/** Throws when the incoming manifest must not be stored. Nothing is written then. */
export type CheckCatalogManifestUpdate = (update: CatalogManifestUpdate) => void;

/** A catalog source that another plugin registers. The actions plugin verifies what it reads. */
/** GETs a catalog file with the actions network settings, and returns its bytes. */
export type CatalogFileReader = (url: string, options?: CatalogRequestOptions) => Promise<Buffer>;

export interface ConnectorCatalogSourceRegistration {
  /** Names the source in logs. */
  name: string;
  /**
   * Called at start. `read` applies the actions proxy, TLS, custom host and `allowedHosts`
   * settings, so every source reaches the network the same way.
   */
  createSource: (deps: { read: CatalogFileReader }) => CatalogSource;
  checkManifestUpdate?: CheckCatalogManifestUpdate;
}

export interface CatalogSyncResult {
  definitionsCreated: number;
  assetsCreated: number;
  manifestReplaced: boolean;
  manifestUpdateSkipped: boolean;
}

export interface StoredCatalogManifest {
  /** Manifest JSON text as given. */
  raw: string | undefined;
  /** The armored detached OpenPGP signature of `raw`, checked again when the catalog is loaded. */
  signature?: string;
  seqNo: number;
  primaryTerm: number;
}

export interface StoredCatalogDefinition {
  connectorId: string;
  version: string;
  yaml: string;
  contentHash: string;
  /** Catalog version that introduced this definition. */
  catalogVersion: string;
}

export interface StoredCatalogAsset {
  sha256: string;
  /** Base64 content. */
  content: string;
}

export interface CatalogRequestOptions {
  signal?: AbortSignal;
}

export interface ConnectorCatalogStorage {
  getManifest(options?: CatalogRequestOptions): Promise<StoredCatalogManifest | undefined>;
  getDefinitions(
    refs: CatalogDefinitionRef[],
    options?: CatalogRequestOptions
  ): Promise<StoredCatalogDefinition[]>;
  getMissingDefinitions(
    refs: CatalogDefinitionRef[],
    options?: CatalogRequestOptions
  ): Promise<CatalogDefinitionRef[]>;
  getMissingAssets(sha256s: string[], options?: CatalogRequestOptions): Promise<string[]>;
  createDefinition(definition: StoredCatalogDefinition): Promise<{ created: boolean }>;
  createAsset(asset: StoredCatalogAsset): Promise<{ created: boolean }>;
  replaceManifest(
    manifest: { raw: string; signature?: string },
    expected?: Pick<StoredCatalogManifest, 'seqNo' | 'primaryTerm'>
  ): Promise<{ replaced: boolean }>;
}
