/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DynamicStepContextSchema } from '@kbn/workflows';
import { getStepId } from '@kbn/workflows';
import type { GraphNodeUnion, WorkflowGraph } from '@kbn/workflows/graph';
import { isEnterForeach, shouldSuggestInnerSteps } from '@kbn/workflows/graph';
import { z } from '@kbn/zod/v4';
import { getForeachStateSchema } from './get_foreach_state_schema';
import { getOutputSchemaForStepType } from './get_output_schema_for_step_type';
import type { WorkflowContextRegistry } from './registry';

export type StepEntrySchemaCache = WeakMap<GraphNodeUnion, z.ZodType>;

function getStepEntrySchema(
  registry: WorkflowContextRegistry,
  node: GraphNodeUnion,
  stepEntrySchemaCache: StepEntrySchemaCache
): z.ZodType {
  const cached = stepEntrySchemaCache.get(node);
  if (cached) {
    return cached;
  }
  const schema = z.lazy(() =>
    z.object({
      output: getOutputSchemaForStepType(registry, node).optional(),
      error: z.any().optional(),
    })
  );
  stepEntrySchemaCache.set(node, schema);
  return schema;
}

/**
 * Folds an array of graph nodes into a steps schema, skipping already-seen
 * and trigger nodes. Mutates `seenStepIds` to track which step IDs have been
 * processed across multiple calls.
 */
function addNodesToStepsSchema(
  registry: WorkflowContextRegistry,
  nodes: GraphNodeUnion[],
  stepsSchema: z.ZodObject,
  seenStepIds: Set<string>,
  stepContextSchema: typeof DynamicStepContextSchema,
  stepEntrySchemaCache: StepEntrySchemaCache
): z.ZodObject {
  let schema = stepsSchema;
  let batch: Record<string, z.ZodTypeAny> = {};

  const flushBatch = () => {
    if (Object.keys(batch).length > 0) {
      schema = schema.extend(batch);
      batch = {};
    }
  };

  for (const node of nodes) {
    if (seenStepIds.has(node.stepId) || node.type === 'trigger') {
      continue;
    }
    seenStepIds.add(node.stepId);

    if (!isEnterForeach(node)) {
      batch[node.stepId] = getStepEntrySchema(registry, node, stepEntrySchemaCache);
    } else {
      flushBatch();
      schema = schema.extend({
        [node.stepId]: getForeachStateSchema(
          stepContextSchema.merge(z.object({ steps: schema })),
          node.configuration
        ),
      });
    }
  }

  flushBatch();
  return schema;
}

export interface StepsCollectionSchema {
  schema: z.ZodObject;
  /** Tests emptiness without materializing Zod's lazy shape. */
  size: number;
}

export function getStepsCollectionSchema(
  registry: WorkflowContextRegistry,
  stepContextSchema: typeof DynamicStepContextSchema,
  workflowExecutionGraph: WorkflowGraph,
  stepName: string,
  precomputedPredecessors?: GraphNodeUnion[],
  stepEntrySchemaCache: StepEntrySchemaCache = new WeakMap()
): StepsCollectionSchema {
  const stepId = getStepId(stepName);
  const stepNode = workflowExecutionGraph.getStepNode(stepId);

  if (!stepNode) {
    throw new Error(`Step with id ${stepId} not found in the workflow graph.`);
  }

  const rawPredecessors = precomputedPredecessors
    ? precomputedPredecessors
    : workflowExecutionGraph.getAllPredecessors(stepNode.id);

  // Reverse predecessors so the earliest steps are first and will be available when we reach the later ones.
  // Deduplicate by stepId: structural nodes (enter-if/exit-if, enter-foreach/exit-foreach, etc.)
  // share the same stepId, and processing both would cause the later one to overwrite the first.
  // We keep the first occurrence per stepId since the earliest node (e.g. enter-foreach) carries
  // the configuration needed for special schema handling (like getForeachStateSchema).
  const allPredecessors = [...rawPredecessors].reverse();
  const dedupIds = new Set<string>();
  const predecessors = allPredecessors.filter((node) => {
    if (dedupIds.has(node.stepId)) {
      return false;
    }
    dedupIds.add(node.stepId);
    return true;
  });

  const seenStepIds = new Set<string>();
  let stepsSchema = addNodesToStepsSchema(
    registry,
    predecessors,
    z.object({}),
    seenStepIds,
    stepContextSchema,
    stepEntrySchemaCache
  );

  // For step types whose inner steps have guaranteed execution before certain
  // fields are evaluated (e.g. while with do-while semantics), include inner
  // step outputs so they are available for autocomplete suggestions.
  if (shouldSuggestInnerSteps(stepNode)) {
    const subGraph = workflowExecutionGraph.getStepGraph(stepId);
    const innerNodes = subGraph.getAllNodes().filter((node) => node.stepId !== stepId);
    stepsSchema = addNodesToStepsSchema(
      registry,
      innerNodes,
      stepsSchema,
      seenStepIds,
      stepContextSchema,
      stepEntrySchemaCache
    );
  }

  return { schema: stepsSchema, size: seenStepIds.size };
}

/**
 * The `steps` schema once every step has run: each step's entry, earliest first, so a loop step
 * is typed as the loop state and the steps after it can read it. It is the context of what is
 * evaluated after the run (a workflow's outputs).
 */
export function getWorkflowEndStepsSchema(
  registry: WorkflowContextRegistry,
  stepContextSchema: typeof DynamicStepContextSchema,
  workflowExecutionGraph: WorkflowGraph,
  stepEntrySchemaCache: StepEntrySchemaCache = new WeakMap()
): StepsCollectionSchema {
  // A timeout or an on-failure policy wraps a step in nodes that share its `stepId` and come first,
  // so each step is taken once, at its place in the order, as the node that is the step itself.
  const orderedStepIds = new Set<string>();
  const nodes: GraphNodeUnion[] = [];
  for (const id of workflowExecutionGraph.topologicalOrder) {
    const node = workflowExecutionGraph.getNode(id);
    if (orderedStepIds.has(node.stepId)) continue;
    orderedStepIds.add(node.stepId);
    nodes.push(workflowExecutionGraph.getStepNode(node.stepId) ?? node);
  }
  const seenStepIds = new Set<string>();
  const schema = addNodesToStepsSchema(
    registry,
    nodes,
    z.object({}),
    seenStepIds,
    stepContextSchema,
    stepEntrySchemaCache
  );
  return { schema, size: seenStepIds.size };
}
