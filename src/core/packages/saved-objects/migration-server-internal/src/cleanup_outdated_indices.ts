/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeRegExp } from 'lodash';
import Semver from 'semver';
import type { Logger } from '@kbn/logging';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import {
  MAIN_SAVED_OBJECT_INDEX,
  TASK_MANAGER_SAVED_OBJECT_INDEX,
} from '@kbn/core-saved-objects-server';

/** Max number of indices sent in a single delete request, to keep the request line short. */
const DELETE_CHUNK_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

export type CleanupOutdatedIndicesMode = boolean | 'warn';

interface IndexInfo {
  aliases?: Record<string, unknown>;
  settings?: { index?: { creation_date?: string | number } };
}
type IndicesInfo = Record<string, IndexInfo>;

export interface KeptIndex {
  index: string;
  reason: string;
}

interface LeftoverShape {
  pattern: RegExp;
  /** Aliases, besides the ES `-reindexed-for-<major>` back-alias, that this shape can carry */
  allowsAlias: (alias: string, index: string) => boolean;
}

/** Returns the version of a version alias like `.kibana_7.17.0`, or undefined for any other alias. */
const getVersionFromAlias = (alias: string, prefix: string): string | undefined => {
  if (!alias.startsWith(`${prefix}_`)) {
    return undefined;
  }
  return Semver.valid(alias.slice(prefix.length + 1)) ?? undefined;
};

/** ES system index migrations alias `<original>-reindexed-for-<major>` back to the original name. */
const isSystemReindexAlias = (alias: string, index: string): boolean =>
  index.startsWith(`${alias}-reindexed-for-`);

/** The index names that past upgrades of the given prefix can leave behind. */
const getLeftoverShapes = (prefix: string): LeftoverShape[] => {
  const p = escapeRegExp(prefix);
  const noExtraAlias = () => false;
  const shapes: LeftoverShape[] = [
    {
      // v2 upgrades between 7.11 and 8.7, and the copies made by the ES upgrade assistant
      pattern: new RegExp(`^${p}_(?<version>\\d+\\.\\d+\\.\\d+)_\\d{3}(?:-reindexed-for-\\d+)?$`),
      allowsAlias: (alias) => getVersionFromAlias(alias, prefix) !== undefined,
    },
    {
      // v2 reindex that crashed partway, between 7.11 and 8.7
      pattern: new RegExp(`^${p}_(?<version>\\d+\\.\\d+\\.\\d+)_reindex_temp$`),
      allowsAlias: (alias, index) => alias === `${index}_alias`,
    },
  ];
  // Before 8.8 the only saved object indices were `.kibana` and `.kibana_task_manager`
  if (prefix === MAIN_SAVED_OBJECT_INDEX || prefix === TASK_MANAGER_SAVED_OBJECT_INDEX) {
    // v1 migrations, between 6.5 and 7.10
    shapes.push({
      pattern: new RegExp(`^${p}_\\d+(?:-reindexed-for-\\d+)?$`),
      allowsAlias: noExtraAlias,
    });
  }
  if (prefix === MAIN_SAVED_OBJECT_INDEX) {
    shapes.push({
      pattern: /^\.kibana_pre6\.5\.0_001(?:-reindexed-for-\d+)?$/,
      allowsAlias: noExtraAlias,
    });
  }
  if (prefix === TASK_MANAGER_SAVED_OBJECT_INDEX) {
    shapes.push({
      pattern: /^\.kibana_task_manager_pre7\.4\.0_001(?:-reindexed-for-\d+)?$/,
      allowsAlias: noExtraAlias,
    });
  }
  return shapes;
};

/** Finds the prefix and shape of a leftover. The longest prefix wins, so `.kibana` never claims `.kibana_task_manager_*`. */
const matchLeftover = (
  index: string,
  shapesByPrefix: Array<[string, LeftoverShape[]]>
): { prefix: string; shape: LeftoverShape; version?: string } | undefined => {
  for (const [prefix, shapes] of shapesByPrefix) {
    for (const shape of shapes) {
      const match = shape.pattern.exec(index);
      if (match) {
        return { prefix, shape, version: match.groups?.version };
      }
    }
  }
  return undefined;
};

/** Why a leftover must be kept, or undefined when it is a candidate for deletion. */
const reasonToKeep = ({
  index,
  aliases,
  prefix,
  shape,
  version,
  kibanaVersion,
}: {
  index: string;
  aliases: string[];
  prefix: string;
  shape: LeftoverShape;
  version?: string;
  kibanaVersion: string;
}): string | undefined => {
  if (version !== undefined && !Semver.lt(version, kibanaVersion)) {
    return `its version is not older than ${kibanaVersion}`;
  }
  const aliasVersions = aliases
    .map((alias) => getVersionFromAlias(alias, prefix))
    .filter((aliasVersion): aliasVersion is string => aliasVersion !== undefined);
  if (aliasVersions.some((aliasVersion) => Semver.gt(aliasVersion, kibanaVersion))) {
    return `it has an alias newer than ${kibanaVersion}`;
  }
  const unexpectedAliases = aliases.filter(
    (alias) => !isSystemReindexAlias(alias, index) && !shape.allowsAlias(alias, index)
  );
  if (unexpectedAliases.length > 0) {
    return `it has aliases [${unexpectedAliases.join(', ')}]`;
  }
  return undefined;
};

export interface GetOutdatedIndicesParams {
  /** Concrete indices and their aliases, as returned by `GET <prefix>_*` */
  indices: IndicesInfo;
  /** The SO index prefixes, e.g. `.kibana`, `.kibana_task_manager` */
  indexPrefixes: string[];
  /** The current Kibana version */
  kibanaVersion: string;
}

export interface OutdatedIndicesResult {
  /** indices left behind by past upgrades that pass every name and alias check */
  candidates: string[];
  /** indices that look like leftovers but are kept, with the reason */
  kept: KeptIndex[];
  /** prefixes skipped because their current aliases don't point to one live index */
  skippedPrefixes: string[];
}

/** Finds the saved object indices left behind by past upgrades, based on their names and aliases. */
export const getOutdatedIndices = ({
  indices,
  indexPrefixes,
  kibanaVersion,
}: GetOutdatedIndicesParams): OutdatedIndicesResult => {
  const indicesAndAliases = Object.entries(indices).map(([index, { aliases = {} }]) => ({
    index,
    aliases: Object.keys(aliases),
  }));
  const indicesWithAlias = (alias: string) =>
    indicesAndAliases.filter(({ aliases }) => aliases.includes(alias)).map(({ index }) => index);

  // The versionless and the current version aliases must both point to the same, single index.
  // This is the same check as `versionMigrationCompleted`.
  const hasOneLiveIndex = (prefix: string) => {
    const current = indicesWithAlias(prefix);
    const currentVersion = indicesWithAlias(`${prefix}_${kibanaVersion}`);
    return current.length === 1 && currentVersion.length === 1 && current[0] === currentVersion[0];
  };
  const liveAliases = new Set(
    indexPrefixes.flatMap((prefix) => [prefix, `${prefix}_${kibanaVersion}`])
  );
  const shapesByPrefix = [...indexPrefixes]
    .sort((a, b) => b.length - a.length)
    .map((prefix): [string, LeftoverShape[]] => [prefix, getLeftoverShapes(prefix)]);

  const candidates: string[] = [];
  const kept: KeptIndex[] = [];
  const skippedPrefixes = new Set<string>();

  for (const { index, aliases } of indicesAndAliases) {
    if (aliases.some((alias) => liveAliases.has(alias))) {
      continue; // a live index
    }
    const leftover = matchLeftover(index, shapesByPrefix);
    if (leftover === undefined) {
      // Only report the indices that look like leftovers because they carry a version alias
      if (aliases.some((alias) => indexPrefixes.some((p) => getVersionFromAlias(alias, p)))) {
        kept.push({ index, reason: 'unrecognized name' });
      }
      continue;
    }
    const { prefix, shape, version } = leftover;
    if (!hasOneLiveIndex(prefix)) {
      skippedPrefixes.add(prefix);
      kept.push({
        index,
        reason: `the current aliases of ${prefix} don't point to one live index`,
      });
      continue;
    }
    const reason = reasonToKeep({ index, aliases, prefix, shape, version, kibanaVersion });
    if (reason === undefined) {
      candidates.push(index);
    } else {
      kept.push({ index, reason });
    }
  }

  return { candidates: candidates.sort(), kept, skippedPrefixes: [...skippedPrefixes] };
};

/** Returns why an index is too recent to delete, or undefined when it is old enough. */
const getAgeReason = async ({
  client,
  index,
  creationDate,
  minAgeDays,
  now,
}: {
  client: ElasticsearchClient;
  index: string;
  creationDate?: string | number;
  minAgeDays: number;
  now: number;
}): Promise<string | undefined> => {
  const oldestAllowed = now - minAgeDays * DAY_MS;
  // `-reindexed-for-<major>` copies get a fresh creation date, so this is only a lower bound
  if (creationDate === undefined || Number(creationDate) > oldestAllowed) {
    return `it was created less than ${minAgeDays} days ago`;
  }
  try {
    const response = await client.search<unknown, { last_update: { value: number | null } }>({
      index,
      size: 0,
      track_total_hits: false,
      aggs: { last_update: { max: { field: 'updated_at' } } },
    });
    const lastUpdate = response.aggregations?.last_update.value;
    if (lastUpdate === undefined || lastUpdate === null) {
      return 'cannot determine last update';
    }
    if (lastUpdate > oldestAllowed) {
      return `it was updated less than ${minAgeDays} days ago`;
    }
    return undefined;
  } catch (error) {
    return `cannot determine last update (${error.message})`;
  }
};

const formatKept = (kept: KeptIndex[]) =>
  kept.map(({ index, reason }) => `${index} (${reason})`).join(', ');

export interface CleanupOutdatedIndicesParams {
  client: ElasticsearchClient;
  logger: Logger;
  mode: true | 'warn';
  indexPrefixes: string[];
  kibanaVersion: string;
  minAgeDays: number;
  /** Current time in ms, for tests */
  now?: number;
}

export interface CleanupOutdatedIndicesResult {
  /** deleted indices, or the ones that would be deleted in `'warn'` mode */
  outdated: string[];
  failed: KeptIndex[];
  kept: KeptIndex[];
}

/** Deletes, or in `'warn'` mode only reports, saved object indices left behind by past upgrades. Never throws. */
export const cleanupOutdatedIndices = async ({
  client,
  logger,
  mode,
  indexPrefixes,
  kibanaVersion,
  minAgeDays,
  now = Date.now(),
}: CleanupOutdatedIndicesParams): Promise<CleanupOutdatedIndicesResult> => {
  const result: CleanupOutdatedIndicesResult = { outdated: [], failed: [], kept: [] };
  try {
    const indices = await client.indices.get({
      index: indexPrefixes.map((prefix) => `${prefix}_*`),
      features: ['aliases', 'settings'],
      expand_wildcards: 'all',
      ignore_unavailable: true,
      allow_no_indices: true,
    });

    const { candidates, kept, skippedPrefixes } = getOutdatedIndices({
      indices,
      indexPrefixes,
      kibanaVersion,
    });
    skippedPrefixes.forEach((prefix) => {
      logger.warn(
        `Not cleaning up outdated saved object indices of [${prefix}] because its current aliases don't point to one live index.`
      );
    });
    result.kept = kept;

    for (const index of candidates) {
      const reason = await getAgeReason({
        client,
        index,
        creationDate: indices[index]?.settings?.index?.creation_date,
        minAgeDays,
        now,
      });
      if (reason === undefined) {
        result.outdated.push(index);
      } else {
        result.kept.push({ index, reason });
      }
    }

    const keeping = result.kept.length > 0 ? ` Keeping: [${formatKept(result.kept)}].` : '';
    if (result.outdated.length === 0) {
      logger.debug(`No outdated saved object indices to delete.${keeping}`);
      return result;
    }

    if (mode === 'warn') {
      logger.warn(
        `Found ${result.outdated.length} outdated saved object indices left behind by previous upgrades. Would delete: [${result.outdated.join(
          ', '
        )}].${keeping} Set migrations.cleanupOutdatedIndices to true to delete them, or false to silence this warning.`
      );
      return result;
    }

    const toDelete = result.outdated;
    result.outdated = [];
    for (let i = 0; i < toDelete.length; i += DELETE_CHUNK_SIZE) {
      const chunk = toDelete.slice(i, i + DELETE_CHUNK_SIZE);
      try {
        await client.indices.delete({ index: chunk, ignore_unavailable: true });
        result.outdated.push(...chunk);
      } catch (error) {
        // e.g. a snapshot of one of these indices is in progress
        logger.warn(
          `Failed to delete outdated saved object indices [${chunk.join(', ')}]: ${error.message}`
        );
        result.failed.push(...chunk.map((index) => ({ index, reason: error.message })));
      }
    }

    const failed = result.failed.length > 0 ? ` Failed: [${formatKept(result.failed)}].` : '';
    logger.info(
      `Cleaned up outdated saved object indices left behind by previous upgrades: ${result.outdated.length} deleted, ${result.failed.length} failed, ${result.kept.length} kept. Deleted: [${result.outdated.join(
        ', '
      )}].${failed}${keeping} Set migrations.cleanupOutdatedIndices to false to keep them.`
    );
    return result;
  } catch (error) {
    logger.warn(`Failed to clean up outdated saved object indices: ${error.message}`);
    return result;
  }
};
