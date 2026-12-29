/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/*
 * Conditional inputs: `if`/`then`/`else` at the root of a fields schema, alone or as the rules
 * of a root `allOf`.
 *
 * `@cfworker/json-schema` checks the `if` conditions and runs the final spec check. It follows the
 * spec, and it does not use `eval` or `new Function`, so it runs under the Kibana CSP and under
 * `--disallow-code-generation-from-strings`. Ajv needs code generation, so Kibana cannot use it.
 * The Zod validators check the fields of the active branches, so the error messages stay the same
 * as for a schema without rules.
 */

import { Validator } from '@cfworker/json-schema';
import type { OutputUnit, Schema } from '@cfworker/json-schema';
import type { JSONSchema7 } from 'json-schema';
import { mergeKibanaBuiltinWorkflowInputDefinitionsIntoRootSchema } from '../builtin_workflow_input_definitions';

type SchemaRecord = Record<string, unknown>;

/** One conditional rule: `then` applies when the values match `if`, else `else` applies. */
export interface ConditionalRule {
  if: JSONSchema7 | boolean;
  then?: JSONSchema7;
  else?: JSONSchema7;
}

export interface ConditionalIssue {
  /** The path of the value, for example `['contact', 'email']`. Empty for the whole input. */
  path: string[];
  message: string;
}

const CONDITIONAL_KEYS = ['if', 'then', 'else', 'allOf'] as const;

export const isRecord = (value: unknown): value is SchemaRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isRule = (value: unknown): value is ConditionalRule =>
  isRecord(value) && Object.hasOwn(value, 'if');

/** The rules of a fields schema: its root `if`, then each `if` in its root `allOf`. */
export const getConditionalRules = (schema: unknown): ConditionalRule[] => {
  if (!isRecord(schema)) {
    return [];
  }
  const rules: ConditionalRule[] = [];
  if (isRule(schema)) {
    rules.push({
      if: schema.if,
      then: schema.then as JSONSchema7 | undefined,
      else: schema.else as JSONSchema7 | undefined,
    });
  }
  if (Array.isArray(schema.allOf)) {
    rules.push(...schema.allOf.filter(isRule));
  }
  return rules;
};

/** True when the fields schema has at least one `if`/`then`/`else` rule. */
export const hasConditionalRules = (schema: unknown): boolean =>
  getConditionalRules(schema).length > 0;

/** The schema without its rules. */
const withoutRules = (schema: SchemaRecord): SchemaRecord => {
  const rest = { ...schema };
  for (const key of CONDITIONAL_KEYS) {
    delete rest[key];
  }
  return rest;
};

// The spec applies both schemas, so of two limits the stricter one holds.
const UPPER_LIMITS = new Set([
  'maximum',
  'exclusiveMaximum',
  'maxLength',
  'maxItems',
  'maxProperties',
]);
const LOWER_LIMITS = new Set([
  'minimum',
  'exclusiveMinimum',
  'minLength',
  'minItems',
  'minProperties',
]);

/**
 * Merges a branch into a base schema. `properties` merge field by field and deep into nested
 * objects, so do object `items`, `required` lists join, a numeric limit keeps the stricter
 * value, and any other keyword of the branch replaces the base one. The final spec check
 * applies both schemas in full, so a replaced keyword is still checked.
 */
export const mergeSchemas = (
  base: SchemaRecord,
  branch: SchemaRecord | undefined
): SchemaRecord => {
  if (!branch) {
    return base;
  }
  const merged: SchemaRecord = { ...base };
  for (const [key, value] of Object.entries(branch)) {
    if (key === 'properties' && isRecord(value)) {
      const properties: SchemaRecord = isRecord(base.properties) ? { ...base.properties } : {};
      for (const [name, field] of Object.entries(value)) {
        const current = properties[name];
        properties[name] =
          isRecord(current) && isRecord(field) ? mergeSchemas(current, field) : field;
      }
      merged.properties = properties;
    } else if (key === 'items' && isRecord(value) && isRecord(base.items)) {
      merged.items = mergeSchemas(base.items, value);
    } else if (key === 'required' && Array.isArray(value)) {
      const required = Array.isArray(base.required) ? (base.required as unknown[]) : [];
      merged.required = [...new Set([...required, ...value])];
    } else if (typeof value === 'number' && typeof base[key] === 'number') {
      const limit = base[key] as number;
      if (UPPER_LIMITS.has(key)) {
        merged[key] = Math.min(limit, value);
      } else if (LOWER_LIMITS.has(key)) {
        merged[key] = Math.max(limit, value);
      } else {
        merged[key] = value;
      }
    } else {
      merged[key] = value;
    }
  }
  return merged;
};

// The definitions that a `$ref` in a rule can point to: the schema's own and the Kibana ones.
const withDefinitions = (schema: SchemaRecord, root: SchemaRecord): SchemaRecord => {
  const withBuiltins = mergeKibanaBuiltinWorkflowInputDefinitionsIntoRootSchema(root) ?? root;
  return {
    ...schema,
    ...(isRecord(withBuiltins.definitions) ? { definitions: withBuiltins.definitions } : {}),
    ...(isRecord(withBuiltins.$defs) ? { $defs: withBuiltins.$defs } : {}),
    ...(isRecord(withBuiltins.kibana) ? { kibana: withBuiltins.kibana } : {}),
  };
};

// cfworker writes marker keys into the schema objects it compiles, so it gets its own copy: the
// schema can be frozen, for example in a Redux store. A schema is JSON, so a JSON copy is whole.
const toValidatorSchema = (schema: unknown): Schema => JSON.parse(JSON.stringify(schema));

// A schema is compiled once: the cache keys on the schema object, so it frees with the schema.
const conditionValidators = new WeakMap<object, WeakMap<object, Validator>>();

const getConditionValidator = (condition: JSONSchema7, root: SchemaRecord): Validator => {
  let byRoot = conditionValidators.get(condition);
  if (!byRoot) {
    byRoot = new WeakMap();
    conditionValidators.set(condition, byRoot);
  }
  let validator = byRoot.get(root);
  if (!validator) {
    validator = new Validator(
      toValidatorSchema(withDefinitions(condition as SchemaRecord, root)),
      '7',
      true
    );
    byRoot.set(root, validator);
  }
  return validator;
};

/**
 * Checks one `if` against the values, as the JSON Schema spec says: `required`, `const`, `enum`,
 * `anyOf`, nested `properties` and every other keyword apply.
 */
export const matchesCondition = (
  condition: JSONSchema7 | boolean | undefined,
  values: unknown,
  root: SchemaRecord = {}
): boolean => {
  if (typeof condition === 'boolean') {
    return condition;
  }
  if (!isRecord(condition)) {
    return true;
  }
  return getConditionValidator(condition, root).validate(values).valid;
};

/**
 * The values that the rules see: the submitted values with the defaults of the root fields, so a
 * rule follows a field that the run fills with its default.
 */
const withRootDefaults = (schema: SchemaRecord, values: unknown): unknown => {
  if (!isRecord(values) || !isRecord(schema.properties)) {
    return values;
  }
  const filled: SchemaRecord = { ...values };
  for (const [name, field] of Object.entries(schema.properties)) {
    if (filled[name] === undefined && isRecord(field) && field.default !== undefined) {
      filled[name] = field.default;
    }
  }
  return filled;
};

/**
 * The fields schema for these values: every rule adds its `then` when the values match its `if`,
 * else its `else`. The result has no rules, so the flat validators can check it.
 */
export const resolveConditionalSchema = <T>(schema: T, values: unknown): T => {
  if (!isRecord(schema) || !hasConditionalRules(schema)) {
    return schema;
  }
  const seen = withRootDefaults(schema, values);
  return getConditionalRules(schema).reduce<SchemaRecord>(
    (resolved, rule) =>
      mergeSchemas(
        resolved,
        (matchesCondition(rule.if, seen, schema) ? rule.then : rule.else) as
          | SchemaRecord
          | undefined
      ),
    withoutRules(schema)
  ) as T;
};

/**
 * Picks the branches and applies their defaults with `applyDefaults`, which must start from the
 * submitted values, so a branch default replaces a root default. A branch default can match
 * another `if`, so it picks again until the branches stay the same.
 */
export const resolveConditionalDefaults = <T, V>(
  schema: T,
  applyDefaults: (resolved: T) => V
): { resolved: T; values: V } => {
  let resolved = schema;
  let values = applyDefaults(schema);
  const rules = isRecord(schema) ? getConditionalRules(schema).length : 0;
  for (let pass = 0; pass <= rules; pass++) {
    const next = resolveConditionalSchema(schema, values);
    if (JSON.stringify(next) === JSON.stringify(resolved)) {
      break;
    }
    resolved = next;
    values = applyDefaults(next);
  }
  return { resolved, values };
};

const getProperties = (schema: unknown): SchemaRecord =>
  isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};

// Keeps a value when `all` does not declare it, `active` declares it or allows extra fields;
// nested objects too. `deref` resolves a `$ref` field.
const keepActiveFields = (
  all: unknown,
  active: unknown,
  values: Record<string, unknown>,
  deref: (field: SchemaRecord) => unknown
): Record<string, unknown> => {
  const allFields = getProperties(all);
  const activeSchema = isRecord(active) ? deref(active) : active;
  const activeFields = getProperties(activeSchema);
  const extra = isRecord(activeSchema) ? activeSchema.additionalProperties : undefined;
  const allowsExtra = extra === true || isRecord(extra);
  return Object.fromEntries(
    Object.entries(values)
      .filter(
        ([name]) =>
          !Object.hasOwn(allFields, name) || Object.hasOwn(activeFields, name) || allowsExtra
      )
      .map(([name, value]) => [
        name,
        isRecord(value) && Object.hasOwn(allFields, name) && Object.hasOwn(activeFields, name)
          ? keepActiveFields(allFields[name], activeFields[name], value, deref)
          : value,
      ])
  );
};

/**
 * Drops the values of the fields that only an inactive branch declares, at every level.
 * `resolved` is the schema with the active branches, from `resolveConditionalSchema`.
 */
export const dropInactiveBranchFields = (
  schema: unknown,
  resolved: unknown,
  values: Record<string, unknown>,
  deref: (field: SchemaRecord) => unknown = (field) => field
): Record<string, unknown> =>
  keepActiveFields(getAllConditionalFields(schema), resolved, values, deref);

// One field that branches declare with different schemas: any of them.
const anyOfSchemas = (fields: SchemaRecord[]): SchemaRecord => {
  const distinct = [...new Map(fields.map((field) => [JSON.stringify(field), field])).values()];
  return distinct.length === 1 ? distinct[0] : { anyOf: distinct };
};

// The fields that the branches declare, by name, each with the schema of every branch.
const collectFields = (branches: SchemaRecord[]): Map<string, SchemaRecord[]> => {
  const fields = new Map<string, SchemaRecord[]>();
  for (const branch of branches) {
    if (isRecord(branch.properties)) {
      for (const [name, field] of Object.entries(branch.properties)) {
        if (isRecord(field)) {
          fields.set(name, [...(fields.get(name) ?? []), field]);
        }
      }
    }
  }
  return fields;
};

// A field keeps its own keywords: a branch constraint, such as `minLength`, applies only while its
// branch does. The nested fields that the branches add are known, as optional.
const withBranchFields = (field: SchemaRecord, branches: SchemaRecord[]): SchemaRecord => {
  const nested = collectFields(branches);
  if (nested.size === 0) {
    return field;
  }
  const own = getProperties(field);
  const properties: SchemaRecord = { ...own };
  for (const [name, fields] of nested) {
    const current = own[name];
    properties[name] = isRecord(current) ? withBranchFields(current, fields) : anyOfSchemas(fields);
  }
  return { ...field, properties };
};

/**
 * Every field that the schema can collect: the root fields, then the fields of every branch.
 * `required` keeps only the root list, because a branch field is set only when its branch applies.
 * Use it to type `inputs.*` references, not to validate values.
 */
export const getAllConditionalFields = <T>(schema: T): T => {
  if (!isRecord(schema) || !hasConditionalRules(schema)) {
    return schema;
  }
  const branches = getConditionalRules(schema)
    .flatMap((rule) => [rule.then, rule.else])
    .filter(isRecord);
  return withBranchFields(withoutRules(schema), branches) as T;
};

// Keywords whose error only says that a subschema failed. The subschema error says why.
const SUMMARY_KEYWORDS = new Set([
  'allOf',
  'anyOf',
  'oneOf',
  'if',
  'then',
  'else',
  'properties',
  'items',
  'additionalProperties',
  '$ref',
]);

const REQUIRED_PROPERTY = /required property "(.+)"\.$/;

const toPath = (instanceLocation: string): string[] =>
  instanceLocation
    .replace(/^#\/?/, '')
    .split('/')
    .filter((part) => part !== '')
    .map((part) => decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~'));

const toIssue = ({ instanceLocation, keyword, error }: OutputUnit): ConditionalIssue => {
  const path = toPath(instanceLocation);
  const missing = keyword === 'required' ? REQUIRED_PROPERTY.exec(error)?.[1] : undefined;
  return missing === undefined
    ? { path, message: error }
    : { path: [...path, missing], message: 'Required' };
};

// Keywords whose value is one schema, a list of schemas, or a map of schemas.
const SCHEMA_KEYWORDS = new Set(['items', 'additionalProperties', 'not', 'then', 'else']);
const SCHEMA_LIST_KEYWORDS = new Set(['allOf', 'anyOf', 'oneOf', 'items']);
const SCHEMA_MAP_KEYWORDS = new Set(['properties', 'patternProperties']);

/**
 * `format` is left to Zod: the two libraries read some formats a little differently. Only the
 * schemas that Zod also checks lose their formats: the fields and their branches. An `if` and the
 * `definitions` that it can point to keep them, so this check picks the same branch as
 * `resolveConditionalSchema`. Literal values, such as a `const` object, stay as they are.
 */
const withoutFormats = (schema: unknown): unknown => {
  if (!isRecord(schema)) {
    return schema;
  }
  const result: SchemaRecord = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'format' && typeof value === 'string') {
      // Left out: Zod checks it.
    } else if (SCHEMA_LIST_KEYWORDS.has(key) && Array.isArray(value)) {
      result[key] = value.map(withoutFormats);
    } else if (SCHEMA_MAP_KEYWORDS.has(key) && isRecord(value)) {
      result[key] = Object.fromEntries(
        Object.entries(value).map(([name, field]) => [name, withoutFormats(field)])
      );
    } else if (SCHEMA_KEYWORDS.has(key)) {
      result[key] = withoutFormats(value);
    } else {
      result[key] = value;
    }
  }
  return result;
};

const specValidators = new WeakMap<object, Validator>();

// Declares in `schema`, at every level, each field of `all` that it lacks, with an empty schema.
const withFieldsDeclared = (schema: SchemaRecord, all: SchemaRecord): SchemaRecord => {
  if (!isRecord(all.properties)) {
    return schema;
  }
  const own = getProperties(schema);
  const properties: SchemaRecord = { ...own };
  for (const [name, field] of Object.entries(all.properties)) {
    const current = own[name];
    properties[name] =
      isRecord(current) && isRecord(field) ? withFieldsDeclared(current, field) : (current ?? {});
  }
  return { ...schema, properties };
};

/**
 * The spec applies an `additionalProperties` only to the `properties` next to it, so a field that
 * only a branch declares would count as an extra one. Kibana departs from draft-07 here on
 * purpose: each object lists every branch field with an empty schema, which declares the field
 * and adds no constraint. The Zod check of the resolved schema already applies
 * `additionalProperties` to the fields of the inactive branches.
 */
const withBranchFieldsDeclared = (schema: SchemaRecord): SchemaRecord =>
  withFieldsDeclared(schema, getAllConditionalFields(schema));

/**
 * Checks values against the whole fields schema, rules included, as the JSON Schema spec says.
 * Run it after the Zod check of the resolved schema: it finds what the merge of the branches
 * cannot express, for example a branch `maxLength` together with a root `maxLength`.
 */
export const validateAgainstSpec = (schema: SchemaRecord, values: unknown): ConditionalIssue[] => {
  let validator = specValidators.get(schema);
  if (!validator) {
    const merged = mergeKibanaBuiltinWorkflowInputDefinitionsIntoRootSchema(schema) ?? schema;
    validator = new Validator(
      toValidatorSchema(withoutFormats(withBranchFieldsDeclared(merged))),
      '7',
      false
    );
    specValidators.set(schema, validator);
  }
  let output: ReturnType<Validator['validate']>;
  try {
    output = validator.validate(values);
  } catch (error) {
    // For example a `$ref` that does not resolve. The first line names it; the rest lists schemas.
    const message = error instanceof Error ? error.message : String(error);
    return [{ path: [], message: message.split('\n')[0].trim() }];
  }
  const { valid, errors } = output;
  if (valid) {
    return [];
  }
  const issues = new Map<string, ConditionalIssue>();
  const causes = errors.filter(({ keyword }) => !SUMMARY_KEYWORDS.has(keyword));
  // A failed `oneOf` can have no failed subschema: the value matched more than one of them.
  // Then the summary errors are all there is, and the deepest one says the most.
  const reported =
    causes.length > 0
      ? causes
      : [...errors].sort((a, b) => b.instanceLocation.length - a.instanceLocation.length);
  for (const unit of reported) {
    const issue = toIssue(unit);
    const key = JSON.stringify(issue.path);
    if (!issues.has(key)) {
      issues.set(key, issue);
    }
  }
  return [...issues.values()];
};
