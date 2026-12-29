/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';

export interface RuntimeAndAliasFields {
  /** Mapping-level runtime field names, dotted. Composite runtime fields contribute their sub-fields. */
  runtimeFields: string[];
  /** Alias field names, dotted. */
  aliasFields: string[];
  /** Set when the mapping could not be read; the two lists are empty then. */
  warning?: string;
}

interface RuntimeFieldDefinition {
  type?: string;
  fields?: Record<string, unknown>;
}

interface MappingNode {
  path?: unknown;
  properties?: Record<string, unknown>;
}

interface IndexMappingResponse {
  mappings?: {
    runtime?: Record<string, unknown>;
    properties?: Record<string, unknown>;
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const getRuntimeFieldNames = (runtime: Record<string, unknown>): string[] =>
  Object.entries(runtime).flatMap(([name, definition]) => {
    const { type, fields }: RuntimeFieldDefinition = isRecord(definition) ? definition : {};
    if (type === 'composite') {
      return isRecord(fields) ? Object.keys(fields).map((subField) => `${name}.${subField}`) : [];
    }
    return [name];
  });

const getAliasFieldNames = (properties: Record<string, unknown>, prefix = ''): string[] =>
  Object.entries(properties).flatMap(([name, definition]) => {
    const node: MappingNode = isRecord(definition) ? definition : {};
    const fullName = `${prefix}${name}`;
    if (typeof node.path === 'string') {
      return [fullName];
    }
    return isRecord(node.properties) ? getAliasFieldNames(node.properties, `${fullName}.`) : [];
  });

export const getRuntimeAndAliasFieldsWarning = (index: string[], reason: string): string =>
  `Failed to read the runtime and alias fields of ${index.join(
    ', '
  )}: ${reason}. Alerts may be missing the values of runtime and alias fields.`;

/**
 * Reads the mapping-level runtime fields and alias fields of the rule's indices, so the ES|QL
 * executor can keep them in the query output: they are the only values an alert takes from
 * the `fields` API that are not part of `_source`. On any error the lists are empty and a
 * rule-execution warning is returned.
 */
export const getRuntimeAndAliasFields = async ({
  esClient,
  index,
}: {
  esClient: ElasticsearchClient;
  index: string[];
}): Promise<RuntimeAndAliasFields> => {
  try {
    const response: Record<string, IndexMappingResponse> = await esClient.indices.getMapping({
      index,
      filter_path: ['*.mappings.runtime', '**.path'],
      ignore_unavailable: true,
      allow_no_indices: true,
    });

    const runtimeFields = new Set<string>();
    const aliasFields = new Set<string>();
    for (const { mappings } of Object.values(response)) {
      if (isRecord(mappings?.runtime)) {
        getRuntimeFieldNames(mappings.runtime).forEach((name) => runtimeFields.add(name));
      }
      if (isRecord(mappings?.properties)) {
        getAliasFieldNames(mappings.properties).forEach((name) => aliasFields.add(name));
      }
    }

    return {
      runtimeFields: [...runtimeFields].sort(),
      aliasFields: [...aliasFields].sort(),
    };
  } catch (error) {
    return {
      runtimeFields: [],
      aliasFields: [],
      warning: getRuntimeAndAliasFieldsWarning(index, error?.message ?? 'Unknown error'),
    };
  }
};
