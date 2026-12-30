/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { isRecord, mergeSchemas } from './conditional_inputs';
import { resolveRef } from './field_conversion';
import type { FormInputIssue } from './form_inputs';

// Limits on a form value, whatever the form inputs allow. The submit routes also cap the body at
// `WORKFLOW_FORM_BODY_MAX_BYTES`.
export const FORM_VALUE_MAX_DEPTH = 8;
export const FORM_VALUE_MAX_ITEMS = 1000;
/** The default for a string. A larger `maxLength` on the field replaces it. */
export const FORM_VALUE_MAX_STRING_LENGTH = 10_000;

type SchemaRecord = Record<string, unknown>;

const tooLong = (max: number) =>
  i18n.translate('workflows.forms.valueTooLong', {
    defaultMessage: 'This value is too long. The limit is {max, number} characters.',
    values: { max },
  });

const TOO_DEEP = i18n.translate('workflows.forms.valueTooDeep', {
  defaultMessage: 'This value has too many nested levels. The limit is {max, number}.',
  values: { max: FORM_VALUE_MAX_DEPTH },
});

const TOO_MANY_ITEMS = i18n.translate('workflows.forms.valueTooManyItems', {
  defaultMessage: 'This value has too many items. The limit is {max, number}.',
  values: { max: FORM_VALUE_MAX_ITEMS },
});

/**
 * The first depth or size limit the value breaks, or undefined. It reads no schema, and the depth
 * limit bounds the recursion, so it is safe on any value.
 */
const findStructureIssue = (value: unknown, depth: number): string | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  if (depth >= FORM_VALUE_MAX_DEPTH) {
    return TOO_DEEP;
  }
  const keys = Array.isArray(value) ? [] : Object.keys(value);
  const items = Object.values(value);
  if (items.length > FORM_VALUE_MAX_ITEMS) {
    return TOO_MANY_ITEMS;
  }
  // An object key is a string the visitor sends too.
  if (keys.some((key) => key.length > FORM_VALUE_MAX_STRING_LENGTH)) {
    return tooLong(FORM_VALUE_MAX_STRING_LENGTH);
  }
  for (const item of items) {
    const issue = findStructureIssue(item, depth + 1);
    if (issue) {
      return issue;
    }
  }
  return undefined;
};

/** The schema with its `$ref` resolved, when it is an object. */
const toSchema = (schema: unknown, root: SchemaRecord): SchemaRecord | undefined => {
  if (!isRecord(schema)) {
    return undefined;
  }
  const { $ref, ...siblings } = schema;
  const resolved = typeof $ref === 'string' ? resolveRef($ref, root as never) : null;
  return resolved ? mergeSchemas({ ...resolved }, siblings) : schema;
};

/** The schema of a property: its own, else the one of `additionalProperties`. */
const getPropertySchema = (schema: SchemaRecord | undefined, name: string): unknown => {
  // `hasOwn`, so a key named like an object method (`toString`) never reads the prototype.
  if (isRecord(schema?.properties) && Object.hasOwn(schema.properties, name)) {
    return schema.properties[name];
  }
  return schema?.additionalProperties;
};

/** The first string over its limit, or undefined. The value passed the depth limit before. */
const findLongString = (
  value: unknown,
  schema: SchemaRecord | undefined,
  root: SchemaRecord
): string | undefined => {
  if (typeof value === 'string') {
    // A smaller `maxLength` stays with the schema check.
    const max =
      typeof schema?.maxLength === 'number'
        ? Math.max(schema.maxLength, FORM_VALUE_MAX_STRING_LENGTH)
        : FORM_VALUE_MAX_STRING_LENGTH;
    return value.length > max ? tooLong(max) : undefined;
  }
  if (Array.isArray(value)) {
    const itemSchema = toSchema(schema?.items, root);
    for (const item of value) {
      const issue = findLongString(item, itemSchema, root);
      if (issue) {
        return issue;
      }
    }
    return undefined;
  }
  if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      const issue = findLongString(item, toSchema(getPropertySchema(schema, key), root), root);
      if (issue) {
        return issue;
      }
    }
  }
  return undefined;
};

/** One issue for each field whose value breaks the depth or the size limit. */
export const checkFormValueStructure = (values: Record<string, unknown>): FormInputIssue[] =>
  Object.entries(values).flatMap(([name, value]) => {
    const message = findStructureIssue(value, 1);
    return message ? [{ path: [name], message }] : [];
  });

/**
 * One issue for each field of the schema that holds a string over its limit. `schema` has no `if`
 * rules: it is the schema of the active branches. `maxLength` is read from the field, its
 * `properties`, its `additionalProperties`, its `items` and a `$ref`, at every level. A string
 * under `anyOf`, `oneOf` or `allOf` keeps the default limit.
 */
export const checkFormStringLengths = (
  schema: unknown,
  values: Record<string, unknown>
): FormInputIssue[] => {
  const root = isRecord(schema) ? schema : {};
  const fields = isRecord(root.properties) ? root.properties : {};
  return Object.entries(fields).flatMap(([name, field]) => {
    const message = Object.hasOwn(values, name)
      ? findLongString(values[name], toSchema(field, root), root)
      : undefined;
    return message ? [{ path: [name], message }] : [];
  });
};
