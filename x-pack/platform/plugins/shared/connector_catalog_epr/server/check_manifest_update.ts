/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';
import type {
  CatalogManifestDefinitionEntry,
  CheckCatalogManifestUpdate,
} from '@kbn/actions-plugin/server';

const getKey = ({ id, version }: CatalogManifestDefinitionEntry) => `${id}@${version}`;

const toHashByKey = (definitions: CatalogManifestDefinitionEntry[]): Map<string, string> => {
  const hashes = new Map<string, string>();
  const versionsById = new Map<string, string[]>();
  for (const definition of definitions) {
    const { id, version } = definition;
    const key = getKey(definition);
    if (hashes.has(key)) {
      throw new Error(`The connector catalog lists ${key} more than once`);
    }
    hashes.set(key, definition.contentHash.toLowerCase());
    versionsById.set(id, [...(versionsById.get(id) ?? []), version]);
  }
  // The actions plugin registers 1 version per connector id, so a second version would replace
  // the one that saved connectors run. Lift this when each connector runs its pinned version.
  for (const [id, versions] of versionsById) {
    if (versions.length > 1) {
      throw new Error(
        `The connector catalog lists more than 1 version of ${id} (${versions.join(', ')}). Saved connectors would switch versions.`
      );
    }
  }
  return hashes;
};

/**
 * Accepts a catalog from EPR only if no saved connector changes because of it.
 * - Both catalogVersions are semver versions, and the incoming one is higher. An older signed
 *   package that a mirror still serves cannot roll back the catalog.
 * - Every stored id@version is still listed with the same content. Packages are cumulative,
 *   and a published version never changes.
 * - Each connector id has 1 version, and no id@version is listed twice.
 */
export const checkEprManifestUpdate: CheckCatalogManifestUpdate = ({ stored, incoming }) => {
  const { catalogVersion } = incoming.parsed;
  if (semver.valid(catalogVersion) === null) {
    throw new Error(`The connector catalog version "${catalogVersion}" is not a semver version`);
  }
  const incomingHashes = toHashByKey(incoming.parsed.definitions);
  if (!stored || stored.raw === incoming.raw) {
    return;
  }

  const storedVersion = stored.parsed.catalogVersion;
  // A version that cannot be compared could hide a rollback, so it is refused, not skipped.
  if (semver.valid(storedVersion) === null) {
    throw new Error(
      `The stored connector catalog version "${storedVersion}" is not a semver version, so ${catalogVersion} cannot be compared with it`
    );
  }
  if (semver.lt(catalogVersion, storedVersion)) {
    throw new Error(
      `The connector catalog version ${catalogVersion} is older than the stored version ${storedVersion}`
    );
  }
  if (semver.eq(catalogVersion, storedVersion)) {
    throw new Error(
      `The connector catalog version ${catalogVersion} is already stored with other content`
    );
  }

  const dropped: string[] = [];
  const changed: string[] = [];
  for (const definition of stored.parsed.definitions) {
    const key = getKey(definition);
    const hash = incomingHashes.get(key);
    if (hash === undefined) {
      dropped.push(key);
    } else if (hash !== definition.contentHash.toLowerCase()) {
      changed.push(key);
    }
  }
  if (dropped.length > 0) {
    throw new Error(
      `The connector catalog version ${catalogVersion} drops published definitions: ${dropped.join(', ')}`
    );
  }
  if (changed.length > 0) {
    throw new Error(
      `The connector catalog version ${catalogVersion} changes published definitions: ${changed.join(', ')}`
    );
  }
};
