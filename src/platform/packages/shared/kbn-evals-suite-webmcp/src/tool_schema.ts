/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * MCP tools advertise full JSON Schema; Kibana's inference `ToolSchema` is a
 * strict subset (object/string/number/boolean/array, description, enum,
 * required, items) and its route rejects anything else, `$schema` included.
 * Reduce a tool's input schema to that subset without changing its meaning
 * for the model: unknown keywords are dropped, integers become numbers, and
 * a non-object root becomes an empty object schema.
 */
import type { ToolSchema, ToolSchemaType } from '@kbn/inference-common';

type Json = Record<string, unknown>;

const reduce = (node: unknown): ToolSchemaType | undefined => {
  if (!node || typeof node !== 'object') return undefined;
  const n = node as Json;
  const description = typeof n.description === 'string' ? { description: n.description } : {};
  const type = Array.isArray(n.type) ? n.type.find((t) => t !== 'null') : n.type;
  switch (type) {
    case 'object': {
      const properties: Record<string, ToolSchemaType> = {};
      for (const [key, value] of Object.entries((n.properties as Json) ?? {})) {
        const child = reduce(value);
        if (child) properties[key] = child;
      }
      const required = Array.isArray(n.required)
        ? (n.required as unknown[]).filter(
            (r): r is string => typeof r === 'string' && r in properties
          )
        : undefined;
      return {
        type: 'object',
        properties,
        ...(required?.length ? { required } : {}),
        ...description,
      };
    }
    case 'array': {
      const items = reduce(n.items);
      return {
        type: 'array',
        ...(items && items.type !== 'array' ? { items } : {}),
        ...description,
      };
    }
    case 'string':
    case 'boolean':
      return {
        type,
        ...(Array.isArray(n.enum) ? { enum: n.enum.map(String) } : {}),
        ...description,
      };
    case 'number':
    case 'integer':
      return { type: 'number', ...description };
    default:
      // No usable type (anyOf/oneOf/untyped): describe it as a string so the model can still fill it.
      return Array.isArray(n.enum)
        ? { type: 'string', enum: n.enum.map(String), ...description }
        : { type: 'string', ...description };
  }
};

export const toToolSchema = (inputSchema: unknown): ToolSchema => {
  const reduced = reduce(inputSchema);
  return reduced && reduced.type === 'object' ? reduced : { type: 'object', properties: {} };
};
