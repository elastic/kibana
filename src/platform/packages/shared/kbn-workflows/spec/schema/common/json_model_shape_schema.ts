/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { builtinWorkflowInputDefinitionRefSchema } from '../../builtin_workflow_input_definitions';

/**
 * JSON Schema type values (Draft 7 / 2020-12 standard).
 * Single source of truth – used in both the Zod schema definition
 * and YAML editor autocomplete suggestions.
 */
export const JSON_SCHEMA_TYPE_VALUES = [
  'object',
  'array',
  'string',
  'number',
  'integer',
  'boolean',
  'null',
] as const;

export type JsonSchemaType = (typeof JSON_SCHEMA_TYPE_VALUES)[number];

/**
 * Common JSON Schema format annotation values (Draft 7 / 2020-12 standard).
 * Single source of truth for autocomplete suggestions.
 * Reference: https://json-schema.org/draft-07/schema#section-7.3
 *
 * Validated formats are the ones fromJSONSchema enforces. `password` only masks
 * the input on workflow pages and wait-for-input forms; the submitted value is
 * still stored and shown in plain text in the execution. Omitted formats
 * (ipv4, ipv6, hostname, regex, etc.) are not enforced, so we don't suggest them.
 */
export const JSON_SCHEMA_FORMAT_VALUES = [
  'date-time',
  'date',
  'time',
  'email',
  'uuid',
  'uri',
  'password',
  // Workflow forms only: an upload field. The submit replaces the file token with the file details.
  'file',
] as const;

export interface JsonSchema {
  [key: string]: unknown;
  type?: JsonSchemaType | JsonSchemaType[];
  title?: string;
  description?: string;
  format?: string;
  default?: string | number | boolean | null | object;
  $ref?: string;

  // Logical Composition (allOf is omitted)
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];

  // Structure
  properties?: Record<string, JsonSchema>;
  /** `true`/`false`, or a schema describing the value of unknown keys (typed maps). */
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema | JsonSchema[];
  required?: string[];

  // Reusability
  definitions?: Record<string, JsonSchema>;
  $defs?: Record<string, JsonSchema>;

  // Constraints
  enum?: (string | number | boolean | null | object)[];
  const?: string | number | boolean | null | object;
  multipleOf?: number;
  minimum?: number;
  exclusiveMinimum?: number;
  maximum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
}

/** True when `additionalProperties` is a value schema rather than a boolean. */
export const isSchemaValuedAdditionalProperties = (
  additionalProperties: unknown
): additionalProperties is JsonSchema =>
  typeof additionalProperties === 'object' &&
  additionalProperties !== null &&
  !Array.isArray(additionalProperties);

/**
 * JSON Schema property keywords available for autocomplete.
 * Derived from JsonSchema type – the `satisfies` clause ensures
 * every entry is a valid key of JsonSchema.
 * Update this list when adding new fields to the JsonSchema type.
 */
export const JSON_SCHEMA_PROPERTY_KEYS = [
  'type',
  'title',
  'description',
  'format',
  'default',
  'enum',
  'const',
  'properties',
  'additionalProperties',
  'required',
  'items',
  'anyOf',
  'oneOf',
  '$ref',
  'definitions',
  'minimum',
  'exclusiveMinimum',
  'maximum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'pattern',
  'multipleOf',
  'minItems',
  'maxItems',
  'uniqueItems',
] as const satisfies readonly (keyof JsonSchema)[];

/** Shared `type` keyword (single type or array of types). */
const jsonSchemaTypeField = z
  .union([z.enum(JSON_SCHEMA_TYPE_VALUES), z.array(z.enum(JSON_SCHEMA_TYPE_VALUES))])
  .optional();

/**
 * Zod schema representing any JSON Schema node (Draft 7 / 2020-12)
 * Used recursively inside property definitions, anyOf/oneOf, etc...
 * Only includes keywords that the fromJSONSchema converter actually enforces
 */
export const JsonModelShapeSchema: z.ZodType<JsonSchema> = z
  .lazy(() =>
    z.object({
      type: jsonSchemaTypeField,
      title: z.string().optional(),
      description: z.string().optional(),
      format: z.enum(JSON_SCHEMA_FORMAT_VALUES).optional(),
      default: z.any().optional(),
      $ref: builtinWorkflowInputDefinitionRefSchema.optional(),

      // --- Logical Operators ---
      anyOf: z.array(JsonModelShapeSchema).optional(),
      oneOf: z.array(JsonModelShapeSchema).optional(),

      // --- Object Properties ---
      properties: z.record(z.string(), JsonModelShapeSchema).optional(),
      additionalProperties: z.union([z.boolean(), JsonModelShapeSchema]).optional(),
      required: z.array(z.string()).optional(),

      // --- Array Properties ---
      items: z.union([JsonModelShapeSchema, z.array(JsonModelShapeSchema)]).optional(),
      minItems: z.number().int().nonnegative().optional(),
      maxItems: z.number().int().nonnegative().optional(),
      uniqueItems: z.boolean().optional(),

      // --- Reusability ---
      definitions: z.record(z.string(), JsonModelShapeSchema).optional(),
      $defs: z.record(z.string(), JsonModelShapeSchema).optional(),

      // --- Value Constraints ---
      const: z.any().optional(),
      enum: z.array(z.any()).optional(),
      multipleOf: z.number().positive().optional(),
      minimum: z.number().optional(),
      exclusiveMinimum: z.number().optional(),
      maximum: z.number().optional(),
      exclusiveMaximum: z.number().optional(),
      minLength: z.number().int().nonnegative().optional(),
      maxLength: z.number().int().nonnegative().optional(),
      pattern: z.string().optional(),
    })
  )
  .meta({ jsonSchemaModel: true });

/**
 * Root-level JSON Schema shape for workflow inputs.
 * Only exposes object-level keywords (properties, required, definitions, etc.)
 * so that monaco-yaml autocomplete at the `inputs:` level does not suggest
 * irrelevant constraint keywords like enum, maxLength, minimum, etc.
 * Individual property schemas inside `properties` still use the full
 * JsonModelShapeSchema with all keywords available.
 */
/** The most `if`/`then`/`else` rules that a root `allOf` can hold. */
export const JSON_MODEL_CONDITIONAL_RULES_MAX = 50;

/**
 * A `then` or `else` branch: the fields it adds and the fields it makes required. A field that
 * the root also declares gets the keywords of both, merged deep into nested objects.
 */
export const JsonModelBranchShapeSchema = lazySchema(() =>
  z
    .object({
      description: z.string().optional(),
      properties: z.record(z.string(), JsonModelShapeSchema).optional(),
      required: z.array(z.string()).optional(),
    })
    .meta({ jsonSchemaModel: true })
);

/** One rule of a root `allOf`: `then` applies when the values match `if`, else `else` applies. */
export const JsonModelConditionalRuleSchema = lazySchema(() =>
  z
    .object({
      if: JsonModelShapeSchema,
      then: JsonModelBranchShapeSchema.optional(),
      else: JsonModelBranchShapeSchema.optional(),
    })
    .strict()
    .meta({ jsonSchemaModel: true })
);

export const JsonModelRootShapeSchema = lazySchema(() =>
  z
    .object({
      type: z.literal('object').optional(),
      title: z.string().optional(),
      description: z.string().optional(),
      $ref: builtinWorkflowInputDefinitionRefSchema.optional(),
      properties: z.record(z.string(), JsonModelShapeSchema).optional(),
      additionalProperties: z.union([z.boolean(), JsonModelShapeSchema]).optional(),
      required: z.array(z.string()).optional(),
      definitions: z.record(z.string(), JsonModelShapeSchema).optional(),
      $defs: z.record(z.string(), JsonModelShapeSchema).optional(),

      // --- Conditional fields: a root rule, and more rules in `allOf` ---
      if: JsonModelShapeSchema.optional(),
      then: JsonModelBranchShapeSchema.optional(),
      else: JsonModelBranchShapeSchema.optional(),
      allOf: z
        .array(JsonModelConditionalRuleSchema)
        .max(JSON_MODEL_CONDITIONAL_RULES_MAX)
        .optional(),
    })
    .meta({ jsonSchemaModel: true })
);
