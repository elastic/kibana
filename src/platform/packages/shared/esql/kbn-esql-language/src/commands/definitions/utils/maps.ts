/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { castEsToKbnFieldTypeName, KBN_FIELD_TYPES } from '@kbn/field-types';
import { isList, isMap, isStringLiteral } from '@elastic/esql';
import type { ESQLMapEntry, ESQLSingleAstItem } from '@elastic/esql/types';
import { type MapValueType } from '../../registry/complete_items';

// Strip quoted segments so foo(bar) inside strings doesn't get picked as a function
export const DOUBLE_QUOTED_STRING_REGEX = /"([^"\\]|\\.)*"/g;

// Parses mapParams format: {name='paramName', values=[val1, val2], description='param desc', type=[valuesType]}
// Captures: [1] = param name, [2] = comma-separated values
export const MAP_PARAMS_REGEX =
  /\{name='([^']*(?:''[^']*)*)'(?:,\s*values=\[([^\]]*)\])?[^,}]*(?:,\s*description='([^']*(?:''[^']*)*)')?[^,}]*(?:,\s*type=\[([^\]]*)\])?\}/g;
const STRIP_SINGLE_QUOTES_REGEX = /^'|'$/g;

type ParsedMapParameter = Record<
  string,
  {
    type: MapValueType;
    rawType: string;
    description: string;
    values: string[];
  }
>;

export function getMapNestingLevel(text: string): number {
  // Ignore braces inside quoted strings and escaped braces
  const sanitized = text
    .replace(DOUBLE_QUOTED_STRING_REGEX, '')
    .replace(/\\\{/g, '')
    .replace(/\\\}/g, '');

  const openBraces = (sanitized.match(/\{/g) || []).length;
  const closeBraces = (sanitized.match(/\}/g) || []).length;

  return openBraces - closeBraces;
}

/**
 * Checks if the cursor is inside an unclosed map expression.
 */
export function isInsideMapExpression(text: string): boolean {
  return getMapNestingLevel(text) > 0;
}

/**
 * Finds a string-keyed entry in an ES|QL map AST.
 */
export function getMapEntryByStringKeyFromAst(
  map: ESQLSingleAstItem | undefined,
  name: string
): ESQLMapEntry | undefined {
  if (!isMap(map)) {
    return undefined;
  }

  return map.entries.find(
    (entry) => isStringLiteral(entry.key) && entry.key.valueUnquoted === name
  );
}

/** Returns string literal values from a list-valued map entry. */
export function getMapStringListValuesFromAst(
  map: ESQLSingleAstItem | undefined,
  name: string
): string[] | undefined {
  const entry = getMapEntryByStringKeyFromAst(map, name);

  if (!entry || !isList(entry.value)) {
    return undefined;
  }

  return entry.value.values.filter(isStringLiteral).map(({ valueUnquoted }) => valueUnquoted);
}

const TypeMap: Partial<Record<KBN_FIELD_TYPES, MapValueType>> = {
  [KBN_FIELD_TYPES.STRING]: 'string',
  [KBN_FIELD_TYPES.NUMBER]: 'number',
  [KBN_FIELD_TYPES.BOOLEAN]: 'boolean',
};

/** A map parameter described as data, for commands that own their options. */
export interface MapParamDefinition {
  name: string;
  /** The ES|QL type of the value, like `keyword`, `integer` or `boolean`. */
  valueType: string;
  /** The accepted values, empty or omitted when any value is accepted. */
  values?: readonly string[];
  description?: string;
}

const toParsedMapParameter = (
  rawType: string,
  values: readonly string[],
  description: string
): ParsedMapParameter[string] => {
  const kbnType = castEsToKbnFieldTypeName(rawType.trim());

  return { type: TypeMap[kbnType] || 'string', rawType, description, values: [...values] };
};

/** Converts the structured parameters into the format that `parseMapParams` returns. */
export function toParsedMapParams(definitions: readonly MapParamDefinition[]): ParsedMapParameter {
  const result: ParsedMapParameter = {};

  for (const { name, valueType, values = [], description = '' } of definitions) {
    result[name] = toParsedMapParameter(valueType, values, description);
  }

  return result;
}

/**
 * Parses a mapParams definition string into ParsedMapParameter.
 *
 * Input:  "{name='boost', values=[2.5], description='Boost value', type=[float]}, {name='analyzer', values=[standard], description='analyzer used', type=[keyword]}"
 * Output: { boost: { type: 'number', ... }, analyzer: { type: 'string', ... } }
 */
export function parseMapParams(mapParamsStr: string): ParsedMapParameter {
  const result: ParsedMapParameter = {};

  for (const match of mapParamsStr.matchAll(MAP_PARAMS_REGEX)) {
    const paramName = match[1];
    const rawValues = match[2] ?? '';
    const description = match[3] ?? '';
    const rawTypes = match[4] ?? 'keyword';

    const values = rawValues
      .split(',')
      .map((val) => val.trim().replace(STRIP_SINGLE_QUOTES_REGEX, ''))
      .filter(Boolean);
    const rawType = rawTypes.split(',')[0];

    result[paramName] = toParsedMapParameter(rawType, values, description);
  }

  return result;
}
