/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { WorkflowDetailDto } from '@kbn/workflows/types/v1';
import {
  getAllConditionalFields,
  getConditionalRules,
  isRecord,
} from '@kbn/workflows/spec/lib/conditional_inputs';
import { extractNormalizedInputsFromYaml } from '@kbn/workflows/spec/lib/field_conversion';
import type { JSONSchema7, JSONSchema7Definition } from 'json-schema';

// Simple JSON Schema to Zod converter for basic types
function convertJsonSchemaToZodSimple(schema: JSONSchema7): z.ZodTypeAny {
  switch (schema.type) {
    case 'string': {
      // After normalization, legacy `choice` is always `type: string` + `enum` (options).
      if (schema.enum?.length && schema.enum.every((v): v is string => typeof v === 'string')) {
        return z.enum(schema.enum);
      }

      return z.string();
    }
    case 'number':
    case 'integer':
      return z.number();
    case 'boolean':
      return z.boolean();
    case 'array': {
      const items = schema.items as JSONSchema7 | undefined;
      if (items) {
        return z.array(convertJsonSchemaToZodSimple(items));
      }
      return z.array(z.any());
    }
    case 'object': {
      if (schema.properties) {
        const shape: Record<string, z.ZodTypeAny> = {};
        for (const [key, propSchema] of Object.entries(schema.properties)) {
          const prop = propSchema as JSONSchema7;
          const isRequired = schema.required?.includes(key) ?? false;
          let zodProp = convertJsonSchemaToZodSimple(prop);
          if (!isRequired) {
            zodProp = zodProp.optional();
          }
          shape[key] = zodProp;
        }
        // A map that also names some keys keeps its other entries.
        return schema.additionalProperties && typeof schema.additionalProperties === 'object'
          ? z.object(shape).catchall(z.any())
          : z.object(shape);
      }
      return z.record(z.string(), z.any());
    }
    default:
      return z.any();
  }
}

// Adds the nested field names that a branch declares and the root field lacks, with no type: the
// run checks them against the active branch.
const withBranchFieldNames = (root: JSONSchema7, all: JSONSchema7 | undefined): JSONSchema7 => {
  if (!root.properties || !all?.properties) {
    return root;
  }
  const properties: Record<string, JSONSchema7Definition> = { ...root.properties };
  for (const [name, field] of Object.entries(all.properties)) {
    const current = properties[name];
    if (current === undefined) {
      properties[name] = {};
    } else if (typeof current === 'object' && typeof field === 'object') {
      properties[name] = withBranchFieldNames(current, field);
    }
  }
  return { ...root, properties };
};

// Describes an `if` that only requires fields and matches their `const` values, such as
// "`kind` is `bug`". Any other keyword gets no description: the hint must not say less than the rule.
const describeCondition = (condition: unknown): string | undefined => {
  if (
    !isRecord(condition) ||
    !isRecord(condition.properties) ||
    !Array.isArray(condition.required)
  ) {
    return undefined;
  }
  const { properties, required } = condition;
  const entries = Object.entries(properties);
  const isPlainMatch =
    Object.keys(condition).every((key) => key === 'properties' || key === 'required') &&
    entries.length > 0 &&
    entries.length === required.length &&
    entries.every(
      ([name, field]) =>
        required.includes(name) &&
        isRecord(field) &&
        field.const !== undefined &&
        Object.keys(field).every((key) => key === 'const' || key === 'type')
    );
  if (!isPlainMatch) {
    return undefined;
  }
  return entries
    .map(([name, field]) => {
      const value = (field as { const: unknown }).const;
      return `\`${name}\` is \`${typeof value === 'string' ? value : JSON.stringify(value)}\``;
    })
    .join(' and ');
};

// The tool schema cannot express that a branch requires a field, so its description says when.
const getRequiredHints = (schema: JSONSchema7 | undefined): Map<string, string[]> => {
  const hints = new Map<string, string[]>();
  const add = (names: unknown, hint: string) => {
    for (const name of Array.isArray(names) ? names : []) {
      hints.set(name, [...(hints.get(name) ?? []), hint]);
    }
  };
  for (const rule of getConditionalRules(schema)) {
    const condition = describeCondition(rule.if);
    add(
      rule.then?.required,
      condition
        ? `Required when ${condition}.`
        : 'Required when a condition on other fields is met.'
    );
    add(
      rule.else?.required,
      condition
        ? `Required unless ${condition}.`
        : 'Required when a condition on other fields is not met.'
    );
  }
  return hints;
};

export const generateSchema = ({ workflow }: { workflow: WorkflowDetailDto }): z.ZodObject<any> => {
  if (!workflow.definition) {
    return z.object({});
  }

  const normalizedInputs = extractNormalizedInputsFromYaml(workflow.definition, workflow.yaml) as
    | JSONSchema7
    | undefined;

  // A root field keeps its own schema. A field that only an `if`/`then`/`else` branch declares
  // is optional and gets no default: the run applies the rules and the defaults of the branch.
  const rootProperties = normalizedInputs?.properties ?? {};
  const allProperties = getAllConditionalFields(normalizedInputs)?.properties ?? {};
  const properties = { ...allProperties };
  for (const [name, field] of Object.entries(rootProperties)) {
    properties[name] = withBranchFieldNames(
      field as JSONSchema7,
      allProperties[name] as JSONSchema7 | undefined
    );
  }
  if (Object.keys(properties).length === 0) {
    return z.object({});
  }
  // A branch can give a root field its own default. The run applies the right one.
  const branchDefaults = new Set(
    getConditionalRules(normalizedInputs)
      .flatMap((rule) => [rule.then, rule.else])
      .flatMap((branch) => Object.entries(branch?.properties ?? {}))
      .filter(([, field]) => typeof field === 'object' && field.default !== undefined)
      .map(([name]) => name)
  );

  const requiredHints = getRequiredHints(normalizedInputs);
  const schemaFields: Record<string, z.ZodTypeAny> = {};

  for (const [propertyName, propertySchema] of Object.entries(properties)) {
    const jsonSchema = propertySchema as JSONSchema7;

    // Convert JSON Schema to Zod schema
    let field: z.ZodTypeAny = convertJsonSchemaToZodSimple(jsonSchema);

    // Check if this property is required
    // A field with a default, root or branch, is optional: the run fills it.
    const hasDefault = jsonSchema.default !== undefined || branchDefaults.has(propertyName);
    const isRequired = !hasDefault && (normalizedInputs?.required?.includes(propertyName) ?? false);

    // Apply description
    const hints = isRequired || hasDefault ? [] : (requiredHints.get(propertyName) ?? []);
    const description = [jsonSchema.description, ...hints].filter(Boolean).join(' ');
    if (description) {
      field = field.describe(description);
    }
    if (!isRequired) {
      field = field.optional();
    }

    // Apply default value if present
    if (
      jsonSchema.default !== undefined &&
      Object.hasOwn(rootProperties, propertyName) &&
      !branchDefaults.has(propertyName)
    ) {
      field = field.default(jsonSchema.default);
    }

    schemaFields[propertyName] = field;
  }

  return z.object(schemaFields).describe('Parameters needed to execute the workflow');
};
