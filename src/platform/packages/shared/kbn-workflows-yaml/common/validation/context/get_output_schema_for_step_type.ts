/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getBuiltInStepDefinition, hitlAuditOutputFields } from '@kbn/workflows';
import { unwrapSchema } from '@kbn/workflows/common/utils/zod';
import type { GraphNodeUnion, WorkflowExecuteGraphNode } from '@kbn/workflows/graph';
import { isAtomic, isWorkflowExecute } from '@kbn/workflows/graph';
import { buildFieldsZodValidator } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import { normalizeFieldsToJsonSchema } from '@kbn/workflows/spec/lib/field_conversion';
import { z } from '@kbn/zod/v4';
import { fromJSONSchema } from '@kbn/zod/v4/from_json_schema';
import { withPropertyReferenceOptions } from './property_reference_options';
import type { WorkflowContextRegistry } from './registry';
import { structuralStepOutputSchemas } from './structural_step_output_schemas';
import { isDynamicValue } from '../../regex';
import { inferZodType } from '../../zod/infer_zod_type';

const waitForInputFallbackSchema: z.ZodSchema = z.record(z.string(), z.unknown());

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SCHEMA_MAP_KEYS = ['properties', '$defs', 'definitions'] as const;
const SCHEMA_LIST_KEYS = ['anyOf', 'oneOf', 'allOf'] as const;
const SCHEMA_KEYS = ['items', 'additionalProperties'] as const;

const isOpenObjectSchema = ({ type, additionalProperties }: Record<string, unknown>) =>
  (type === 'object' || (Array.isArray(type) && type.includes('object'))) &&
  (additionalProperties === undefined || additionalProperties === true);

/**
 * Replaces the objects nested in `schema` that accept any field (unless `additionalProperties` is
 * `false` or a schema) and declare none with an unconstrained schema, so reading any of their
 * fields is allowed.
 */
const openNestedObjects = (schema: Record<string, unknown>): Record<string, unknown> => {
  const openChild = (child: unknown): unknown => {
    if (!isRecord(child)) {
      return child;
    }
    if (isOpenObjectSchema(child) && !isRecord(child.properties)) {
      return child.description === undefined ? {} : { description: child.description };
    }
    return openNestedObjects(child);
  };
  const result = { ...schema };
  for (const key of SCHEMA_MAP_KEYS) {
    const children = schema[key];
    if (isRecord(children)) {
      result[key] = Object.fromEntries(
        Object.entries(children).map(([name, child]) => [name, openChild(child)])
      );
    }
  }
  for (const key of SCHEMA_LIST_KEYS) {
    const children = schema[key];
    if (Array.isArray(children)) {
      result[key] = children.map(openChild);
    }
  }
  for (const key of SCHEMA_KEYS) {
    const child = schema[key];
    if (child !== undefined) {
      result[key] = Array.isArray(child) ? child.map(openChild) : openChild(child);
    }
  }
  return result;
};

// Zod wrappers whose inner schema `getSchemaAtPath` walks into.
const getChildSchemas = (schema: z.ZodType): z.ZodType[] => {
  if (schema instanceof z.ZodObject) {
    const { catchall } = schema.def;
    const isTypedCatchall =
      catchall !== undefined &&
      !(catchall instanceof z.ZodNever) &&
      !(catchall instanceof z.ZodUnknown) &&
      !(catchall instanceof z.ZodAny);
    return [
      ...Object.values(schema.shape as Record<string, z.ZodType>),
      ...(isTypedCatchall ? [catchall as z.ZodType] : []),
    ];
  }
  if (schema instanceof z.ZodArray) {
    return [schema.element as z.ZodType];
  }
  if (schema instanceof z.ZodUnion) {
    return [...(schema.options as readonly z.ZodType[])];
  }
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    return [schema.unwrap() as z.ZodType];
  }
  return [];
};

// An object that accepts fields it doesn't declare: no catchall, or an untyped one. A union does
// when one of its options does, since a path that no option resolves stops at the union.
const acceptsUndeclaredFields = (schema: z.ZodType): boolean => {
  if (schema instanceof z.ZodUnion) {
    return (schema.options as readonly z.ZodType[]).some(acceptsUndeclaredFields);
  }
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    return acceptsUndeclaredFields(schema.unwrap() as z.ZodType);
  }
  if (!(schema instanceof z.ZodObject)) {
    return false;
  }
  const { catchall } = schema.def;
  return catchall === undefined || catchall instanceof z.ZodUnknown || catchall instanceof z.ZodAny;
};

// Lets references read fields the objects nested in `schema` don't declare, as they accept them.
const allowUnknownNestedProperties = (schema: z.ZodType): void => {
  getChildSchemas(schema).forEach((child) => {
    if (acceptsUndeclaredFields(child)) {
      withPropertyReferenceOptions(child, { allowUnknownProperties: true });
    }
    allowUnknownNestedProperties(child);
  });
};

const getUnknownOutputMessage = (
  workflowName: string,
  outputNames: readonly string[],
  field: string
): string =>
  outputNames.length > 0
    ? `Workflow "${workflowName}" doesn’t return an output named "${field}". It returns: ${outputNames.join(
        ', '
      )}`
    : `Workflow "${workflowName}" doesn’t return an output named "${field}". It returns no outputs`;

/**
 * The output of the workflow a `workflow.execute` step runs: what it declares, plus undeclared
 * values its completing `workflow.output` steps set, which the run passes on too. Undefined when
 * the called workflow isn't known, declares no outputs, or any field may come back.
 */
const getCalledWorkflowOutputSchema = (
  registry: WorkflowContextRegistry,
  node: WorkflowExecuteGraphNode
): z.ZodType | undefined => {
  const workflowId = node.configuration.with?.['workflow-id'];
  if (typeof workflowId !== 'string' || !workflowId || isDynamicValue(workflowId)) {
    return undefined;
  }
  const calledWorkflow = registry.getCalledWorkflowOutputs?.(workflowId);
  const declaredOutputs = normalizeFieldsToJsonSchema(calledWorkflow?.outputs);
  if (
    !calledWorkflow?.returnedOutputNames ||
    !declaredOutputs?.properties ||
    declaredOutputs.additionalProperties === true
  ) {
    return undefined;
  }

  const declaredNames = Object.keys(declaredOutputs.properties);
  const undeclaredNames = calledWorkflow.returnedOutputNames.filter(
    (name) => !declaredNames.includes(name)
  );
  const declaredSchema = buildFieldsZodValidator(
    openNestedObjects(declaredOutputs) as typeof declaredOutputs
  );
  if (undeclaredNames.length > 0 && !(declaredSchema instanceof z.ZodObject)) {
    return undefined;
  }
  const outputSchema =
    declaredSchema instanceof z.ZodObject && undeclaredNames.length > 0
      ? declaredSchema.extend(Object.fromEntries(undeclaredNames.map((name) => [name, z.any()])))
      : declaredSchema;
  const outputNames = [...declaredNames, ...undeclaredNames];
  allowUnknownNestedProperties(outputSchema);
  return withPropertyReferenceOptions(outputSchema, {
    unknownPropertyMessage: (field) =>
      getUnknownOutputMessage(calledWorkflow.name, outputNames, field),
    allowDynamicKeys: true,
  });
};

function applyMockOutputSchema(baseSchema: z.ZodSchema, node: GraphNodeUnion): z.ZodSchema {
  if (!('configuration' in node) || !node.configuration || typeof node.configuration !== 'object') {
    return baseSchema;
  }
  const { mock } = node.configuration as { mock?: unknown };
  if (!mock || typeof mock !== 'object' || !('output' in mock) || mock.output === undefined) {
    return baseSchema;
  }
  const inferredMock = inferZodType(mock.output);
  // Mocks only apply to debug runs and may hold unrendered templates, so they must not narrow an open schema.
  if (baseSchema instanceof z.ZodUnknown || baseSchema instanceof z.ZodAny) {
    return z.union([inferredMock, baseSchema]);
  }
  if (baseSchema instanceof z.ZodObject && inferredMock instanceof z.ZodObject) {
    const catchall = baseSchema.def.catchall as z.ZodType | undefined;
    const mockShape = Object.create(null) as Record<string, z.ZodType>;
    for (const [key, mockFieldSchema] of Object.entries(inferredMock.shape)) {
      const isDeclared = Object.hasOwn(baseSchema.shape, key);
      const existingField = isDeclared
        ? (baseSchema.shape[key] as z.ZodType)
        : catchall instanceof z.ZodNever
          ? undefined
          : catchall;
      const existingInner = existingField && unwrapSchema(existingField);
      let fieldSchema: z.ZodType | undefined;
      if (!existingField) {
        fieldSchema = mockFieldSchema as z.ZodType;
      } else if (existingInner instanceof z.ZodUnknown || existingInner instanceof z.ZodAny) {
        fieldSchema = z.union([mockFieldSchema as z.ZodType, existingField]);
      } else if (!isDeclared) {
        fieldSchema = existingField;
      }
      if (fieldSchema) {
        // Keys the connector doesn't declare may be absent from real output.
        mockShape[key] = isDeclared ? fieldSchema : fieldSchema.optional();
      }
    }
    return baseSchema.safeExtend(mockShape);
  }
  return baseSchema;
}

export const getOutputSchemaForStepType = (
  registry: WorkflowContextRegistry,
  node: GraphNodeUnion
): z.ZodSchema => {
  const baseSchema = resolveBaseOutputSchemaForStepType(registry, node);
  return applyMockOutputSchema(baseSchema, node);
};

const resolveBaseOutputSchemaForStepType = (
  registry: WorkflowContextRegistry,
  node: GraphNodeUnion
): z.ZodSchema => {
  // Handle internal actions with pattern matching first
  // TODO: add output schema support for elasticsearch.request and kibana.request connectors

  // waitForInput has a dynamic output schema derived from its with.schema field.
  // It is a built-in step so it is handled here directly rather than through the
  // extension registry (which is for user-space step types like data.map).
  if (node.stepType === 'waitForInput') {
    const jsonSchema =
      isAtomic(node) || 'configuration' in node
        ? ((node as { configuration?: { with?: { schema?: unknown } } }).configuration?.with
            ?.schema as Record<string, unknown> | undefined)
        : undefined;

    if (jsonSchema) {
      try {
        const zodSchema = fromJSONSchema(jsonSchema);
        if (zodSchema) {
          return z.object({
            response: zodSchema as z.ZodSchema,
            ...hitlAuditOutputFields,
          });
        }
      } catch {
        // fall through to permissive fallback
      }
    }
    return z.object({
      response: waitForInputFallbackSchema,
      ...hitlAuditOutputFields,
    });
  }

  if (isWorkflowExecute(node)) {
    const calledWorkflowOutputSchema = getCalledWorkflowOutputSchema(registry, node);
    if (calledWorkflowOutputSchema) {
      return calledWorkflowOutputSchema;
    }
  }

  if (node.stepType === 'waitForApproval') {
    const outputSchema = getBuiltInStepDefinition('waitForApproval')?.outputSchema;
    if (outputSchema) {
      return outputSchema as z.ZodSchema;
    }
  }

  if (isAtomic(node)) {
    const stepOutput = registry.getStepOutput(node.stepType);

    if (stepOutput) {
      try {
        if (stepOutput.getDynamicOutputSchema) {
          return stepOutput.getDynamicOutputSchema({
            input: node.configuration.with,
            config: node.configuration,
          });
        }
      } catch (error) {
        // If dynamic schema generation fails, fallback to static output schema
      }

      return stepOutput.outputSchema ?? z.unknown();
    }
  }

  const connector = registry.getConnector(node.stepType);

  if (connector) {
    if (!connector.outputSchema) {
      // throw new Error(`Output schema not found for step type ${stepType}`);
      return z.unknown();
    }
    return connector.outputSchema;
  }

  const structuralSchema = structuralStepOutputSchemas[node.stepType];
  if (structuralSchema) {
    return structuralSchema;
  }

  // Fallback to unknown if not found
  return z.unknown();
};
