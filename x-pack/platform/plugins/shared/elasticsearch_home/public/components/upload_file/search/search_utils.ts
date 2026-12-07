/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import type { estypes } from '@elastic/elasticsearch';
import type { FileUploadResults } from '@kbn/file-upload-common';

const RESULTS_SIZE = 3;
const FULL_TEXT_FIELD_TYPES = new Set(['text', 'match_only_text']);
const SEMANTIC_FIELD_TYPES = new Set(['semantic_text']);
const EXACT_MATCH_FIELD_TYPES = new Set(['keyword', 'constant_keyword', 'wildcard']);
const TITLE_FIELDS = ['title', 'name', 'file_name', 'filename'];

type Mappings = FileUploadResults['mappings'];
type Pipelines = FileUploadResults['pipelines'];

type Field = [path: string, property: estypes.MappingProperty];

/** Every field with its full path, including nested fields and multi-fields. */
const getFields = (
  properties: Record<string, estypes.MappingProperty> = {},
  prefix = ''
): Field[] =>
  Object.entries(properties).flatMap(([name, property]): Field[] => {
    const path = prefix + name;
    return [
      [path, property],
      ...getFields('fields' in property ? property.fields : undefined, `${path}.`),
      ...getFields('properties' in property ? property.properties : undefined, `${path}.`),
    ];
  });

/** Paths of the fields of the given types. */
const getFieldsOfTypes = (fields: Field[], types: Set<string>): string[] =>
  fields
    .filter(([, property]) => property.type !== undefined && types.has(property.type))
    .map(([path]) => path);

/** The parent field of each multi-field, which holds the value multi-fields lack in the source. */
const getMultiFieldParents = (fields: Field[]): Record<string, string> =>
  Object.fromEntries(
    fields.flatMap(([path, property]) =>
      'fields' in property && property.fields !== undefined
        ? Object.keys(property.fields).map((name) => [`${path}.${name}`, path])
        : []
    )
  );

/**
 * The field each semantic field copies its content from, through `copy_to` in the mappings or a
 * `set` processor with `copy_from` in the ingest pipelines.
 */
const getSemanticSourceFields = (
  fields: Field[],
  pipelines: Pipelines,
  semanticFields: string[]
): Record<string, string> => {
  const pairs: Array<[string, string]> = [];
  fields.forEach(([path, property]) => {
    const copyTo = 'copy_to' in property ? property.copy_to : undefined;
    if (copyTo === undefined) {
      return;
    }
    const destinations = typeof copyTo === 'string' ? [copyTo] : copyTo;
    destinations.forEach((destination) => pairs.push([destination, path]));
  });
  pipelines?.forEach(({ processors }) => {
    processors?.forEach(({ set }: { set?: estypes.IngestSetProcessor }) => {
      if (set?.copy_from === undefined) {
        return;
      }
      pairs.push([set.field, set.copy_from]);
    });
  });
  return Object.fromEntries(pairs.filter(([destination]) => semanticFields.includes(destination)));
};

/** A search type the index can run, with the fields to pick from. */
export type SearchOption =
  | {
      type: 'fullText' | 'exactMatch';
      fields: string[];
      /** The parent field of each multi-field to pick from. */
      sourceFields: Record<string, string>;
    }
  | {
      type: 'semantic' | 'hybrid';
      fields: string[];
      /** The field each semantic field copies its content from, always a text field for hybrid. */
      sourceFields: Record<string, string>;
    };

export type SearchType = SearchOption['type'];

/** Search types the index has fields for, in tab order. */
export const getSearchOptions = (mappings: Mappings, pipelines: Pipelines): SearchOption[] => {
  const allFields = getFields(mappings?.properties);
  const fullTextFields = getFieldsOfTypes(allFields, FULL_TEXT_FIELD_TYPES);
  const semanticFields = getFieldsOfTypes(allFields, SEMANTIC_FIELD_TYPES);
  const exactMatchFields = getFieldsOfTypes(allFields, EXACT_MATCH_FIELD_TYPES);

  const sourceFields = getSemanticSourceFields(allFields, pipelines, semanticFields);
  const textSourceFields = Object.fromEntries(
    Object.entries(sourceFields).filter(([, sourceField]) => fullTextFields.includes(sourceField))
  );

  const multiFieldParents = getMultiFieldParents(allFields);
  const getParentFields = (fields: string[]): Record<string, string> =>
    Object.fromEntries(
      fields
        .filter((field) => field in multiFieldParents)
        .map((field) => [field, multiFieldParents[field]])
    );

  const options: SearchOption[] = [
    { type: 'fullText', fields: fullTextFields, sourceFields: getParentFields(fullTextFields) },
    { type: 'semantic', fields: semanticFields, sourceFields },
    {
      type: 'hybrid',
      fields: semanticFields.filter((field) => field in textSourceFields),
      sourceFields: textSourceFields,
    },
    {
      type: 'exactMatch',
      fields: exactMatchFields,
      sourceFields: getParentFields(exactMatchFields),
    },
  ];
  return options.filter(({ fields }) => fields.length > 0);
};

export type SearchRequestBody = Pick<estypes.SearchRequest, 'query' | 'retriever' | 'size'>;

/** Request body for the search type on the picked field, limited to the top results. */
export const getSearchRequestBody = (
  option: SearchOption,
  field: string,
  queryText: string
): SearchRequestBody => {
  if (option.type === 'hybrid') {
    return {
      retriever: {
        linear: {
          query: queryText,
          fields: [option.sourceFields[field], field],
          normalizer: 'minmax',
        },
      },
      size: RESULTS_SIZE,
    };
  }

  const queries: Record<typeof option.type, estypes.QueryDslQueryContainer> = {
    fullText: { match: { [field]: queryText } },
    semantic: { semantic: { field, query: queryText } },
    exactMatch: { term: { [field]: queryText } },
  };
  return {
    query: queries[option.type],
    size: RESULTS_SIZE,
  };
};

/** The first string title-like field of the search result, falling back to its ID. */
export const getHitTitle = (hit: estypes.SearchHit): string => {
  const titleValues = TITLE_FIELDS.map((field) => get(hit._source, field));
  const title = titleValues.find((value): value is string => typeof value === 'string');
  return title ?? hit._id ?? '';
};

/**
 * The searched field's value from the search result, as text. Multi-fields and fields filled by
 * `copy_to` are not in the result's source, so the value of their source field is used instead.
 */
export const getHitSnippet = (
  hit: estypes.SearchHit,
  field: string,
  sourceField?: string
): string => {
  const source = hit._source ?? {};
  const value =
    get(source, field) ?? (sourceField === undefined ? undefined : get(source, sourceField));
  if (value == null) {
    return '';
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
};

/** The Elasticsearch error message when there is one, otherwise the error's own message. */
export const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    const { body } = error as Error & { body?: { message?: string } };
    return body?.message ?? error.message;
  }
  return String(error);
};
