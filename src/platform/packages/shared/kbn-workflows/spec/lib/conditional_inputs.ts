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

const isRecord = (value: unknown): value is SchemaRecord =>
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

/**
 * Merges a branch into a base schema. `properties` merge field by field and deep into nested
 * objects, `required` lists join, and any other keyword of the branch replaces the base one.
 * The final spec check applies both schemas in full, so a replaced keyword is still checked.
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
    } else if (key === 'required' && Array.isArray(value)) {
      const required = Array.isArray(base.required) ? (base.required as unknown[]) : [];
      merged.required = [...new Set([...required, ...value])];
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
      withDefinitions(condition as SchemaRecord, root) as Schema,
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
 * Every field that the schema can collect: the root fields, then the fields of every branch.
 * `required` keeps only the root list, because a branch field is set only when its branch applies.
 * Use it to type `inputs.*` references, not to validate values.
 */
export const getAllConditionalFields = <T>(schema: T): T => {
  if (!isRecord(schema) || !hasConditionalRules(schema)) {
    return schema;
  }
  const root = withoutRules(schema);
  const properties: SchemaRecord = isRecord(root.properties) ? { ...root.properties } : {};
  for (const rule of getConditionalRules(schema)) {
    for (const branch of [rule.then, rule.else]) {
      if (isRecord(branch) && isRecord(branch.properties)) {
        for (const [name, field] of Object.entries(branch.properties)) {
          const current = properties[name];
          properties[name] =
            isRecord(current) && isRecord(field)
              ? mergeSchemas(field, current)
              : (current ?? field);
        }
      }
    }
  }
  return { ...root, properties } as T;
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

// `format` is left to Zod: the two libraries read some formats a little differently. An `if`
// keeps its formats, so this check picks the same branch as `resolveConditionalSchema`.
const withoutFormats = (schema: unknown): unknown => {
  if (Array.isArray(schema)) {
    return schema.map(withoutFormats);
  }
  if (!isRecord(schema)) {
    return schema;
  }
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, value]) => !(key === 'format' && typeof value === 'string'))
      .map(([key, value]) => [key, key === 'if' ? value : withoutFormats(value)])
  );
};

const specValidators = new WeakMap<object, Validator>();

/**
 * Checks values against the whole fields schema, rules included, as the JSON Schema spec says.
 * Run it after the Zod check of the resolved schema: it finds what the merge of the branches
 * cannot express, for example a branch `maxLength` together with a root `maxLength`.
 */
export const validateAgainstSpec = (schema: SchemaRecord, values: unknown): ConditionalIssue[] => {
  let validator = specValidators.get(schema);
  if (!validator) {
    const merged = mergeKibanaBuiltinWorkflowInputDefinitionsIntoRootSchema(schema) ?? schema;
    validator = new Validator(withoutFormats(merged) as Schema, '7', false);
    specValidators.set(schema, validator);
  }
  const { valid, errors } = validator.validate(values);
  if (valid) {
    return [];
  }
  const issues = new Map<string, ConditionalIssue>();
  for (const unit of errors.filter(({ keyword }) => !SUMMARY_KEYWORDS.has(keyword))) {
    const issue = toIssue(unit);
    const key = JSON.stringify(issue.path);
    if (!issues.has(key)) {
      issues.set(key, issue);
    }
  }
  return [...issues.values()];
};
