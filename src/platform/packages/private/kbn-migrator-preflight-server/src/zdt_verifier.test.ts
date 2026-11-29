/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getBaseMappings } from '@kbn/core-saved-objects-utils-server';
import type { EsReadOnlyClient } from './es_client';
import { createZdtEsResponse } from './test_helpers';
import { verifyPrefixResponse, verifyZdtIndices } from './zdt_verifier';

describe('zdt_verifier', () => {
  const kibanaVersion = '9.4.0';
  const types = [
    { name: 'config', latestModelVersion: 0, pluginId: 'core' },
    { name: 'space', latestModelVersion: 2, pluginId: 'spaces' },
  ];
  const manifestKnownTypes = new Set(['config', 'space', 'disabled-plugin-type']);
  const removedTypes = ['legacy-removed-type'];
  const removedTypesSet = new Set(removedTypes);

  it('passes when ZDT index matches exact active versions, clamping pre-10.0.0 and ignoring disabled/removed types', () => {
    const response = createZdtEsResponse({
      prefix: '.kibana',
      kibanaVersion,
      mappingVersions: {
        config: '8.8.0',
        space: '10.2.0',
        'disabled-plugin-type': '10.9.0',
        'legacy-removed-type': '10.1.0',
      },
      docVersions: {
        config: '8.8.0',
        space: '10.2.0',
        'disabled-plugin-type': '10.1.0',
        'legacy-removed-type': '10.1.0',
      },
    });

    const result = verifyPrefixResponse({
      indexPrefix: '.kibana',
      types,
      kibanaVersion,
      response,
      manifestKnownTypes,
      removedTypes,
      removedTypesSet,
    });

    expect(result).toEqual({ ok: true, currentIndex: '.kibana_001' });
  });

  it('fails closed when response has no indices', () => {
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: {},
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'missing_index' });
  });

  it('fails closed on multi-index alias collision', () => {
    const base = createZdtEsResponse({
      prefix: '.kibana',
      kibanaVersion,
      indexName: '.kibana_001',
      mappingVersions: { config: '10.0.0', space: '10.2.0' },
    });
    const colliding = {
      ...base,
      '.kibana_002': {
        aliases: { '.kibana': {} },
        mappings: base['.kibana_001'].mappings,
      },
    };

    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: colliding,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'alias_collision' });
  });

  it('fails closed when global or versioned alias is missing', () => {
    const missingGlobal = {
      '.kibana_001': {
        aliases: { '.kibana_9.4.0': {} },
        mappings: createZdtEsResponse({
          prefix: '.kibana',
          mappingVersions: { config: '10.0.0', space: '10.2.0' },
        })['.kibana_001'].mappings,
      },
    };
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: missingGlobal,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'missing_global_alias' });

    const missingVersion = {
      '.kibana_001': {
        aliases: { '.kibana': {} },
        mappings: createZdtEsResponse({
          prefix: '.kibana',
          mappingVersions: { config: '10.0.0', space: '10.2.0' },
        })['.kibana_001'].mappings,
      },
    };
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: missingVersion,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'missing_version_alias' });
  });

  it('fails closed on non-ZDT algorithm, convertingDocuments, and root mapping drift', () => {
    const v2Response = {
      '.kibana_001': {
        aliases: { '.kibana': {}, '.kibana_9.4.0': {} },
        mappings: {
          ...getBaseMappings(),
          _meta: {
            migrationMappingPropertyHashes: { config: 'hash1' },
            indexTypesMap: { config: 'config' },
          },
        },
      },
    };
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: v2Response,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'non_zdt_algorithm' });

    const partiallyMigratedResponse = {
      '.kibana_001': {
        aliases: { '.kibana': {}, '.kibana_9.4.0': {} },
        mappings: {
          ...getBaseMappings(),
          _meta: {
            mappingVersions: { config: '10.0.0', space: '10.2.0' },
          },
        },
      },
    };
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: partiallyMigratedResponse,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'non_zdt_algorithm' });

    const convertingResponse = createZdtEsResponse({
      prefix: '.kibana',
      kibanaVersion,
      mappingVersions: { config: '10.0.0', space: '10.2.0' },
      extraMeta: { convertingDocuments: true },
    });
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: convertingResponse,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'converting_documents' });

    const driftedMappings = {
      ...getBaseMappings(),
      properties: {
        ...getBaseMappings().properties,
        managed: { type: 'keyword' },
      },
      _meta: {
        migrationState: { convertingDocuments: false },
        mappingVersions: { config: '10.0.0', space: '10.2.0' },
        docVersions: { config: '10.0.0', space: '10.2.0' },
      },
    };
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: {
          '.kibana_001': {
            aliases: { '.kibana': {}, '.kibana_9.4.0': {} },
            mappings: driftedMappings,
          },
        },
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'root_mapping_drift' });
    const driftedManifestBase = {
      ...getBaseMappings(),
      properties: {
        ...getBaseMappings().properties,
        custom_manifest_root_field: { type: 'keyword' as const },
      },
    };
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        baseRootMappings: driftedManifestBase,
        response: createZdtEsResponse({
          prefix: '.kibana',
          kibanaVersion,
          mappingVersions: { config: '10.0.0', space: '10.2.0' },
        }),
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'root_mapping_drift' });
  });

  it('fails closed on unknown stored type before filtering', () => {
    const unknownTypeResponse = createZdtEsResponse({
      prefix: '.kibana',
      kibanaVersion,
      mappingVersions: { config: '10.0.0', space: '10.2.0', 'unrecognized-custom-type': '10.0.0' },
      docVersions: { config: '10.0.0', space: '10.2.0' },
    });

    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: unknownTypeResponse,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'unknown_stored_type' });
  });

  it('fails closed on lagged docVersions, schema-changing rollback, and forward mapping migration', () => {
    const laggedDocVersions = createZdtEsResponse({
      prefix: '.kibana',
      kibanaVersion,
      mappingVersions: { config: '10.0.0', space: '10.2.0' },
      docVersions: { config: '10.0.0', space: '10.1.0' },
    });
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: laggedDocVersions,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'doc_version_mismatch' });

    const rollback = createZdtEsResponse({
      prefix: '.kibana',
      kibanaVersion,
      mappingVersions: { config: '10.0.0', space: '10.3.0' },
      docVersions: { config: '10.0.0', space: '10.3.0' },
    });
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: rollback,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'version_rollback' });

    const forwardUpgrade = createZdtEsResponse({
      prefix: '.kibana',
      kibanaVersion,
      mappingVersions: { config: '10.0.0', space: '10.1.0' },
      docVersions: { config: '10.0.0', space: '10.1.0' },
    });
    expect(
      verifyPrefixResponse({
        indexPrefix: '.kibana',
        types,
        kibanaVersion,
        response: forwardUpgrade,
        manifestKnownTypes,
        removedTypes,
        removedTypesSet,
      })
    ).toMatchObject({ ok: false, reason: 'mapping_version_mismatch' });
  });

  it('issues parallel GET / and GET /<prefix>_* across all active prefixes', async () => {
    const requestedPaths: string[] = [];
    const client: EsReadOnlyClient = {
      getJson: async (path: string) => {
        requestedPaths.push(path);
        if (path === '/') {
          return { cluster_uuid: 'cluster-123' };
        }
        if (path === '/.kibana_*?ignore_unavailable=true') {
          return createZdtEsResponse({
            prefix: '.kibana',
            kibanaVersion,
            mappingVersions: { config: '10.0.0', space: '10.2.0' },
          });
        }
        return createZdtEsResponse({
          prefix: '.kibana_alerting_cases',
          kibanaVersion,
          mappingVersions: { alert: '10.4.0' },
        });
      },
      close: () => undefined,
    };

    const result = await verifyZdtIndices({
      client,
      kibanaVersion,
      activePrefixes: [
        { indexPrefix: '.kibana', types },
        {
          indexPrefix: '.kibana_alerting_cases',
          types: [{ name: 'alert', latestModelVersion: 4, pluginId: 'alerting' }],
        },
      ],
      manifestKnownTypes: new Set(['config', 'space', 'alert']),
      removedTypes: [],
      removedTypesSet: new Set(),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.clusterUuid).toBe('cluster-123');
    expect(result.prefixTimings.map((t) => t.indexPrefix)).toEqual([
      '.kibana',
      '.kibana_alerting_cases',
    ]);
    expect(requestedPaths).toEqual([
      '/',
      '/.kibana_*?ignore_unavailable=true',
      '/.kibana_alerting_cases_*?ignore_unavailable=true',
    ]);
  });
});
