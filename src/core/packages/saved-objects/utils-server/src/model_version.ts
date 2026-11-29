/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Semver, { SemVer } from 'semver';
import type { IndexMapping, IndexMappingMeta } from './mappings_types';

export const modelVersionVirtualMajor = 10;

export const initialModelVersion = '10.0.0';

export type VirtualVersion = string;

export type VirtualVersionMap = Record<string, VirtualVersion>;

/** Asserts that the provided number or string is a non-negative integer model version. */
export const assertValidModelVersion = (modelVersion: string | number): number => {
  const parsed = typeof modelVersion === 'string' ? parseFloat(modelVersion) : modelVersion;
  if (!Number.isInteger(parsed)) {
    throw new Error('Model version must be an integer');
  }
  if (parsed < 0) {
    throw new Error('Model version cannot be negative');
  }
  return parsed;
};

/** Converts a model version number or string to its virtual semver representation. */
export const modelVersionToVirtualVersion = (modelVersion: number | string): string => {
  const validatedModelVersion = assertValidModelVersion(modelVersion);
  return `${modelVersionVirtualMajor}.${validatedModelVersion}.0`;
};

/** Asserts that the provided string is a valid semver virtual version. */
export const assertValidVirtualVersion = (virtualVersion: string): string => {
  const semver = Semver.parse(virtualVersion);
  if (!semver) {
    throw new Error('Virtual versions must be valid semver versions');
  }
  return virtualVersion;
};

export interface CompareModelVersionMapParams {
  appVersions: VirtualVersionMap;
  indexVersions: VirtualVersionMap;
  deletedTypes: string[];
}

export type CompareModelVersionStatus = 'greater' | 'lesser' | 'equal' | 'conflict';

export interface CompareModelVersionDetails {
  greater: string[];
  lesser: string[];
  equal: string[];
}

export interface CompareModelVersionResult {
  status: CompareModelVersionStatus;
  details: CompareModelVersionDetails;
}

/** Compares application and index virtual version maps while excluding deleted types. */
export const compareVirtualVersions = ({
  appVersions,
  indexVersions,
  deletedTypes,
}: CompareModelVersionMapParams): CompareModelVersionResult => {
  const deletedTypeSet = new Set(deletedTypes);
  const allTypes = [
    ...new Set([...Object.keys(appVersions), ...Object.keys(indexVersions)]),
  ].filter((type) => !deletedTypeSet.has(type));

  const details: CompareModelVersionDetails = {
    greater: [],
    lesser: [],
    equal: [],
  };

  allTypes.forEach((type) => {
    const appVersion = appVersions[type] ?? '0.0.0';
    const indexVersion = indexVersions[type] ?? '0.0.0';
    const comparison = Semver.compare(appVersion, indexVersion);

    if (comparison > 0) {
      details.greater.push(type);
    } else if (comparison < 0) {
      details.lesser.push(type);
    } else {
      details.equal.push(type);
    }
  });

  const hasGreater = details.greater.length > 0;
  const hasLesser = details.lesser.length > 0;
  const status: CompareModelVersionStatus =
    hasGreater && hasLesser ? 'conflict' : hasGreater ? 'greater' : hasLesser ? 'lesser' : 'equal';

  return {
    status,
    details,
  };
};

export interface GetModelVersionsFromMappingsOpts {
  mappings: IndexMapping;
  source: 'mappingVersions' | 'docVersions';
  knownTypes?: string[];
  minimumVirtualVersion?: string;
}

/** Extracts virtual version mappings from an index mapping's `_meta` block. */
export const getVirtualVersionsFromMappings = ({
  mappings,
  source,
  knownTypes,
  minimumVirtualVersion,
}: GetModelVersionsFromMappingsOpts): VirtualVersionMap | undefined => {
  if (!mappings._meta) {
    return undefined;
  }

  return getVirtualVersionsFromMappingMeta({
    meta: mappings._meta,
    source,
    knownTypes,
    minimumVirtualVersion,
  });
};

export interface GetModelVersionsFromMappingMetaOpts {
  meta: IndexMappingMeta;
  source: 'mappingVersions' | 'docVersions';
  knownTypes?: string[];
  minimumVirtualVersion?: string;
}

/** Extracts virtual version mappings from index mapping metadata, clamping to an optional floor. */
export const getVirtualVersionsFromMappingMeta = ({
  meta,
  source,
  knownTypes,
  minimumVirtualVersion,
}: GetModelVersionsFromMappingMetaOpts): VirtualVersionMap | undefined => {
  const indexVersions = source === 'mappingVersions' ? meta.mappingVersions : meta.docVersions;
  if (!indexVersions) {
    return undefined;
  }

  const minVersion = minimumVirtualVersion
    ? { raw: minimumVirtualVersion, parsed: new SemVer(minimumVirtualVersion) }
    : undefined;
  const typeSet = knownTypes ? new Set(knownTypes) : undefined;

  return Object.entries(indexVersions).reduce<VirtualVersionMap>((versions, [type, rawVersion]) => {
    if (!typeSet || typeSet.has(type)) {
      const validatedVersion = assertValidVirtualVersion(rawVersion);
      versions[type] =
        minVersion && minVersion.parsed.compare(validatedVersion) === 1
          ? minVersion.raw
          : validatedVersion;
    }
    return versions;
  }, {});
};
