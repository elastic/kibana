/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Document } from 'yaml';
import type { WorkflowYaml } from '@kbn/workflows';
import { DynamicStepContextSchema } from '@kbn/workflows';
import type { WorkflowGraph } from '@kbn/workflows/graph';
import {
  createTemplateLocalSchemaCache,
  type TemplateLocalSchemaCache,
} from './extend_context_with_template_locals';
import { getContextSchemaForStep } from './get_context_for_path';
import { getWorkflowEndStepsSchema } from './get_steps_collection_schema';
import type { StepEntrySchemaCache } from './get_steps_collection_schema';
import { getVariablesSchema } from './get_variables_schema';
import { getWorkflowContextSchema } from './get_workflow_context_schema';
import type { WorkflowContextRegistry } from './registry';

/** Shares step context schemas across validators within one validation run. */
export interface StepContextResolver {
  readonly baseSchema: typeof DynamicStepContextSchema;
  /** Template-local schemas built during this run, shared by the validators in it. */
  readonly templateLocalSchemaCache: TemplateLocalSchemaCache;
  forStep(stepName?: string): typeof DynamicStepContextSchema;
  /** The context after every step has run, for what is evaluated once the run is over. */
  forWorkflowEnd(): typeof DynamicStepContextSchema;
}

export function createStepContextResolver(
  registry: WorkflowContextRegistry,
  workflowDefinition: WorkflowYaml,
  workflowGraph: WorkflowGraph,
  yamlDocument?: Document | null
): StepContextResolver {
  const baseSchema = DynamicStepContextSchema.merge(
    getWorkflowContextSchema(registry, workflowDefinition, yamlDocument)
  ) as typeof DynamicStepContextSchema;

  const byStepName = new Map<string, typeof DynamicStepContextSchema>();
  // Share entries within this run; foreach entries still depend on each resolving context.
  const stepEntrySchemaCache: StepEntrySchemaCache = new WeakMap();
  let workflowEndSchema: typeof DynamicStepContextSchema | undefined;

  return {
    baseSchema,
    templateLocalSchemaCache: createTemplateLocalSchemaCache(),
    forStep(stepName?: string) {
      if (!stepName) {
        return baseSchema;
      }
      const cached = byStepName.get(stepName);
      if (cached) {
        return cached;
      }
      const schema = getContextSchemaForStep(
        registry,
        baseSchema,
        workflowGraph,
        stepName,
        stepEntrySchemaCache
      );
      byStepName.set(stepName, schema);
      return schema;
    },
    forWorkflowEnd() {
      if (!workflowEndSchema) {
        const steps = getWorkflowEndStepsSchema(
          registry,
          baseSchema,
          workflowGraph,
          stepEntrySchemaCache
        );
        if (steps.size === 0) {
          workflowEndSchema = baseSchema;
        } else {
          const withSteps = baseSchema.extend({ steps: steps.schema });
          // Every data.set step has run by now, so all of them count, in execution order.
          const allNodes = workflowGraph.topologicalOrder.map((id) => workflowGraph.getNode(id));
          workflowEndSchema = withSteps.extend({
            variables: getVariablesSchema(workflowGraph, '', allNodes, withSteps),
          }) as typeof DynamicStepContextSchema;
        }
      }
      return workflowEndSchema;
    },
  };
}
