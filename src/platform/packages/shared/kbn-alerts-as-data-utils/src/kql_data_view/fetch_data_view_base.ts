/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { DataViewBase } from '@kbn/es-query';
import { castEsToKbnFieldTypeName } from '@kbn/field-types';
import type { CachedDataViewField, DataViewFieldCache } from './data_view_field_cache';

const NESTED_ES_TYPE = 'nested';
const OBJECT_ES_TYPE = 'object';
const CONFLICT_FIELD_TYPE = 'conflict';

export interface FieldCapsClient {
  fieldCaps: (params: estypes.FieldCapsRequest) => Promise<estypes.FieldCapsResponse>;
}

export interface FetchDataViewBaseParams {
  esClient: FieldCapsClient;
  index: string | string[];
  fieldNames: string[];
  cache?: DataViewFieldCache;
}

const isQueryableEsType = (esType: string): boolean =>
  esType !== NESTED_ES_TYPE && esType !== OBJECT_ES_TYPE && !esType.startsWith('_');

// Elasticsearch returns the object and nested ancestors of every field that a request matched.
const isUnderNestedField = (name: string, fieldCaps: estypes.FieldCapsResponse['fields']) => {
  const segments = name.split('.');
  return segments
    .slice(0, -1)
    .some(
      (_, position) =>
        fieldCaps[segments.slice(0, position + 1).join('.')]?.[NESTED_ES_TYPE] != null
    );
};

const toDataViewField = (
  name: string,
  fieldCaps: estypes.FieldCapsResponse['fields']
): CachedDataViewField => {
  const esTypes = Object.keys(fieldCaps[name]);
  // Object, nested and metadata fields, and the children of a nested field, are left out
  // so that they convert exactly as they do without a data view.
  if (!esTypes.every(isQueryableEsType) || isUnderNestedField(name, fieldCaps)) {
    return null;
  }
  const fieldTypes = [...new Set(esTypes.map((esType) => castEsToKbnFieldTypeName(esType)))];
  return {
    name,
    type: fieldTypes.length === 1 ? fieldTypes[0] : CONFLICT_FIELD_TYPE,
    esTypes,
    scripted: false,
  };
};

/** Builds a minimal data view for the given fields from `_field_caps`, so KQL conversion can use field types. */
export const fetchDataViewBase = async ({
  esClient,
  index,
  fieldNames,
  cache,
}: FetchDataViewBaseParams): Promise<DataViewBase | undefined> => {
  const title = Array.isArray(index) ? index.join(',') : index;
  const uniqueFieldNames = [...new Set(fieldNames)];

  // A field name pattern is matched against the data view, so a data view that only holds the
  // fields named elsewhere in the query would narrow the pattern. Such queries get no data view.
  if (uniqueFieldNames.length === 0 || uniqueFieldNames.some((name) => name.includes('*'))) {
    return undefined;
  }

  const fieldsByName = new Map<string, CachedDataViewField>();
  const fieldNamesToFetch: string[] = [];
  for (const name of uniqueFieldNames) {
    const cachedField = cache?.get(title, name);
    if (cachedField === undefined) {
      fieldNamesToFetch.push(name);
    } else {
      fieldsByName.set(name, cachedField);
    }
  }

  if (fieldNamesToFetch.length > 0) {
    const { fields: fieldCaps } = await esClient.fieldCaps({
      index,
      fields: fieldNamesToFetch,
      ignore_unavailable: true,
      allow_no_indices: true,
      expand_wildcards: ['open', 'hidden'],
    });
    for (const name of fieldNamesToFetch) {
      // Fields that are not mapped (yet) are not cached, so they are looked up again next time.
      if (Object.hasOwn(fieldCaps, name)) {
        const field = toDataViewField(name, fieldCaps);
        fieldsByName.set(name, field);
        cache?.set(title, name, field);
      }
    }
  }

  // Kept in the order the names were given.
  const fields = uniqueFieldNames.flatMap((name) => fieldsByName.get(name) ?? []);

  return { title, fields };
};
