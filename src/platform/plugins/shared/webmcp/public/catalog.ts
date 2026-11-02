/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import type { AnyToolDefinition, ToolCatalog } from './types';

/**
 * Converts a definition's input schema to the JSON Schema advertised to the
 * agent. Unlike Agent Builder's helper, unrepresentable constructs throw
 * rather than widening to `any`, and the object must be strict so the wire
 * schema and runtime validation agree (R3).
 */
export function toInputJsonSchema(def: AnyToolDefinition): Record<string, unknown> {
  let jsonSchema: Record<string, unknown>;
  try {
    jsonSchema = z.toJSONSchema(def.input, {
      target: 'draft-7',
      io: 'input',
      unrepresentable: 'throw',
    }) as Record<string, unknown>;
  } catch (error) {
    throw new Error(
      `webmcp: tool "${def.name}" has an input schema that cannot be represented as JSON Schema: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  const { $schema: _dropped, ...schema } = jsonSchema;
  if (schema.type !== 'object') {
    throw new Error(`webmcp: tool "${def.name}" input must be an object schema`);
  }
  if (schema.additionalProperties !== false) {
    throw new Error(
      `webmcp: tool "${def.name}" input must be strict (use z.object({...}).strict())`
    );
  }
  return schema;
}

/** The `webmcp-evals` `schema.json` shape, producible with no runtime. */
export function dumpCatalog(defs: AnyToolDefinition[]): ToolCatalog {
  return {
    tools: defs.map((def) => ({
      name: def.name,
      description: def.description,
      inputSchema: toInputJsonSchema(def),
    })),
  };
}
