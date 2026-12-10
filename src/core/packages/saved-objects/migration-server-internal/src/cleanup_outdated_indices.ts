/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/logging';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import Semver from 'semver';

/** Max number of indices sent in a single delete request, to keep the request line short. */
const DELETE_CHUNK_SIZE = 20;

type IndicesAliases = Record<string, { aliases?: Record<string, unknown> }>;

/** Returns the version of a version alias like `.kibana_7.17.0`, or undefined for any other alias. */
const getVersionFromAlias = (alias: string, prefix: string): string | undefined => {
  if (!alias.startsWith(`${prefix}_`)) {
    return undefined;
  }
  return Semver.valid(alias.slice(prefix.length + 1)) ?? undefined;
};

export interface GetOutdatedIndicesParams {
  /** Concrete indices and their aliases, as returned by `GET <prefix>_*?features=aliases` */
  indices: IndicesAliases;
  /** The SO index prefixes managed by the migrators, e.g. `.kibana`, `.kibana_task_manager` */
  indexPrefixes: string[];
  /** The current Kibana version */
  kibanaVersion: string;
}

export interface OutdatedIndicesResult {
  /** indices that are safe to delete */
  outdated: string[];
  /** indices that look outdated but are kept because something else points to them */
  skipped: Array<{ index: string; reason: string }>;
}

/**
 * Returns the saved object indices left behind by past upgrades: indices that still carry an older
 * version alias (e.g. `.kibana_7.17.0`) but no longer carry the current alias (e.g. `.kibana`).
 */
export const getOutdatedIndices = ({
  indices,
  indexPrefixes,
  kibanaVersion,
}: GetOutdatedIndicesParams): OutdatedIndicesResult => {
  const currentAliases = new Set([
    ...indexPrefixes,
    ...indexPrefixes.map((prefix) => `${prefix}_${kibanaVersion}`),
  ]);

  const entries = Object.entries(indices).map(([index, { aliases = {} }]) => ({
    index,
    aliases: Object.keys(aliases),
  }));

  // Only clean up a prefix once we know where its live index is. If the current alias is
  // missing, something unexpected is going on and we must not touch anything.
  const livePrefixes = indexPrefixes.filter((prefix) =>
    entries.some(({ aliases }) => aliases.includes(prefix))
  );

  const outdated: string[] = [];
  const skipped: OutdatedIndicesResult['skipped'] = [];

  for (const { index, aliases } of entries) {
    if (aliases.some((alias) => currentAliases.has(alias))) {
      continue; // a live index
    }
    const prefix = livePrefixes.find((candidate) =>
      aliases.some((alias) => getVersionFromAlias(alias, candidate) !== undefined)
    );
    if (prefix === undefined) {
      continue; // not an index left behind by a migration of a live prefix
    }

    const versions: string[] = [];
    const unexpectedAliases: string[] = [];
    for (const alias of aliases) {
      const version = getVersionFromAlias(alias, prefix);
      if (version !== undefined) {
        versions.push(version);
      } else if (!index.startsWith(`${alias}-reindexed-for-`)) {
        // ES system index migrations add the original index name as an alias of the
        // `<original>-reindexed-for-<major>` copy. Anything else was added by someone.
        unexpectedAliases.push(alias);
      }
    }

    // An index with the current version alias is live, so only newer versions can get here.
    if (versions.some((version) => Semver.gt(version, kibanaVersion))) {
      skipped.push({ index, reason: `its version is newer than ${kibanaVersion}` });
      continue;
    }
    if (unexpectedAliases.length > 0) {
      skipped.push({ index, reason: `it has aliases [${unexpectedAliases.join(', ')}]` });
      continue;
    }
    outdated.push(index);
  }

  return { outdated: outdated.sort(), skipped };
};

export interface CleanupOutdatedIndicesParams {
  client: ElasticsearchClient;
  logger: Logger;
  indexPrefixes: string[];
  kibanaVersion: string;
}

/**
 * Deletes saved object indices left behind by upgrades between Kibana 7.11 and 8.7. Never throws.
 */
export const cleanupOutdatedIndices = async ({
  client,
  logger,
  indexPrefixes,
  kibanaVersion,
}: CleanupOutdatedIndicesParams): Promise<string[]> => {
  try {
    const indices = await client.indices.get({
      index: indexPrefixes.map((prefix) => `${prefix}_*`),
      features: ['aliases'],
      expand_wildcards: 'all',
      ignore_unavailable: true,
      allow_no_indices: true,
    });

    const { outdated, skipped } = getOutdatedIndices({ indices, indexPrefixes, kibanaVersion });

    skipped.forEach(({ index, reason }) => {
      logger.warn(`Not deleting outdated saved objects index [${index}] because ${reason}.`);
    });

    if (outdated.length === 0) {
      logger.debug('No outdated saved objects indices found.');
      return [];
    }

    for (let i = 0; i < outdated.length; i += DELETE_CHUNK_SIZE) {
      await client.indices.delete({
        index: outdated.slice(i, i + DELETE_CHUNK_SIZE),
        ignore_unavailable: true, // another Kibana node might have deleted them already
      });
    }

    logger.info(
      `Deleted ${outdated.length} outdated saved objects indices left behind by previous upgrades: [${outdated.join(
        ', '
      )}]. Set 'migrations.cleanupOutdatedIndices: false' to keep them.`
    );
    return outdated;
  } catch (error) {
    logger.warn(`Failed to clean up outdated saved objects indices: ${error.message}`);
    return [];
  }
};
