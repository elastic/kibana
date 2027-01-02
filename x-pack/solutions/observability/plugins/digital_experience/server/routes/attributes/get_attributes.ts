/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  ATTRIBUTE_NAMESPACE_FIELD_PREFIXES,
  ATTRIBUTE_NAMESPACES,
  type ApplicationAttribute,
  type ApplicationAttributesResponse,
  type AttributeNamespace,
} from '../../../common/attributes';
import { runEsql, timeFilter } from '../../lib/esql';
import type { ApplicationSearch } from '../application_tab_route';
import {
  attributeSessionsColumn,
  attributeSessionsQuery,
  attributeValuesQuery,
  type AttributeValueRow,
} from './attribute_queries';

export const ATTRIBUTE_FIELDS_SPAN_NAME = 'get_attributes_fields';
export const ATTRIBUTE_SESSIONS_SPAN_NAME = 'get_attributes_sessions';
export const ATTRIBUTE_VALUES_SPAN_NAME = 'get_attributes_values';

/**
 * The most attributes whose sessions are counted. An application sets a few of them, so this
 * only bounds what a mapping full of keys costs.
 */
export const MAX_ATTRIBUTE_CANDIDATES = 200;

/** The mapped types whose values read as text, so that a value is shown as the application set it. */
const VALUE_FIELD_TYPES: ReadonlySet<string> = new Set([
  'keyword',
  'boolean',
  'long',
  'integer',
  'short',
  'byte',
  'double',
  'float',
  'half_float',
  'scaled_float',
  'unsigned_long',
]);

interface AttributeField {
  key: string;
  namespace: AttributeNamespace;
  field: string;
}

/**
 * The attributes of the application's namespaces the mapping has, from the field names. A field
 * mapped with several types (by different indices) can't be read as one, and is left out.
 */
const toAttributeFields = (fields: estypes.FieldCapsResponse['fields'] = {}): AttributeField[] =>
  Object.entries(fields).flatMap(([field, types]): AttributeField[] => {
    const typeNames = Object.keys(types).filter((type) => type !== 'unmapped');
    const namespace = ATTRIBUTE_NAMESPACES.find((candidate) =>
      field.startsWith(ATTRIBUTE_NAMESPACE_FIELD_PREFIXES[candidate])
    );
    if (!namespace || typeNames.length !== 1 || !VALUE_FIELD_TYPES.has(typeNames[0])) {
      return [];
    }
    const key = field.slice(ATTRIBUTE_NAMESPACE_FIELD_PREFIXES[namespace].length);
    return key.length > 0 ? [{ key, namespace, field }] : [];
  });

const filterOf = ({
  start,
  end,
  environment,
  kuery,
}: Pick<
  ApplicationSearch,
  'start' | 'end' | 'environment' | 'kuery'
>): estypes.QueryDslQueryContainer => {
  const period = timeFilter(start, end, environment);
  return kuery ? { bool: { filter: [period, kuery] } } : period;
};

/**
 * The attributes the application's sessions carry in the period, those of the most sessions first,
 * with their most frequent values: the choices of a filter, a breakdown or a funnel's count.
 */
export const getAttributes = async (
  search: ApplicationSearch & { size: number; valueSize: number }
): Promise<ApplicationAttributesResponse> => {
  const { esClient, serviceName, environment, filters, indices, size, valueSize } = search;
  const filter = filterOf(search);
  const { fields } = await esClient.fieldCaps(ATTRIBUTE_FIELDS_SPAN_NAME, {
    index: indices.telemetryLogs,
    fields: ATTRIBUTE_NAMESPACES.map(
      (namespace) => `${ATTRIBUTE_NAMESPACE_FIELD_PREFIXES[namespace]}*`
    ),
    // Skips the indices without documents of the period, which have no attributes to list
    index_filter: { bool: { filter: [filter] } },
    ignore_unavailable: true,
  });
  const candidates = toAttributeFields(fields)
    .sort((a, b) => a.field.localeCompare(b.field))
    .slice(0, MAX_ATTRIBUTE_CANDIDATES);
  if (candidates.length === 0) {
    return { serviceName, attributes: [] };
  }

  const queryParams = { serviceName, environment, filters, indices };
  const [counts] = await runEsql<Record<string, number>>(
    esClient,
    ATTRIBUTE_SESSIONS_SPAN_NAME,
    attributeSessionsQuery({ ...queryParams, fields: candidates.map(({ field }) => field) }),
    filter
  );
  const present = candidates
    .map((candidate, index) => ({
      ...candidate,
      sessions: counts?.[attributeSessionsColumn(index)] ?? 0,
    }))
    .filter(({ sessions }) => sessions > 0)
    .sort((a, b) => b.sessions - a.sessions || a.key.localeCompare(b.key))
    .slice(0, size);

  const attributes = await Promise.all(
    present.map(async ({ field, ...attribute }): Promise<ApplicationAttribute> => {
      const rows = await runEsql<AttributeValueRow>(
        esClient,
        ATTRIBUTE_VALUES_SPAN_NAME,
        attributeValuesQuery({ ...queryParams, field, limit: valueSize }),
        filter
      );
      return {
        ...attribute,
        field,
        values: rows.map(({ value, sessions }) => ({ value, sessions })),
      };
    })
  );
  return { serviceName, attributes };
};
