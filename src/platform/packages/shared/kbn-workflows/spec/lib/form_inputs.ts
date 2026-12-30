/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FieldsZodValidatorOptions } from './build_fields_zod_validator';
import { buildFieldsZodValidator } from './build_fields_zod_validator';
import { getAllConditionalFields, resolveConditionalSchema } from './conditional_inputs';
import type { FormInputs } from '../schema/triggers/form_trigger_schema';

export interface FormInputIssue {
  /** The field path, for example `['contact_email']`. Empty for a form-level issue. */
  path: string[];
  message: string;
}

export type FormInputValidation =
  | { success: true; data: Record<string, unknown> }
  | { success: false; issues: FormInputIssue[] };

export const FORM_INPUT_REQUIRED_MESSAGE = 'This field is required';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The value at a field path, or `undefined` when a part of the path is missing. */
const getAt = (values: unknown, path: ReadonlyArray<PropertyKey>): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      (isRecord(value) || Array.isArray(value)) && Object.hasOwn(value, key)
        ? (value as Record<PropertyKey, unknown>)[key]
        : undefined,
    values
  );

/** A form sends an empty list for a list with no picks, so a required list must not be empty. */
const getEmptyRequiredLists = (schema: FormInputs | undefined, values: Record<string, unknown>) =>
  (schema?.required ?? []).filter((name) => {
    const value = values[name];
    return Array.isArray(value) && value.length === 0;
  });

/**
 * Validates form values against the form inputs, with the `if`/`then`/`else` rules applied. The
 * values of fields that the inputs do not declare, or that only an inactive branch declares, are
 * dropped. The server and the form both use it, so they report the same issues.
 *
 * A `pattern` that RE2 can't compile fails every value by default (`reject`), because the values
 * of a public form are untrusted. A form for signed-in users passes `native`.
 */
export const validateFormInputs = (
  schema: FormInputs | undefined,
  values: unknown,
  options: FieldsZodValidatorOptions = {}
): FormInputValidation => {
  const input = isRecord(values) ? values : {};
  // The fields of every branch: the validator drops the values of the inactive branches.
  const picked = Object.fromEntries(
    Object.keys(getAllConditionalFields(schema)?.properties ?? {})
      // `hasOwn`, so a field named like an object method (`toString`) never reads the prototype.
      .filter((name) => Object.hasOwn(input, name) && input[name] !== undefined)
      .map((name) => [name, input[name]])
  );
  const result = buildFieldsZodValidator(schema, options).safeParse(picked);
  // Checked on the parsed values too, so a `default: []` does not fill a required list. The
  // branches come from the parsed values: a default that the check fills can pick another branch.
  const checked = result.success ? result.data : picked;
  const emptyLists = getEmptyRequiredLists(resolveConditionalSchema(schema, checked), checked);
  if (result.success && emptyLists.length === 0) {
    return { success: true, data: result.data };
  }
  // One issue per field: the form shows one error under each field.
  const issues = new Map<string, FormInputIssue>();
  const addIssue = (path: string[], message: string) => {
    const key = JSON.stringify(path);
    if (!issues.has(key)) {
      issues.set(key, { path, message });
    }
  };
  for (const name of emptyLists) {
    addIssue([name], FORM_INPUT_REQUIRED_MESSAGE);
  }
  for (const issue of result.error?.issues ?? []) {
    // Zod leaves `input` out of its issues, so a missing value is read from the values.
    const isMissing = issue.path.length > 0 && getAt(picked, issue.path) === undefined;
    addIssue(issue.path.map(String), isMissing ? FORM_INPUT_REQUIRED_MESSAGE : issue.message);
  }
  return { success: false, issues: [...issues.values()] };
};
