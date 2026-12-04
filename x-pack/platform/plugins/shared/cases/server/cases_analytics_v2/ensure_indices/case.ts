/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappingProperty } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { CASE_INDEX_NAME } from '../constants';
import { CASE_INDEX_MAPPING } from '../mappings/case';
import { OBSERVABLE_IGNORE_ABOVE } from '../mappings/dynamic_templates';
import { ensureIndex, type EnsureIndexDeps } from './ensure_index';

const propertiesOf = (field?: MappingProperty) =>
  field && 'properties' in field ? field.properties : undefined;

const syncObservableKeywords = async (esClient: ElasticsearchClient): Promise<void> => {
  // Read after the new template is installed: a type first seen between a read and
  // a template update would otherwise keep the old limit indefinitely.
  const { [CASE_INDEX_NAME]: current } = await esClient.indices.getMapping({
    index: CASE_INDEX_NAME,
    filter_path: '*.mappings.properties.case.properties.observables.properties',
  });
  const observables = propertiesOf(current?.mappings.properties?.case)?.observables;
  const properties: Record<string, MappingProperty> = {};
  for (const [typeKey, field] of Object.entries(propertiesOf(observables) ?? {})) {
    if (
      field.type === 'keyword' &&
      (field.ignore_above === undefined || field.ignore_above > OBSERVABLE_IGNORE_ABOVE)
    ) {
      // ES can treat omitted mapper options as their defaults (e.g. index: true).
      properties[`case.observables.${typeKey}`] = {
        ...field,
        ignore_above: OBSERVABLE_IGNORE_ABOVE,
      };
    }
  }
  if (Object.keys(properties).length === 0) return;

  const { acknowledged } = await esClient.indices.putMapping({
    index: CASE_INDEX_NAME,
    properties,
  });
  if (!acknowledged)
    throw new Error(`Observable mapping sync for ${CASE_INDEX_NAME} was not acknowledged`);
};

/**
 * Bootstraps `.cases` (see `ensureIndex` for shared settings and failure policy).
 *
 * `index.mode: lookup` is required for `LOOKUP JOIN` from ES|QL on the
 * activity / attachments surfaces. Single primary shard; cases data fits
 * comfortably (millions of cases at ~2KB/doc is a few GB, well under
 * shard limits).
 */
export const ensureCaseIndex = (deps: EnsureIndexDeps): Promise<void> =>
  ensureIndex({
    ...deps,
    index: CASE_INDEX_NAME,
    mappings: CASE_INDEX_MAPPING,
    settings: { 'index.mode': 'lookup' },
    syncDynamicFields: () => syncObservableKeywords(deps.esClient),
  });
