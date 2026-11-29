/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  checkIndexCurrentAlgorithm,
  compareVirtualVersions,
  getAliases,
  getBaseMappings,
  getCurrentIndex,
  getUpdatedRootFields,
  getVirtualVersionsFromMappings,
  initialModelVersion,
  modelVersionToVirtualVersion,
  type IndexAliasesInput,
  type IndexMapping,
  type IndexMappingSafe,
  type VirtualVersionMap,
} from '@kbn/core-saved-objects-utils-server';
import { isPlainRecord } from './config_path';
import type { EsReadOnlyClient } from './es_client';
import type { ActivePrefixTypes } from './plugin_resolver';

export interface PrefixVerificationTiming {
  readonly indexPrefix: string;
  readonly currentIndex: string;
  readonly durationMs: number;
  readonly startTimeHr: readonly [number, number];
  readonly endTimeHr: readonly [number, number];
}

export type VerifyPrefixResponseResult =
  | { readonly ok: true; readonly currentIndex: string }
  | { readonly ok: false; readonly reason: string; readonly detail: string };

export type VerifyZdtIndicesResult =
  | {
      readonly ok: true;
      readonly clusterUuid: string;
      readonly prefixTimings: readonly PrefixVerificationTiming[];
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly detail: string;
      readonly clusterUuid?: string;
    };

export interface VerifyPrefixResponseInput {
  readonly indexPrefix: string;
  readonly types: ActivePrefixTypes['types'];
  readonly kibanaVersion: string;
  readonly baseRootMappings?: IndexMappingSafe;
  readonly response: unknown;
  readonly manifestKnownTypes: ReadonlySet<string>;
  readonly removedTypes: readonly string[];
  readonly removedTypesSet: ReadonlySet<string>;
}

const getEpochHrTime = (): readonly [number, number] => {
  const nowMs = Date.now();
  const seconds = Math.floor(nowMs / 1_000);
  const nanos = (nowMs - seconds * 1_000) * 1_000_000;
  return [seconds, nanos];
};

const toIndexAliasesInput = (
  rawIndices: Record<string, unknown>
): IndexAliasesInput | undefined => {
  const entries = Object.entries(rawIndices);
  if (entries.length === 0 || !entries.every(([, value]) => isPlainRecord(value))) {
    return undefined;
  }
  return rawIndices as IndexAliasesInput;
};

const findUnknownStoredType = (
  mappings: IndexMapping,
  manifestKnownTypes: ReadonlySet<string>,
  removedTypesSet: ReadonlySet<string>
): string | undefined => {
  const meta = mappings._meta;
  const rawMappingKeys = isPlainRecord(meta?.mappingVersions)
    ? Object.keys(meta.mappingVersions)
    : [];
  const rawDocKeys = isPlainRecord(meta?.docVersions) ? Object.keys(meta.docVersions) : [];

  return [...rawMappingKeys, ...rawDocKeys].find(
    (typeName) => !manifestKnownTypes.has(typeName) && !removedTypesSet.has(typeName)
  );
};

const verifyVersionSource = ({
  mappings,
  source,
  activeTypeNames,
  appVersions,
  removedTypes,
  indexPrefix,
}: {
  readonly mappings: IndexMapping;
  readonly source: 'mappingVersions' | 'docVersions';
  readonly activeTypeNames: string[];
  readonly appVersions: VirtualVersionMap;
  readonly removedTypes: readonly string[];
  readonly indexPrefix: string;
}):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string; readonly detail: string } => {
  try {
    const indexVersions = getVirtualVersionsFromMappings({
      mappings,
      source,
      knownTypes: activeTypeNames,
      minimumVirtualVersion: initialModelVersion,
    });
    if (!indexVersions) {
      return {
        ok: false,
        reason: 'missing_version_metadata',
        detail: `${indexPrefix}: ${source} missing in mapping _meta`,
      };
    }

    const comparison = compareVirtualVersions({
      appVersions,
      indexVersions,
      deletedTypes: [...removedTypes],
    });
    if (comparison.status !== 'equal') {
      const reason =
        comparison.status === 'lesser'
          ? 'version_rollback'
          : source === 'docVersions'
          ? 'doc_version_mismatch'
          : 'mapping_version_mismatch';
      return {
        ok: false,
        reason,
        detail: `${indexPrefix}: ${source} comparison status "${comparison.status}"`,
      };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: 'invalid_stored_version',
      detail: `${indexPrefix}: invalid ${source}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
};

const verifyCurrentIndexMappings = ({
  indexPrefix,
  currentIndex,
  mappings,
  baseRootMappings,
  types,
  manifestKnownTypes,
  removedTypes,
  removedTypesSet,
}: {
  readonly indexPrefix: string;
  readonly currentIndex: string;
  readonly mappings: IndexMapping;
  readonly baseRootMappings: IndexMappingSafe;
  readonly types: ActivePrefixTypes['types'];
  readonly manifestKnownTypes: ReadonlySet<string>;
  readonly removedTypes: readonly string[];
  readonly removedTypesSet: ReadonlySet<string>;
}): VerifyPrefixResponseResult => {
  if (checkIndexCurrentAlgorithm(mappings) !== 'zdt') {
    return {
      ok: false,
      reason: 'non_zdt_algorithm',
      detail: `${indexPrefix} (${currentIndex}) is not a ZDT index`,
    };
  }

  if (mappings._meta?.migrationState?.convertingDocuments === true) {
    return {
      ok: false,
      reason: 'converting_documents',
      detail: `${indexPrefix} (${currentIndex}) has convertingDocuments in progress`,
    };
  }

  const updatedRootFields = getUpdatedRootFields(mappings, baseRootMappings);
  if (updatedRootFields.length > 0) {
    return {
      ok: false,
      reason: 'root_mapping_drift',
      detail: `${indexPrefix} (${currentIndex}) root mapping drift on: ${updatedRootFields.join(
        ', '
      )}`,
    };
  }

  const unknownType = findUnknownStoredType(mappings, manifestKnownTypes, removedTypesSet);
  if (unknownType) {
    return {
      ok: false,
      reason: 'unknown_stored_type',
      detail: `${indexPrefix} (${currentIndex}) contains unrecognized stored type "${unknownType}"`,
    };
  }

  const activeTypeNames = types.map((entry) => entry.name);
  const appVersions: VirtualVersionMap = Object.fromEntries(
    types.map((entry) => [entry.name, modelVersionToVirtualVersion(entry.latestModelVersion)])
  );

  for (const source of ['mappingVersions', 'docVersions'] as const) {
    const versionCheck = verifyVersionSource({
      mappings,
      source,
      activeTypeNames,
      appVersions,
      removedTypes,
      indexPrefix,
    });
    if (!versionCheck.ok) {
      return versionCheck;
    }
  }

  return { ok: true, currentIndex };
};

/** Verifies a single GET /<prefix>_* Elasticsearch response against exact ZDT noop invariants. */
export const verifyPrefixResponse = ({
  indexPrefix,
  types,
  kibanaVersion,
  baseRootMappings = getBaseMappings(),
  response,
  manifestKnownTypes,
  removedTypes,
  removedTypesSet,
}: VerifyPrefixResponseInput): VerifyPrefixResponseResult => {
  const indices = isPlainRecord(response) ? toIndexAliasesInput(response) : undefined;
  if (!indices) {
    return {
      ok: false,
      reason: 'missing_index',
      detail: `No saved objects indices found for prefix "${indexPrefix}"`,
    };
  }

  const aliasResult = getAliases(indices);
  if (!aliasResult.ok) {
    return {
      ok: false,
      reason: 'alias_collision',
      detail: `Alias "${aliasResult.error.alias}" points to multiple indices on prefix "${indexPrefix}"`,
    };
  }

  const { aliases } = aliasResult;
  const currentIndex = getCurrentIndex({
    indices: Object.keys(indices),
    aliases,
    indexPrefix,
  });
  if (!currentIndex) {
    return {
      ok: false,
      reason: 'missing_current_index',
      detail: `Unable to resolve current index for prefix "${indexPrefix}"`,
    };
  }

  if (aliases[indexPrefix] !== currentIndex) {
    return {
      ok: false,
      reason: 'missing_global_alias',
      detail: `Global alias "${indexPrefix}" does not point to "${currentIndex}"`,
    };
  }

  const versionAlias = `${indexPrefix}_${kibanaVersion}`;
  if (aliases[versionAlias] !== currentIndex) {
    return {
      ok: false,
      reason: 'missing_version_alias',
      detail: `Version alias "${versionAlias}" does not point to "${currentIndex}"`,
    };
  }

  const rawIndexEntry = (response as Record<string, unknown>)[currentIndex];
  const rawMappings = isPlainRecord(rawIndexEntry) ? rawIndexEntry.mappings : undefined;
  if (!isPlainRecord(rawMappings) || !isPlainRecord(rawMappings.properties)) {
    return {
      ok: false,
      reason: 'missing_index_mappings',
      detail: `Mappings missing on current index "${currentIndex}"`,
    };
  }

  return verifyCurrentIndexMappings({
    indexPrefix,
    currentIndex,
    mappings: rawMappings as unknown as IndexMapping,
    baseRootMappings,
    types,
    manifestKnownTypes,
    removedTypes,
    removedTypesSet,
  });
};

export interface VerifyZdtIndicesInput {
  readonly client: EsReadOnlyClient;
  readonly kibanaVersion: string;
  readonly baseRootMappings?: IndexMappingSafe;
  readonly activePrefixes: readonly ActivePrefixTypes[];
  readonly manifestKnownTypes: ReadonlySet<string>;
  readonly removedTypes: readonly string[];
  readonly removedTypesSet: ReadonlySet<string>;
}

/** Issues parallel GET / and GET /<prefix>_* requests to verify every active saved object index is an exact ZDT noop. */
export const verifyZdtIndices = async ({
  client,
  kibanaVersion,
  baseRootMappings = getBaseMappings(),
  activePrefixes,
  manifestKnownTypes,
  removedTypes,
  removedTypesSet,
}: VerifyZdtIndicesInput): Promise<VerifyZdtIndicesResult> => {
  if (activePrefixes.length === 0) {
    return {
      ok: false,
      reason: 'no_active_prefixes',
      detail: 'No active saved object index prefixes resolved from manifest',
    };
  }

  const clusterInfoPromise = client
    .getJson('/')
    .then((body) => {
      const uuid =
        isPlainRecord(body) && typeof body.cluster_uuid === 'string' ? body.cluster_uuid : '';
      return uuid.length > 0
        ? { ok: true as const, clusterUuid: uuid }
        : {
            ok: false as const,
            reason: 'invalid_cluster_info',
            detail: 'GET / missing cluster_uuid',
          };
    })
    .catch((error: unknown) => ({
      ok: false as const,
      reason: 'elasticsearch_request_failed',
      detail: error instanceof Error ? error.message : String(error),
    }));

  const prefixPromises = activePrefixes.map(async ({ indexPrefix, types }) => {
    const startTimeHr = getEpochHrTime();
    const startMs = performance.now();
    const path = `/${encodeURIComponent(`${indexPrefix}_*`)}?ignore_unavailable=true`;

    const responseResult = await client.getJson(path).then(
      (body) => ({ ok: true as const, body }),
      (error: unknown) => ({
        ok: false as const,
        reason: 'elasticsearch_request_failed',
        detail: `${indexPrefix}: ${error instanceof Error ? error.message : String(error)}`,
      })
    );
    const durationMs = performance.now() - startMs;
    const endTimeHr = getEpochHrTime();

    if (!responseResult.ok) {
      return responseResult;
    }

    const verified = verifyPrefixResponse({
      indexPrefix,
      types,
      kibanaVersion,
      baseRootMappings,
      response: responseResult.body,
      manifestKnownTypes,
      removedTypes,
      removedTypesSet,
    });
    if (!verified.ok) {
      return verified;
    }

    return {
      ok: true as const,
      timing: {
        indexPrefix,
        currentIndex: verified.currentIndex,
        durationMs,
        startTimeHr,
        endTimeHr,
      },
    };
  });

  const [clusterResult, ...prefixResults] = await Promise.all([
    clusterInfoPromise,
    ...prefixPromises,
  ]);

  const clusterUuid = clusterResult.ok ? clusterResult.clusterUuid : undefined;
  if (!clusterResult.ok) {
    return {
      ok: false,
      reason: clusterResult.reason,
      detail: clusterResult.detail,
    };
  }

  const failedPrefix = prefixResults.find((result) => !result.ok);
  if (failedPrefix && !failedPrefix.ok) {
    return {
      ok: false,
      reason: failedPrefix.reason,
      detail: failedPrefix.detail,
      clusterUuid,
    };
  }

  const prefixTimings = prefixResults.flatMap((result) => (result.ok ? [result.timing] : []));

  return {
    ok: true,
    clusterUuid: clusterResult.clusterUuid,
    prefixTimings,
  };
};
