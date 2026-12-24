/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';
import { JsonModelRootShapeSchema } from './json_model_shape_schema';
import { isRecord, mergeSchemas } from '../../lib/conditional_inputs';
import { isValidJsonSchema } from '../../lib/validate_json_schema';

// Root-level JSON Schema model for workflow inputs/outputs and wait-for-input step schema.
// Uses the narrower JsonModelRootShapeSchema so that only object-level keywords
// (properties, required, definitions, etc.) are suggested at the root.
// Each property definition must match JsonModelShapeSchema (see isValidJsonSchema).
interface FieldsBlock {
  properties?: Record<string, unknown>;
  required?: string[];
}

// The root and every `then`/`else` branch: each declares fields and can require fields.
const getFieldsBlocks = (data: z.infer<typeof JsonModelRootShapeSchema>): FieldsBlock[] => {
  const blocks: FieldsBlock[] = [data];
  for (const rule of [data, ...(data.allOf ?? [])]) {
    if (rule.then) {
      blocks.push(rule.then);
    }
    if (rule.else) {
      blocks.push(rule.else);
    }
  }
  return blocks;
};

// $ref objects are valid JSON Schema but can't be validated in isolation
// since they reference definitions that exist in the parent schema
const isValidField = (value: unknown): boolean =>
  (typeof value === 'object' && value !== null && '$ref' in value) || isValidJsonSchema(value);

// A branch can refine a root field with only a constraint, such as `minLength`: the field is the
// root schema and the branch schema together.
const isValidBranchField = (
  rootProperties: Record<string, unknown> | undefined,
  name: string,
  field: unknown
): boolean => {
  const rootField = rootProperties?.[name];
  return isRecord(rootField) && isRecord(field)
    ? isValidField(mergeSchemas(rootField, field))
    : isValidField(field);
};

export const JsonModelSchema = JsonModelRootShapeSchema.refine(
  (data) =>
    getFieldsBlocks(data).every(({ properties }, index) =>
      Object.entries(properties ?? {}).every(([name, field]) =>
        index === 0 ? isValidField(field) : isValidBranchField(data.properties, name, field)
      )
    ),
  { message: 'properties must contain valid JSON Schema definitions' }
)
  .refine(
    // A required field must be declared by the root or by a branch: one rule can require a field
    // that another rule adds.
    (data) => {
      const blocks = getFieldsBlocks(data);
      const declared = new Set(blocks.flatMap(({ properties }) => Object.keys(properties ?? {})));
      // A schema that declares no fields anywhere checks no `required` keys, as before.
      return (
        declared.size === 0 ||
        blocks.every(
          ({ properties, required }) =>
            // A root map or `$ref` without `properties` supplies its own keys.
            (!data.properties && !properties && Boolean(data.additionalProperties || data.$ref)) ||
            (required ?? []).every((field) => declared.has(field))
        )
      );
    },
    { message: 'required fields must exist in properties' }
  )
  .refine((data) => !(data.then || data.else) || data.if !== undefined, {
    message: '`then` and `else` need an `if`',
  });
export type JsonModelSchemaType = z.infer<typeof JsonModelSchema>;
