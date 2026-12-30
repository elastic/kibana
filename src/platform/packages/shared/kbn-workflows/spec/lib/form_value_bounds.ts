/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { getConditionalRules, isRecord } from './conditional_inputs';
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

/** The schemas of a property, or of the list items when `name` is undefined. */
const getChildSchemas = (schemas: SchemaRecord[], name?: string): SchemaRecord[] =>
  schemas
    .map(({ properties, items }) => {
      if (name === undefined) {
        return items;
      }
      // `hasOwn`, so a key named like an object method (`toString`) never reads the prototype.
      return isRecord(properties) && Object.hasOwn(properties, name) ? properties[name] : undefined;
    })
    .filter(isRecord);

/** The schemas of one field: the root one, then the one of every `then` and `else` branch. */
const getFieldSchemas = (schema: unknown, name: string): SchemaRecord[] =>
  getChildSchemas(
    [schema, ...getConditionalRules(schema).flatMap((rule) => [rule.then, rule.else])].filter(
      isRecord
    ),
    name
  );

/**
 * The default limit, or the largest `maxLength` above it. A smaller `maxLength` stays with the
 * schema check, and so does the choice of the branch that applies.
 */
const getMaxStringLength = (schemas: SchemaRecord[]): number =>
  Math.max(
    FORM_VALUE_MAX_STRING_LENGTH,
    ...schemas.map(({ maxLength }) => (typeof maxLength === 'number' ? maxLength : 0))
  );

/** The first limit the value breaks, or undefined. The depth limit also bounds the recursion. */
const findBoundIssue = (
  value: unknown,
  schemas: SchemaRecord[],
  depth: number
): string | undefined => {
  if (typeof value === 'string') {
    const max = getMaxStringLength(schemas);
    return value.length > max ? tooLong(max) : undefined;
  }
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  if (depth >= FORM_VALUE_MAX_DEPTH) {
    return TOO_DEEP;
  }
  if (Array.isArray(value)) {
    if (value.length > FORM_VALUE_MAX_ITEMS) {
      return TOO_MANY_ITEMS;
    }
    const itemSchemas = getChildSchemas(schemas);
    for (const item of value) {
      const issue = findBoundIssue(item, itemSchemas, depth + 1);
      if (issue) {
        return issue;
      }
    }
    return undefined;
  }
  const entries = Object.entries(value);
  if (entries.length > FORM_VALUE_MAX_ITEMS) {
    return TOO_MANY_ITEMS;
  }
  for (const [key, item] of entries) {
    // An object key is a string the visitor sends too.
    if (key.length > FORM_VALUE_MAX_STRING_LENGTH) {
      return tooLong(FORM_VALUE_MAX_STRING_LENGTH);
    }
    const issue = findBoundIssue(item, getChildSchemas(schemas, key), depth + 1);
    if (issue) {
      return issue;
    }
  }
  return undefined;
};

/**
 * One issue for each field whose value breaks a limit. `maxLength` is read from the field, its
 * `properties` and its `items`, at every level. A string under `$ref`, `anyOf`, `oneOf` or
 * `additionalProperties` keeps the default limit.
 */
export const checkFormValueBounds = (
  schema: unknown,
  values: Record<string, unknown>
): FormInputIssue[] =>
  Object.entries(values).flatMap(([name, value]) => {
    const message = findBoundIssue(value, getFieldSchemas(schema, name), 1);
    return message ? [{ path: [name], message }] : [];
  });
