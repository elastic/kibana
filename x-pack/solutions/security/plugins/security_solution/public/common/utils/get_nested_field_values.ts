/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject, JsonValue } from '@kbn/utility-types';

const isJsonObject = (value: JsonValue): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Returns the values of `fieldName` from a fields API response, including leaves of `nested` fields,
 * which the fields API groups under their nested parent as an array of objects keyed by relative path.
 * Values repeated across nested objects are returned once, as the alert flyout and Timeline show them.
 */
export const getNestedFieldValues = (
  fields: Readonly<Record<string, JsonValue>>,
  fieldName: string
): JsonValue[] | undefined => {
  if (Object.hasOwn(fields, fieldName)) {
    const value = fields[fieldName];
    return Array.isArray(value) ? value : [value];
  }

  let splitIndex = fieldName.lastIndexOf('.');
  while (splitIndex > 0) {
    const parent = fields[fieldName.slice(0, splitIndex)];
    if (Array.isArray(parent)) {
      const childFieldName = fieldName.slice(splitIndex + 1);
      const values = parent.flatMap((entry) =>
        isJsonObject(entry) ? (getNestedFieldValues(entry, childFieldName) ?? []) : []
      );
      return values.length > 0 ? [...new Set(values)] : undefined;
    }
    splitIndex = fieldName.lastIndexOf('.', splitIndex - 1);
  }

  return undefined;
};
