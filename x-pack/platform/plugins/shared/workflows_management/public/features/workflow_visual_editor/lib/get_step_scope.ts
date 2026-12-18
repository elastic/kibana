/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowYaml } from '@kbn/workflows';
import { unwrapSchema } from '@kbn/workflows/common/utils/zod';
import type { WorkflowGraph } from '@kbn/workflows/graph';
import type { WorkflowContextRegistry } from '@kbn/workflows-yaml';
import { createStepContextResolver } from '@kbn/workflows-yaml';
import { z } from '@kbn/zod/v4';
import type { StepScope } from './build_data_reference_catalog';

/**
 * The context keys the editor's resolver adds around a step as its loop and variable scope.
 * `event`, `consts` and the rest already have their own picker groups, and `steps` and `inputs`
 * are read on their own.
 */
const STEP_SCOPE_KEYS = ['foreach', 'while', 'variables', 'item', 'index'] as const;

/** `variables` is always present, but empty until a Set Variables step runs before the step. */
const isEmptyVariables = (key: string, schema: z.ZodType): boolean => {
  const inner = unwrapSchema(schema);
  return (
    key === 'variables' && inner instanceof z.ZodObject && Object.keys(inner.shape).length === 0
  );
};

/** `steps` as the resolver typed it: its entries by step name, empty when it has none to type. */
const readStepEntries = (schema: z.ZodType | undefined): Readonly<Record<string, z.ZodType>> => {
  const inner = schema ? unwrapSchema(schema) : undefined;
  return inner instanceof z.ZodObject ? (inner.shape as Record<string, z.ZodType>) : {};
};

const toStepScope = (context: { readonly shape: unknown }): StepScope => {
  const shape = context.shape as Readonly<Record<string, z.ZodType | undefined>>;
  const schemas: Record<string, z.ZodType> = {};
  STEP_SCOPE_KEYS.forEach((key) => {
    const schema = shape[key];
    if (schema && !isEmptyVariables(key, schema)) schemas[key] = schema;
  });
  return { schemas, steps: readStepEntries(shape.steps), inputs: shape.inputs };
};

/**
 * What a step can read where it runs: the loop around it and the variables set before it, the
 * steps before it, and the workflow inputs. It asks the same resolver the YAML editor uses, so
 * the picker and the editor agree. Nothing is in scope for a step that isn't in the graph.
 */
export const getStepScope = ({
  registry,
  definition,
  graph,
  stepName,
}: {
  registry: WorkflowContextRegistry;
  definition: WorkflowYaml;
  graph: WorkflowGraph;
  stepName: string;
}): StepScope =>
  toStepScope(createStepContextResolver(registry, definition, graph).forStep(stepName));

/** What can be read once the run is over, as in a workflow's outputs: every step, and the inputs. */
export const getWorkflowEndScope = ({
  registry,
  definition,
  graph,
}: {
  registry: WorkflowContextRegistry;
  definition: WorkflowYaml;
  graph: WorkflowGraph;
}): StepScope =>
  toStepScope(createStepContextResolver(registry, definition, graph).forWorkflowEnd());
