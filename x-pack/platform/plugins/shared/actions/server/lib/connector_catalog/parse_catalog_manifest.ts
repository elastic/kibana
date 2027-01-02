/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { isDefinitionVersion } from '../resolve_connector_spec_version';
import type { CatalogManifestAssetEntry, ParsedCatalogManifest } from './types';

const SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:/i;
const SHA256_PATTERN = /^sha256:([a-f\d]{64})$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isRelativePath = (value: unknown): value is string =>
  isNonEmptyString(value) &&
  value === value.trim() &&
  !SCHEME_PATTERN.test(value) &&
  !value.startsWith('/') &&
  !value.includes('\\') &&
  !value.split('/').includes('..');

export const parseSha256 = (contentHash: unknown): string | undefined =>
  typeof contentHash === 'string'
    ? SHA256_PATTERN.exec(contentHash)?.[1]?.toLowerCase()
    : undefined;

const parseManifestIcon = (metadata: unknown): { path: string; sha256: string } | undefined => {
  const icon = isRecord(metadata) ? metadata.icon : undefined;
  const { path, contentHash } = isRecord(icon) ? icon : {};
  const sha256 = parseSha256(contentHash);
  if (!isRelativePath(path) || !sha256) {
    return undefined;
  }
  return { path, sha256 };
};

export const parseCatalogManifest = (
  raw: string,
  { maxEntries, logger }: { maxEntries: number; logger: Logger }
): ParsedCatalogManifest => {
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw);
  } catch (error) {
    throw new Error('The connector catalog manifest is not valid JSON', { cause: error });
  }

  if (!isRecord(manifest)) {
    throw new Error('The connector catalog manifest must be an object');
  }
  const { catalogVersion, connectors, typeMetadata } = manifest;
  if (!isNonEmptyString(catalogVersion)) {
    throw new Error('The connector catalog manifest must have a non-empty catalogVersion');
  }
  if (!Array.isArray(connectors)) {
    throw new Error('The connector catalog manifest must have a connectors array');
  }
  const metadataEntries = isRecord(typeMetadata) ? Object.entries(typeMetadata) : [];
  if (connectors.length + metadataEntries.length > maxEntries) {
    throw new Error(`The connector catalog manifest exceeds the entry limit of ${maxEntries}`);
  }

  const skippedDefinitions: string[] = [];
  const definitions = connectors.flatMap((row: unknown, index) => {
    const { id, version, definitionUrl, contentHash } = isRecord(row) ? row : {};
    if (
      !isNonEmptyString(id) ||
      typeof version !== 'string' ||
      !isDefinitionVersion(version) ||
      !isRelativePath(definitionUrl) ||
      !isNonEmptyString(contentHash)
    ) {
      skippedDefinitions.push(isNonEmptyString(id) ? `"${id}"` : `row ${index + 1}`);
      return [];
    }
    return [{ id, version, path: definitionUrl, contentHash }];
  });
  let hasSkippedEntries = skippedDefinitions.length > 0;
  if (hasSkippedEntries) {
    logger.warn(
      `Skipping invalid connector catalog definitions: ${skippedDefinitions.join(
        ', '
      )}. A definition needs an id, a "major.minor.patch" version, a relative path and a content hash.`
    );
  }

  const assets = new Map<string, CatalogManifestAssetEntry>();
  for (const [id, metadata] of metadataEntries) {
    if (isRecord(metadata) && !('icon' in metadata)) {
      continue;
    }
    const icon = parseManifestIcon(metadata);
    if (!icon) {
      hasSkippedEntries = true;
      logger.warn(`Skipping invalid connector catalog icon for "${id}"`);
      continue;
    }
    if (!assets.has(icon.sha256)) {
      assets.set(icon.sha256, icon);
    }
  }

  return { catalogVersion, definitions, assets: [...assets.values()], hasSkippedEntries };
};
