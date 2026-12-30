/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JSONSchema7 } from 'json-schema';
import { buildFieldsZodValidator } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import {
  getAllConditionalFields,
  isRecord,
  resolveConditionalSchema,
} from '@kbn/workflows/spec/lib/conditional_inputs';
import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import { JSON_MODEL_CONDITIONAL_RULES_MAX } from '@kbn/workflows/spec/schema/common/json_model_shape_schema';

type FlatFieldSchema = JSONSchema7 & {
  type?: string;
  enum?: unknown[];
  items?: JSONSchema7;
};

export function isExternalResumeFormTextareaField(field: FlatFieldSchema): boolean {
  if (field.type === 'object') {
    return true;
  }

  if (field.type === 'array') {
    const itemEnum = field.items?.enum;
    return !(Array.isArray(itemEnum) && itemEnum.length > 0);
  }

  if (field.enum && field.enum.length > 0) {
    return false;
  }

  const supportedScalarTypes = new Set(['string', 'number', 'integer', 'boolean']);
  return field.type == null || !supportedScalarTypes.has(field.type);
}

function getArrayOfEnumChoices(field: FlatFieldSchema): unknown[] | undefined {
  if (field.type !== 'array') {
    return undefined;
  }

  const itemEnum = field.items?.enum;
  if (!Array.isArray(itemEnum) || itemEnum.length === 0) {
    return undefined;
  }

  return itemEnum;
}

function parseFieldValue(name: string, field: FlatFieldSchema, raw: unknown): unknown | undefined {
  if (isExternalResumeFormTextareaField(field)) {
    if (raw == null || raw === '') {
      return undefined;
    }
    try {
      return JSON.parse(String(raw));
    } catch {
      throw new Error(`Invalid JSON for field "${name}"`);
    }
  }

  if (field.type === 'boolean') {
    return raw === true || raw === 'true' || raw === 'on';
  }

  if (raw == null || raw === '') {
    return undefined;
  }

  if (field.type === 'number' || field.type === 'integer') {
    const parsed = Number(raw);
    if (Number.isNaN(parsed)) {
      throw new Error(`Invalid number for field "${name}"`);
    }
    return parsed;
  }

  const arrayEnumChoices = getArrayOfEnumChoices(field);
  if (arrayEnumChoices) {
    if (raw == null || raw === '' || (Array.isArray(raw) && raw.length === 0)) {
      return undefined;
    }

    const values = Array.isArray(raw) ? raw : [raw];
    // The browser sends strings. Map each back to its enum value, so `[1, 2]` stays numbers.
    return values.map(
      (value) =>
        arrayEnumChoices.find((choice) => String(choice) === String(value)) ?? String(value)
    );
  }

  return String(raw);
}

/** Parses every field of a form post. Returns the values and one error per field that fails. */
export function parseExternalResumeFormFields(
  body: Record<string, unknown>,
  schema: JsonModelSchemaType | undefined
): { input: Record<string, unknown>; errors: Record<string, string> } {
  const input: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  // Every branch field: the validator drops the values of the inactive branches.
  const properties = getAllConditionalFields(schema)?.properties;
  if (!properties || typeof properties !== 'object') {
    return { input, errors };
  }

  const rootFields = isRecord(schema?.properties) ? schema.properties : {};
  // An unchecked box sends nothing. A box of a branch is `false` only while its branch applies.
  const uncheckedBranchBoxes: string[] = [];
  for (const [name, propertySchema] of Object.entries(properties)) {
    if (
      isRecord(propertySchema) &&
      propertySchema.type === 'boolean' &&
      body[name] === undefined &&
      !Object.hasOwn(rootFields, name)
    ) {
      uncheckedBranchBoxes.push(name);
    } else if (propertySchema != null && typeof propertySchema === 'object') {
      try {
        const parsed = parseFieldValue(name, propertySchema as FlatFieldSchema, body[name]);
        if (parsed !== undefined || (propertySchema as FlatFieldSchema).type === 'boolean') {
          input[name] = parsed;
        }
      } catch (error) {
        errors[name] = error instanceof Error ? error.message : String(error);
      }
    }
  }
  if (schema) {
    for (const name of getActiveBoxes(schema, input, uncheckedBranchBoxes)) input[name] = false;
  }

  return { input, errors };
}

// A chain of boxes needs one pass per rule, so a schema that settles always fits. The form is
// public: rules that never settle stop here, and the final validation rejects the result.
const MAX_BOX_PASSES = JSON_MODEL_CONDITIONAL_RULES_MAX + 2;

// A `false` box can switch branches on or off, so repeat until a set of boxes comes back:
// a stable set, or a cycle that the final validation rejects.
const getActiveBoxes = (
  schema: JsonModelSchemaType,
  input: Record<string, unknown>,
  boxes: string[]
): string[] => {
  let filled: string[] = [];
  const seen = new Set<string>();
  while (!seen.has(JSON.stringify(filled)) && seen.size < MAX_BOX_PASSES) {
    seen.add(JSON.stringify(filled));
    const values = { ...input, ...Object.fromEntries(filled.map((name) => [name, false])) };
    const active = resolveConditionalSchema(schema, values).properties ?? {};
    filled = boxes.filter((name) => Object.hasOwn(active, name));
  }
  return filled;
};

export function parseExternalResumeFormBody(
  body: Record<string, unknown>,
  schema: JsonModelSchemaType | undefined
): Record<string, unknown> {
  const { input, errors } = parseExternalResumeFormFields(body, schema);
  const [firstError] = Object.values(errors);
  if (firstError) {
    throw new Error(firstError);
  }
  return input;
}

export function validateExternalResumeInput(
  input: Record<string, unknown>,
  schema: JsonModelSchemaType | undefined
): Record<string, unknown> {
  // The values are untrusted, so a pattern that RE2 can't compile fails every value.
  const validator = buildFieldsZodValidator(schema, { unsupportedPattern: 'reject' });
  const result = validator.safeParse(input);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw new Error(firstIssue?.message ?? 'Input validation failed');
  }

  return result.data;
}
