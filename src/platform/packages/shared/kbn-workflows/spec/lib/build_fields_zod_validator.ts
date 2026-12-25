/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JSONSchema7 } from 'json-schema';
import { z } from '@kbn/zod/v4';
import { fromJSONSchema } from '@kbn/zod/v4/from_json_schema';
import type { FromJSONSchemaOptions } from '@kbn/zod/v4/from_json_schema';
import {
  dropInactiveBranchFields,
  getAllConditionalFields,
  getConditionalRules,
  hasConditionalRules,
  mergeSchemas,
  resolveConditionalDefaults,
  resolveConditionalSchema,
  validateAgainstSpec,
} from './conditional_inputs';
import type { RenderInputValue } from './field_conversion';
import { applyBranchInputDefaults, applyInputDefaults, resolveRef } from './field_conversion';

/**
 * `unsupportedPattern` selects what happens to a `pattern` that RE2 can't compile. It defaults to
 * `reject`: the field fails every value. Pass `native` only where the caller is authenticated.
 */
export type FieldsZodValidatorOptions = Pick<FromJSONSchemaOptions, 'unsupportedPattern'>;

const schemaTypeList = (jsonSchema: JSONSchema7): string[] => {
  if (Array.isArray(jsonSchema.type)) {
    return jsonSchema.type;
  }
  return typeof jsonSchema.type === 'string' ? [jsonSchema.type] : [];
};

/**
 * `fromJSONSchema` compiles a type array without the node's `additionalProperties`, so a
 * typed map on that node has to be rebuilt as a union of one branch per type.
 */
const compileTypedMapBranch = (
  jsonSchema: JSONSchema7,
  valueSchema: z.ZodType,
  options: FieldsZodValidatorOptions
): z.ZodType => {
  const compiled = fromJSONSchema(
    { ...jsonSchema, type: 'object' } as Record<string, unknown>,
    options
  );
  return compiled instanceof z.ZodObject
    ? compiled.catchall(valueSchema)
    : z.object({}).catchall(valueSchema);
};

const compileScalarBranch = (
  jsonSchema: JSONSchema7,
  type: string,
  options: FieldsZodValidatorOptions
): z.ZodType | null => {
  const compiled = fromJSONSchema({ ...jsonSchema, type } as Record<string, unknown>, options);
  if (compiled === undefined || compiled instanceof z.ZodUnknown) {
    return null;
  }
  return compiled;
};

const unionBranches = (branches: z.ZodType[]): z.ZodType => {
  if (branches.length === 1) {
    return branches[0];
  }
  return z.union(branches as [z.ZodType, z.ZodType, ...z.ZodType[]]);
};

/**
 * Applies `additionalProperties` that fromJSONSchema does not preserve at this wrapper layer.
 *
 * - `false` → `.strict()` so extra keys are rejected
 * - a schema object on a compiled object → `.catchall`, so `getSchemaAtPath` walks unknown keys
 *   into the value shape (including map-only objects such as `rules`)
 * - a type array that includes `object` → that catchall object unioned with each other type
 *
 * `anyOf` / `oneOf` results are left as compiled. Replacing them with a record drops the
 * composition.
 *
 * Limitation: this only applies at the schema node passed directly to the converter
 * mainly for maintaining backwards compatibility with legacy flat inputs.
 * Keywords nested inside `items` or deeply nested `properties` are compiled by
 * fromJSONSchema before enrichment runs, so they cannot be reached here.
 */
function applyAdditionalProperties(
  jsonSchema: JSONSchema7,
  zodResult: z.ZodType,
  options: FieldsZodValidatorOptions,
  convertValue?: (schema: JSONSchema7) => z.ZodType
): z.ZodType {
  if (jsonSchema.additionalProperties === false && zodResult instanceof z.ZodObject) {
    return zodResult.strict();
  }

  const additional = jsonSchema.additionalProperties;
  if (
    !(convertValue && additional && typeof additional === 'object' && !Array.isArray(additional))
  ) {
    return zodResult;
  }

  const valueSchema = convertValue(additional as JSONSchema7);
  if (zodResult instanceof z.ZodObject) {
    return zodResult.catchall(valueSchema);
  }
  if (zodResult instanceof z.ZodRecord) {
    return zodResult;
  }

  const types = schemaTypeList(jsonSchema);
  const impliedObject =
    types.includes('object') ||
    (types.length === 0 && (!!jsonSchema.properties || !!jsonSchema.additionalProperties));
  if (impliedObject && (zodResult instanceof z.ZodUnknown || Array.isArray(jsonSchema.type))) {
    const branches = [
      compileTypedMapBranch(jsonSchema, valueSchema, options),
      ...types
        .filter((type) => type !== 'object')
        .map((type) => compileScalarBranch(jsonSchema, type, options))
        .filter((branch): branch is z.ZodType => branch !== null),
    ];
    return unionBranches(branches);
  }

  return zodResult;
}

/**
 * Enriches a Zod schema with constraints that the fromJSONSchema polyfill does not implement.
 * Add a new `applyX` call here whenever a new keyword X is supported in this wrapper.
 */
function enrichZodSchema(
  jsonSchema: JSONSchema7,
  zodResult: z.ZodType,
  options: FieldsZodValidatorOptions,
  convertValue?: (schema: JSONSchema7) => z.ZodType
): z.ZodType {
  return applyAdditionalProperties(jsonSchema, zodResult, options, convertValue);
}

/** Root schema type for $ref resolution (same as resolveRef's second parameter). */
type RootSchemaType = Parameters<typeof resolveRef>[1];

/**
 * Converts a JSON Schema to a Zod schema using fromJSONSchema.
 * Used as fallback when fromJSONSchema returns undefined or for $ref placeholders.
 */
export function convertJsonSchemaToZod(
  jsonSchema: JSONSchema7 | null | undefined,
  options: FieldsZodValidatorOptions = {}
): z.ZodType {
  if (!jsonSchema || typeof jsonSchema !== 'object') {
    return z.any();
  }
  if (jsonSchema.$ref) {
    return z.any();
  }
  // A fields schema with `if`/`then`/`else` rules, such as a wait-for-input schema.
  if (hasConditionalRules(jsonSchema)) {
    return buildFieldsZodValidator(jsonSchema as RootSchemaType, options);
  }
  const zodSchema = fromJSONSchema(jsonSchema as Record<string, unknown>, options);
  if (zodSchema !== undefined) {
    return enrichZodSchema(jsonSchema, zodSchema, options, (valueSchema) =>
      convertJsonSchemaToZod(valueSchema, options)
    );
  }
  return z.any();
}

/**
 * Recursively converts a JSON Schema to a Zod schema, resolving $ref against the root schema.
 * Use when you have a root schema (e.g. workflow inputs/outputs) and property schemas that may reference it.
 */
// The schema a `$ref` points to, with the keywords next to the `$ref`: a branch merged into a
// `$ref` field, for example a `format`, still applies.
const withRefResolved = (jsonSchema: JSONSchema7, rootSchema: RootSchemaType): JSONSchema7 => {
  if (!jsonSchema.$ref) {
    return jsonSchema;
  }
  const { $ref, ...siblings } = jsonSchema;
  const resolved = resolveRef($ref, rootSchema);
  return resolved ? (mergeSchemas({ ...resolved }, siblings) as JSONSchema7) : jsonSchema;
};

export function convertJsonSchemaToZodWithRefs(
  jsonSchema: JSONSchema7,
  rootSchema: RootSchemaType,
  options: FieldsZodValidatorOptions = {}
): z.ZodType {
  const schemaToConvert = withRefResolved(jsonSchema, rootSchema);

  const convertValue = (schema: JSONSchema7): z.ZodType =>
    convertJsonSchemaToZodWithRefs(schema, rootSchema, options);

  const zodSchema = fromJSONSchema(schemaToConvert as Record<string, unknown>, options);
  if (zodSchema !== undefined) {
    return enrichZodSchema(schemaToConvert, zodSchema, options, convertValue);
  }

  if (schemaToConvert.type === 'object' && schemaToConvert.properties) {
    const shape: Record<string, z.ZodType> = {};
    for (const [key, propSchema] of Object.entries(schemaToConvert.properties)) {
      const prop = propSchema as JSONSchema7;
      let zodProp = convertJsonSchemaToZodWithRefs(prop, rootSchema, options);
      const isRequired = schemaToConvert.required?.includes(key) ?? false;
      if (prop.default !== undefined) {
        zodProp = zodProp.default(prop.default);
      } else if (!isRequired) {
        zodProp = zodProp.optional();
      }
      shape[key] = zodProp;
    }
    return enrichZodSchema(schemaToConvert, z.object(shape), options, convertValue);
  }

  return convertJsonSchemaToZod(schemaToConvert, options);
}

// The validator of a fields schema without `if`/`then`/`else` rules.
function buildFlatFieldsZodValidator(
  schema: RootSchemaType | null | undefined,
  options: FieldsZodValidatorOptions = {}
): z.ZodType<Record<string, unknown>> {
  const jsonRoot = schema as JSONSchema7 | null | undefined;
  const hasProperties =
    !!jsonRoot?.properties &&
    typeof jsonRoot.properties === 'object' &&
    !Array.isArray(jsonRoot.properties);
  const hasTypedAdditionalProperties =
    !!jsonRoot?.additionalProperties &&
    typeof jsonRoot.additionalProperties === 'object' &&
    !Array.isArray(jsonRoot.additionalProperties);

  if (!schema || (!hasProperties && !hasTypedAdditionalProperties)) {
    return z.object({});
  }

  const shape: Record<string, z.ZodType> = {};
  for (const [propertyName, propertySchema] of Object.entries(jsonRoot?.properties ?? {})) {
    if (propertySchema && typeof propertySchema === 'object') {
      const jsonSchema = propertySchema as JSONSchema7;
      const resolvedSchema = withRefResolved(jsonSchema, schema);
      let zodSchema: z.ZodType = convertJsonSchemaToZodWithRefs(jsonSchema, schema, options);
      if (resolvedSchema.default !== undefined) {
        zodSchema = zodSchema.default(resolvedSchema.default);
      }
      const isRequired = schema.required?.includes(propertyName) ?? false;
      if (!isRequired && resolvedSchema.default === undefined) {
        zodSchema = zodSchema.optional();
      }
      shape[propertyName] = zodSchema;
    }
  }

  if (schema.required && hasTypedAdditionalProperties && jsonRoot) {
    const additionalSchema = jsonRoot.additionalProperties as JSONSchema7;
    for (const requiredKey of schema.required) {
      if (!Object.hasOwn(shape, requiredKey)) {
        shape[requiredKey] = convertJsonSchemaToZodWithRefs(additionalSchema, schema, options);
      }
    }
  }

  return enrichZodSchema(schema as JSONSchema7, z.object(shape), options, (valueSchema) =>
    convertJsonSchemaToZodWithRefs(valueSchema, schema, options)
  ) as z.ZodType<Record<string, unknown>>;
}

/**
 * Validates values against a fields schema with `if`/`then`/`else` rules. The Zod check of the
 * fields of the active branches comes first, so the messages match a schema without rules. The
 * spec check of the whole schema comes last. The values of fields that only an inactive branch
 * declares are dropped.
 */
const buildConditionalFieldsZodValidator = (
  schema: NonNullable<RootSchemaType>,
  options: FieldsZodValidatorOptions
): z.ZodType<Record<string, unknown>> =>
  z.record(z.string(), z.unknown()).transform((values, ctx) => {
    let resolved = resolveConditionalSchema(schema, values);
    let result = buildFlatFieldsZodValidator(resolved, options).safeParse(values);
    // A default that the check fills, for example in a nested object, can match another `if`.
    // Pick the branches again from the values with defaults until they stay the same, also when
    // the check fails: a field that only the first pick requires can make it fail. Each pass
    // parses the submitted values, so no submitted field is lost to an earlier pick.
    for (let pass = 0; pass < getConditionalRules(schema).length; pass++) {
      const filled = result.success
        ? result.data
        : (applyInputDefaults(values, resolved) ?? values);
      const next = resolveConditionalSchema(schema, filled);
      if (JSON.stringify(next) === JSON.stringify(resolved)) {
        break;
      }
      resolved = next;
      result = buildFlatFieldsZodValidator(resolved, options).safeParse(values);
    }
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.issues.push({ ...issue, input: values } as (typeof ctx.issues)[number]);
      }
      return z.NEVER;
    }
    const specIssues = validateAgainstSpec(schema as Record<string, unknown>, result.data);
    for (const { path, message } of specIssues) {
      ctx.issues.push({ code: 'custom', path, message, input: result.data });
    }
    return specIssues.length > 0 ? z.NEVER : result.data;
  }) as unknown as z.ZodType<Record<string, unknown>>;

/**
 * Builds a Zod validator for workflow fields (inputs or outputs) from a normalized JSON Schema
 * (object with properties, required, etc.). Handles required/optional, defaults, $ref resolution,
 * and root `if`/`then`/`else` rules. Use after normalizeFieldsToJsonSchema when validating field
 * payloads. To type references to the fields, use {@link buildFieldsZodShape}.
 */
export function buildFieldsZodValidator(
  schema: RootSchemaType | null | undefined,
  options: FieldsZodValidatorOptions = {}
): z.ZodType<Record<string, unknown>> {
  return schema && hasConditionalRules(schema)
    ? buildConditionalFieldsZodValidator(schema, options)
    : buildFlatFieldsZodValidator(schema, options);
}

/**
 * The shape of the fields for typing references such as `inputs.*`: every root field, and every
 * field of a conditional branch as optional. Do not use it to validate values: it ignores the
 * `if`/`then`/`else` rules.
 */
export function buildFieldsZodShape(
  schema: RootSchemaType | null | undefined,
  options: FieldsZodValidatorOptions = {}
): z.ZodType<Record<string, unknown>> {
  return buildFlatFieldsZodValidator(getAllConditionalFields(schema), options);
}

export type InputValuesResult =
  | { success: true; values: Record<string, unknown> | undefined }
  | { success: false; error: z.ZodError };

/**
 * The values that a run gets: the submitted values with the defaults of the active branches,
 * without the values that only an inactive branch declares. Runs and resumed inputs use it.
 * `renderInputValue` renders the values and the defaults, and its errors are not caught.
 */
export const resolveInputValues = (
  schema: RootSchemaType,
  inputs: Record<string, unknown> | undefined,
  renderInputValue?: RenderInputValue,
  options: FieldsZodValidatorOptions = {}
): InputValuesResult => {
  const applyDefaults = (resolved: RootSchemaType) =>
    applyInputDefaults(inputs, resolved, renderInputValue);
  if (!hasConditionalRules(schema)) {
    const values = applyDefaults(schema);
    const result = buildFieldsZodValidator(schema, options).safeParse(values ?? {});
    return result.success ? { success: true, values } : { success: false, error: result.error };
  }
  // The defaults apply to the submitted values, so a branch default replaces a root default.
  const { values } = resolveConditionalDefaults(schema, (resolved) =>
    applyBranchInputDefaults(inputs, resolved, renderInputValue)
  );
  const result = buildFieldsZodValidator(schema, options).safeParse(values ?? {});
  if (!result.success) {
    return { success: false, error: result.error };
  }
  // The validator can pick other branches after it fills nested defaults.
  const resolved = resolveConditionalSchema(schema, result.data);
  const runValues = applyDefaults(resolved);
  return {
    success: true,
    values:
      runValues &&
      dropInactiveBranchFields(schema, resolved, runValues, (field) =>
        withRefResolved(field as JSONSchema7, schema)
      ),
  };
};
