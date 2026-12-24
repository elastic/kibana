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

const rawToString = (raw: unknown): string =>
  raw == null ? '' : typeof raw === 'string' ? raw : JSON.stringify(raw);

const rawToStrings = (raw: unknown): string[] =>
  raw == null ? [] : (Array.isArray(raw) ? raw : [raw]).map(String);

function buildFieldHtml(
  name: string,
  field: FlatFieldSchema,
  required: Set<string>,
  raw?: unknown
): string {
  const valueAttr = raw == null ? '' : ` value="${escapeHtml(rawToString(raw))}"`;
  const selected = new Set(rawToStrings(raw));
  const selectedAttr = (choice: unknown) => (selected.has(String(choice)) ? ' selected' : '');
  const label = escapeHtml(field.title ?? name);
  const description =
    typeof field.description === 'string' && field.description.length > 0
      ? `<p class="field-help">${escapeHtml(field.description)}</p>`
      : '';
  const requiredAttr = required.has(name) ? ' required' : '';
  const requiredMarker = required.has(name) ? ' *' : '';

  if (isExternalResumeFormTextareaField(field)) {
    return `
        <label class="field" for="${escapeHtml(name)}">
          <span class="field-label">${label}${requiredMarker}</span>
          ${description}
          <textarea id="${escapeHtml(name)}" name="${escapeHtml(
            name
          )}" rows="4"${requiredAttr} placeholder="{&quot;key&quot;: &quot;value&quot;}">${escapeHtml(
            rawToString(raw)
          )}</textarea>
        </label>`;
  }

  if (field.enum && field.enum.length > 0 && field.format !== 'password') {
    const options = field.enum
      .map(
        (choice) =>
          `<option value="${escapeHtml(String(choice))}"${selectedAttr(choice)}>${escapeHtml(
            String(choice)
          )}</option>`
      )
      .join('');
    return `
        <label class="field" for="${escapeHtml(name)}">
          <span class="field-label">${label}${requiredMarker}</span>
          ${description}
          <select id="${escapeHtml(name)}" name="${escapeHtml(name)}"${requiredAttr}>
            <option value="">Select…</option>
            ${options}
          </select>
        </label>`;
  }

  const arrayEnumChoices = getArrayOfEnumChoices(field);
  if (arrayEnumChoices) {
    const options = arrayEnumChoices
      .map(
        (choice) =>
          `<option value="${escapeHtml(String(choice))}"${selectedAttr(choice)}>${escapeHtml(
            String(choice)
          )}</option>`
      )
      .join('');
    return `
        <label class="field" for="${escapeHtml(name)}">
          <span class="field-label">${label}${requiredMarker}</span>
          ${description}
          <select id="${escapeHtml(name)}" name="${escapeHtml(name)}" multiple${requiredAttr}>
            ${options}
          </select>
        </label>`;
  }

  if (field.type === 'boolean') {
    return `
        <label class="field field-checkbox" for="${escapeHtml(name)}">
          <input type="checkbox" id="${escapeHtml(name)}" name="${escapeHtml(name)}" value="true"${
            raw === true || raw === 'true' || raw === 'on' ? ' checked' : ''
          } />
          <span class="field-label">${label}</span>
          ${description}
        </label>`;
  }

  if (field.type === 'number' || field.type === 'integer') {
    return `
        <label class="field" for="${escapeHtml(name)}">
          <span class="field-label">${label}${requiredMarker}</span>
          ${description}
          <input type="number" id="${escapeHtml(name)}" name="${escapeHtml(name)}"${
            field.type === 'number' ? ' step="any"' : ''
          }${requiredAttr}${valueAttr} />
        </label>`;
  }

  const isPassword = field.format === 'password';
  const inputAttrs = isPassword ? ' autocomplete="new-password"' : valueAttr;
  return `
      <label class="field" for="${escapeHtml(name)}">
        <span class="field-label">${label}${requiredMarker}</span>
        ${description}
        <input type="${isPassword ? 'password' : 'text'}" id="${escapeHtml(name)}" name="${escapeHtml(
          name
        )}"${requiredAttr}${inputAttrs} />
      </label>`;
}

export function buildExternalResumeFormFieldsHtml(
  schema: JsonModelSchemaType | undefined,
  /** Raw submitted values, as the browser sent them, to refill the form after a 400. Without them, a checkbox shows its schema default. */
  values?: Record<string, unknown>
): string {
  // The form has no script to show and hide fields, so it shows the fields of every
  // `if`/`then`/`else` branch. Only the root fields are marked required: the browser would block
  // a submit that leaves out a field of an inactive branch. The server check reports the rest.
  const properties = getAllConditionalFields(schema)?.properties;
  if (!schema || !properties || typeof properties !== 'object') {
    return '';
  }

  const required = new Set<string>(schema.required ?? []);
  const fields = Object.entries(properties)
    .filter(([, propertySchema]) => propertySchema != null && typeof propertySchema === 'object')
    .map(([name, propertySchema]) =>
      buildFieldHtml(
        name,
        propertySchema as FlatFieldSchema,
        required,
        // Only a checkbox needs its default shown: the browser omits an unchecked box, so the
        // default never applies. A cleared text field parses as missing and keeps its default.
        values
          ? values[name]
          : (propertySchema as FlatFieldSchema).type === 'boolean'
            ? (propertySchema as FlatFieldSchema).default
            : undefined
      )
    );

  return fields.join('\n');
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
  const validator = buildFieldsZodValidator(schema);
  const result = validator.safeParse(input);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw new Error(firstIssue?.message ?? 'Input validation failed');
  }

  return result.data;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
