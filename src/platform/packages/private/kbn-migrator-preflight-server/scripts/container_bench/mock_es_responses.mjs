/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const deepClone = (value) => JSON.parse(JSON.stringify(value));

const toVirtualVersion = (modelVersion) => `10.${modelVersion}.0`;

const buildBasePrefixVersions = (manifest, prefix) => {
  const types = manifest.indices[prefix] ?? [];
  return Object.fromEntries(
    types.map((entry) => [entry.name, toVirtualVersion(entry.latestModelVersion)])
  );
};

const findTypeByPredicate = (manifest, prefix, predicate) => {
  const types = manifest.indices[prefix] ?? [];
  const coreMatch = types.find((entry) => entry.pluginId === 'core' && predicate(entry));
  return coreMatch ?? types.find(predicate);
};

const buildHealthyIndexEntry = (manifest, prefix, version) => {
  const versions = buildBasePrefixVersions(manifest, prefix);
  return {
    aliases: {
      [prefix]: {},
      [`${prefix}_${version}`]: {},
    },
    mappings: {
      ...deepClone(manifest.baseRootMappings),
      _meta: {
        mappingVersions: { ...versions },
        docVersions: { ...versions },
        migrationState: { convertingDocuments: false },
      },
    },
  };
};

export const buildScenarioIndexResponse = (manifest, prefix, scenario) => {
  const version = manifest.kibanaVersion;
  const indexName = `${prefix}_001`;
  const baseEntry = buildHealthyIndexEntry(manifest, prefix, version);
  const isPrimaryPrefix = prefix === '.kibana';

  if (!isPrimaryPrefix && scenario !== 'same_version_rollback') {
    return { [indexName]: baseEntry };
  }

  switch (scenario) {
    case 'ok':
      return { [indexName]: baseEntry };
    case 'same_version_rollback':
      return {
        [indexName]: {
          ...baseEntry,
          aliases: { ...baseEntry.aliases, [`${prefix}_9.6.0`]: {} },
        },
      };
    case 'legacy_pre_10_clamped': {
      const zeroType = findTypeByPredicate(manifest, prefix, (t) => t.latestModelVersion === 0);
      if (zeroType) {
        baseEntry.mappings._meta.mappingVersions[zeroType.name] = '8.9.0';
        baseEntry.mappings._meta.docVersions[zeroType.name] = '8.9.0';
      }
      return { [indexName]: baseEntry };
    }
    case 'disabled_and_removed_meta': {
      const synthTypes = (manifest.indices[prefix] ?? []).filter(
        (t) => t.pluginId === 'synthetics'
      );
      synthTypes.forEach((t) => {
        baseEntry.mappings._meta.mappingVersions[t.name] = '10.99.0';
        baseEntry.mappings._meta.docVersions[t.name] = '10.99.0';
      });
      const removedSample = manifest.removedTypes[0];
      if (removedSample) {
        baseEntry.mappings._meta.mappingVersions[removedSample] = '10.1.0';
        baseEntry.mappings._meta.docVersions[removedSample] = '10.1.0';
      }
      return { [indexName]: baseEntry };
    }
    case 'lagged_doc_version': {
      const bumped = findTypeByPredicate(manifest, prefix, (t) => t.latestModelVersion >= 1);
      if (bumped) {
        baseEntry.mappings._meta.docVersions[bumped.name] = toVirtualVersion(
          bumped.latestModelVersion - 1
        );
      }
      return { [indexName]: baseEntry };
    }
    case 'mapping_mismatch': {
      const bumped = findTypeByPredicate(manifest, prefix, (t) => t.latestModelVersion >= 1);
      if (bumped) {
        baseEntry.mappings._meta.mappingVersions[bumped.name] = toVirtualVersion(
          bumped.latestModelVersion - 1
        );
      }
      return { [indexName]: baseEntry };
    }
    case 'schema_rollback': {
      const anyType = findTypeByPredicate(manifest, prefix, () => true);
      if (anyType) {
        const higher = toVirtualVersion(anyType.latestModelVersion + 1);
        baseEntry.mappings._meta.mappingVersions[anyType.name] = higher;
        baseEntry.mappings._meta.docVersions[anyType.name] = higher;
      }
      return { [indexName]: baseEntry };
    }
    case 'root_field_drift':
      baseEntry.mappings.properties.updated_at = { type: 'keyword' };
      return { [indexName]: baseEntry };
    case 'missing_index':
      return {};
    case 'missing_global_alias':
      return {
        [indexName]: { ...baseEntry, aliases: { [`${prefix}_${version}`]: {} } },
      };
    case 'missing_version_alias':
      return {
        [indexName]: { ...baseEntry, aliases: { [prefix]: {} } },
      };
    case 'alias_collision':
      return {
        [indexName]: baseEntry,
        [`${prefix}_002`]: {
          ...deepClone(baseEntry),
          aliases: { [`${prefix}_shared_alias`]: {} },
        },
        [`${prefix}_003`]: {
          ...deepClone(baseEntry),
          aliases: { [`${prefix}_shared_alias`]: {} },
        },
      };
    case 'v2_index':
      return {
        [indexName]: {
          ...baseEntry,
          mappings: {
            ...deepClone(manifest.baseRootMappings),
            _meta: { migrationMappingPropertyHashes: { config: 'abc' }, indexTypesMap: {} },
          },
        },
      };
    case 'v2_partial_index':
      return {
        [indexName]: {
          ...baseEntry,
          mappings: {
            ...deepClone(manifest.baseRootMappings),
            _meta: { mappingVersions: buildBasePrefixVersions(manifest, prefix) },
          },
        },
      };
    case 'unknown_algo_index':
      return {
        [indexName]: {
          ...baseEntry,
          mappings: { ...deepClone(manifest.baseRootMappings), _meta: {} },
        },
      };
    case 'converting_documents':
      baseEntry.mappings._meta.migrationState = { convertingDocuments: true };
      return { [indexName]: baseEntry };
    case 'unknown_stored_type_mapping':
      baseEntry.mappings._meta.mappingVersions['mystery-unknown-type'] = '10.0.0';
      return { [indexName]: baseEntry };
    case 'unknown_stored_type_doc':
      baseEntry.mappings._meta.docVersions['mystery-unknown-doc-type'] = '10.0.0';
      return { [indexName]: baseEntry };
    default:
      return { [indexName]: baseEntry };
  }
};
