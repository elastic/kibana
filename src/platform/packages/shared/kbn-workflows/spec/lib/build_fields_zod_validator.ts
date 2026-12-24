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
import { resolveRef } from './field_conversion';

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
export function convertJsonSchemaToZodWithRefs(
  jsonSchema: JSONSchema7,
  rootSchema: RootSchemaType,
  options: FieldsZodValidatorOptions = {}
): z.ZodType {
  let schemaToConvert = jsonSchema;
  if (jsonSchema.$ref) {
    const resolved = resolveRef(jsonSchema.$ref, rootSchema);
    if (resolved) {
      schemaToConvert = resolved;
    }
  }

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

/**
 * Builds a Zod validator for workflow fields (inputs or outputs) from a normalized JSON Schema
 * (object with properties, required, etc.). Handles required/optional, defaults, and $ref resolution.
 * Use after normalizeFieldsToJsonSchema when validating field payloads.
 */
export function buildFieldsZodValidator(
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
      const resolvedSchema = jsonSchema.$ref
        ? resolveRef(jsonSchema.$ref, schema) || jsonSchema
        : jsonSchema;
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
