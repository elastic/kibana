/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import equals from 'fast-deep-equal';
import { escapeRegExp } from 'lodash';
import type { IndexMapping, IndexMappingSafe } from './mappings_types';

export type Aliases = Partial<Record<string, string>>;

export interface MultipleIndicesPerAlias {
  type: 'multiple_indices_per_alias';
  alias: string;
  indices: string[];
}

export type IndexAliasesInput = Record<string, { readonly aliases?: Record<string, unknown> }>;

export type GetAliasesResult =
  | { readonly ok: true; readonly aliases: Aliases }
  | { readonly ok: false; readonly error: MultipleIndicesPerAlias };

export type CheckCurrentAlgorithmResult =
  | 'zdt'
  | 'v2-partially-migrated'
  | 'v2-compatible'
  | 'v2-incompatible'
  | 'unknown';

/** Returns the root-field mappings shared across all saved object indices. */
export function getBaseMappings(): IndexMappingSafe {
  // Important: the ZDT algorithm won't trigger a reindex on documents
  // when changes on root field mappings are detected, meaning that adding
  // a non-indexed root field and then later switching it to indexed is
  // not supported and would require changes to the ZDT algo.
  return {
    dynamic: 'strict',
    properties: {
      type: {
        type: 'keyword',
      },
      namespace: {
        type: 'keyword',
      },
      namespaces: {
        type: 'keyword',
      },
      originId: {
        type: 'keyword',
      },
      updated_at: {
        type: 'date',
      },
      updated_by: {
        type: 'keyword',
      },
      created_at: {
        type: 'date',
      },
      created_by: {
        type: 'keyword',
      },
      references: {
        type: 'nested',
        properties: {
          name: {
            type: 'keyword',
          },
          type: {
            type: 'keyword',
          },
          id: {
            type: 'keyword',
          },
        },
      },
      coreMigrationVersion: {
        type: 'keyword',
      },
      typeMigrationVersion: {
        type: 'version',
      },
      managed: {
        type: 'boolean',
      },
      accessControl: {
        dynamic: 'false',
        properties: {
          owner: {
            type: 'keyword',
          },
        },
      },
    },
  };
}

/** Returns root field names whose mappings differ between the expected base mappings and the index. */
export const getUpdatedRootFields = (
  indexMappings: IndexMapping,
  baseMappings: IndexMappingSafe = getBaseMappings()
): string[] => {
  return Object.entries(baseMappings.properties)
    .filter(
      ([propertyName, propertyValue]) =>
        !equals(propertyValue, indexMappings.properties[propertyName])
    )
    .map(([propertyName]) => propertyName);
};

/** Classifies the migration algorithm last used on a saved object index from its mapping metadata. */
export const checkIndexCurrentAlgorithm = (
  indexMapping: IndexMapping
): CheckCurrentAlgorithmResult => {
  const meta = indexMapping._meta;
  if (!meta) {
    return 'unknown';
  }

  const hasZdtMeta = !!meta.mappingVersions;
  const hasV2Meta = !!meta.migrationMappingPropertyHashes;

  if (hasZdtMeta) {
    return meta.docVersions ? 'zdt' : 'v2-partially-migrated';
  }
  if (hasV2Meta) {
    return meta.indexTypesMap ? 'v2-compatible' : 'v2-incompatible';
  }

  return 'unknown';
};

/** Resolves the active saved object index from its alias or highest numeric suffix. */
export const getCurrentIndex = ({
  indices,
  aliases,
  indexPrefix,
}: {
  indices: readonly string[];
  aliases: Aliases;
  indexPrefix: string;
}): string | undefined => {
  const currentAliasTarget = aliases[indexPrefix];
  if (currentAliasTarget && indices.includes(currentAliasTarget)) {
    return currentAliasTarget;
  }

  const matcher = new RegExp(`^${escapeRegExp(indexPrefix)}[_](?<counter>\\d+)$`);
  const lastCount = indices.reduce((maxCount, indexName) => {
    const counter = matcher.exec(indexName)?.groups?.counter;
    return counter ? Math.max(maxCount, parseInt(counter, 10)) : maxCount;
  }, -1);

  return lastCount === -1 ? undefined : `${indexPrefix}_${lastCount}`;
};

/** Builds an alias-to-index map or reports when an alias points to multiple indices. */
export function getAliases(indices: IndexAliasesInput): GetAliasesResult {
  const seen = new Map<string, string>();
  const aliases: Aliases = {};
  for (const index of Object.getOwnPropertyNames(indices)) {
    for (const alias of Object.getOwnPropertyNames(indices[index].aliases || {})) {
      const existingIndex = seen.get(alias);
      if (existingIndex !== undefined) {
        return {
          ok: false,
          error: {
            type: 'multiple_indices_per_alias',
            alias,
            indices: [existingIndex, index],
          },
        };
      }
      seen.set(alias, index);
      Object.defineProperty(aliases, alias, {
        value: index,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }

  return { ok: true, aliases };
}
