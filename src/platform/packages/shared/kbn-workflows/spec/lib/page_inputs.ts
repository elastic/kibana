/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JSONSchema7, JSONSchema7Definition } from 'json-schema';
import { buildFieldsZodValidator } from './build_fields_zod_validator';
import type { JsonModelSchemaType } from '../schema/common/json_model_schema';
import type { PageInputs } from '../schema/triggers/page_trigger_schema';

type FieldSchemas = Record<string, JSONSchema7>;

export interface PageInputIssue {
  /** The field path, for example `['contact_email']`. Empty for a form-level issue. */
  path: string[];
  message: string;
}

export type PageInputValidation =
  | { success: true; data: Record<string, unknown> }
  | { success: false; issues: PageInputIssue[] };

export const PAGE_INPUT_REQUIRED_MESSAGE = 'This field is required';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toFieldSchemas = (properties: unknown): FieldSchemas =>
  isRecord(properties) ? (properties as FieldSchemas) : {};

/**
 * Checks one `if` condition against the values. The condition is read as an object schema, so
 * `properties` and `required` with `const` or `enum` work as expected.
 *
 * The check uses Zod, not Ajv. Kibana forbids code generation from strings in Node
 * (`--disallow-code-generation-from-strings`) and in the browser (CSP), and Ajv needs it.
 */
export const matchesPageInputCondition = (
  condition: JSONSchema7Definition | undefined,
  values: unknown
): boolean => {
  if (typeof condition === 'boolean') {
    return condition;
  }
  if (!condition) {
    return true;
  }
  const validator = buildFieldsZodValidator({
    type: 'object',
    properties: toFieldSchemas(condition.properties) as JsonModelSchemaType['properties'],
    required: condition.required,
  });
  return validator.safeParse(isRecord(values) ? values : {}).success;
};

const mergeBranch = (
  properties: FieldSchemas,
  required: Set<string>,
  branch: JSONSchema7 | undefined
): void => {
  if (!branch) {
    return;
  }
  for (const [name, fieldSchema] of Object.entries(toFieldSchemas(branch.properties))) {
    // A branch narrows a root field: the keywords of both apply.
    properties[name] = { ...(properties[name] ?? {}), ...fieldSchema };
  }
  for (const name of branch.required ?? []) {
    required.add(name);
  }
};

/**
 * Flattens the `allOf` rules of page inputs for the given values. Every rule whose `if` matches
 * adds its `then`. Every other rule adds its `else`. The result has no `allOf`, so the flat
 * validators can check it.
 */
export const resolvePageInputsSchema = (
  schema: PageInputs | undefined,
  values: unknown
): JsonModelSchemaType | undefined => {
  if (!schema) {
    return undefined;
  }
  const { allOf, ...root } = schema;
  if (!allOf?.length) {
    return root as JsonModelSchemaType;
  }
  const properties: FieldSchemas = { ...toFieldSchemas(root.properties) };
  const required = new Set<string>(root.required ?? []);
  for (const rule of allOf) {
    const branch = matchesPageInputCondition(rule.if as JSONSchema7, values)
      ? rule.then
      : rule.else;
    mergeBranch(properties, required, branch as JSONSchema7 | undefined);
  }
  return {
    ...root,
    properties: properties as JsonModelSchemaType['properties'],
    required: [...required],
  } as JsonModelSchemaType;
};

/**
 * Every field that the page can collect: the root fields and the fields of every branch, all
 * optional. Steps read `page.inputs.*` against this schema, because a branch field is set only
 * when its branch applies.
 */
export const getAllPageInputFields = (
  schema: PageInputs | undefined
): JsonModelSchemaType | undefined => {
  if (!schema) {
    return undefined;
  }
  const { allOf, ...root } = schema;
  if (!allOf?.length) {
    return root as JsonModelSchemaType;
  }
  const properties: FieldSchemas = { ...toFieldSchemas(root.properties) };
  for (const rule of allOf) {
    for (const branch of [rule.then, rule.else] as Array<JSONSchema7 | undefined>) {
      for (const [name, fieldSchema] of Object.entries(toFieldSchemas(branch?.properties))) {
        properties[name] = properties[name] ?? fieldSchema;
      }
    }
  }
  return { ...root, properties: properties as JsonModelSchemaType['properties'] };
};

// A missing value fails as `invalid_type`, or as `invalid_value` for an enum.
const toIssueMessage = (issue: { input?: unknown; message: string }): string =>
  issue.input === undefined ? PAGE_INPUT_REQUIRED_MESSAGE : issue.message;

/** A form sends an empty list for a list with no items, so a required list must not be empty. */
const isMissing = (value: unknown, isRequired: boolean): boolean =>
  value === undefined || (isRequired && Array.isArray(value) && value.length === 0);

/**
 * Validates page values against the page inputs, with the conditional rules applied. The values
 * of fields that no active rule declares are dropped, so a hidden field never reaches the
 * workflow. The server and the page form both use it, so they report the same issues.
 */
export const validatePageInputs = (
  schema: PageInputs | undefined,
  values: unknown
): PageInputValidation => {
  const resolved = resolvePageInputsSchema(schema, values);
  const input = isRecord(values) ? values : {};
  const fieldNames = Object.keys(resolved?.properties ?? {});
  const required = new Set(resolved?.required ?? []);
  const picked = Object.fromEntries(
    fieldNames
      // `hasOwn`, so a field named like an object method (`toString`) never reads the prototype.
      .filter((name) => Object.hasOwn(input, name) && !isMissing(input[name], required.has(name)))
      .map((name) => [name, input[name]])
  );
  const result = buildFieldsZodValidator(resolved).safeParse(picked);
  if (result.success) {
    return { success: true, data: result.data };
  }
  // One issue per field: the form shows one error under each field.
  const issues = new Map<string, PageInputIssue>();
  for (const issue of result.error.issues) {
    const path = issue.path.map(String);
    const key = JSON.stringify(path);
    if (!issues.has(key)) {
      issues.set(key, { path, message: toIssueMessage(issue) });
    }
  }
  return { success: false, issues: [...issues.values()] };
};
