/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  extractPropertyPathsFromKql,
  parseJsPropertyAccess,
  scanForTemplateVariables,
} from '@kbn/workflows/common/utils';
import type { GraphNodeUnion } from '@kbn/workflows/graph';

/**
 * Node types whose `condition` field can be a bare KQL string referencing step
 * outputs. For these we must KQL-parse the condition (not just Liquid-scan it),
 * otherwise an evicted referenced output is never rehydrated.
 */
const CONDITION_BEARING_NODE_TYPES = new Set<GraphNodeUnion['type']>([
  'enter-if',
  'enter-while',
  'exit-while',
  'enter-continue',
  'enter-then-branch',
  'enter-else-branch',
]);

/**
 * Reads a condition-bearing node's condition string regardless of where the
 * shape stores it: `configuration.condition` (enter-if, enter-while,
 * enter-continue) or a top-level `condition` (exit-while, condition branches).
 * Returns `undefined` when absent or non-string (e.g. a boolean
 * `enter-continue` condition).
 */
function getNodeConditionString(node: GraphNodeUnion): string | undefined {
  if (!CONDITION_BEARING_NODE_TYPES.has(node.type)) {
    return undefined;
  }
  const configuration = (node as { configuration?: { condition?: unknown } }).configuration;
  const fromConfiguration = configuration?.condition;
  if (typeof fromConfiguration === 'string') {
    return fromConfiguration;
  }
  const topLevel = (node as { condition?: unknown }).condition;
  if (typeof topLevel === 'string') {
    return topLevel;
  }
  return undefined;
}

/**
 * Per-node cache. Graph nodes are immutable for the lifetime of an execution,
 * and a single node can be analysed many times across loop iterations and
 * retries — memoising keyed by node reference removes the redundant scans
 * without retaining anything once the graph is GC'd.
 */
const nodeReferencesCache = new WeakMap<GraphNodeUnion, ContextReferences>();

/** Step ids plus every other referenced context path. `null` means the scan could not tell. */
export interface ContextReferences {
  /** `null` when a `steps` path is dynamic or the scan threw. Caller loads every predecessor output. */
  stepIds: ReadonlySet<string> | null;
  /** Paths whose root is not `steps`. `null` when the scan threw. */
  contextPaths: ReadonlySet<string> | null;
}

const UNKNOWN_REFERENCES: ContextReferences = { stepIds: null, contextPaths: null };

/**
 * Step ids and other context paths referenced by a node's template expressions.
 *
 * `stepIds` is `null` when a `steps` path is dynamic (for example
 * `steps[variables.x].output`): the caller loads every predecessor output.
 * Context paths found on the same node are still returned.
 *
 * For condition-bearing nodes (enter-if, enter-while, exit-while, enter-continue,
 * condition branches), condition strings are also analyzed via `extractPropertyPathsFromKql`
 * so bare-KQL references (no `{{ }}`) are discovered. The full node is scanned, not just
 * `configuration`, because some graph nodes render top-level fields or declare
 * `templateDependencies` for values rendered by their implementation.
 *
 * Result is memoised per-node — see {@link nodeReferencesCache}.
 */
export function analyzeNodeReferences(node: GraphNodeUnion): ContextReferences {
  const cached = nodeReferencesCache.get(node);
  if (cached) {
    return cached;
  }
  const result = computeNodeReferences(node);
  nodeReferencesCache.set(node, result);
  return result;
}

/**
 * Whether a node may read the `variables` context root (written by `data.set`).
 * True when the scan threw, or a context path is rooted at `variables`.
 */
export function nodeMayReferenceVariables(node: GraphNodeUnion): boolean {
  return referencesContextRoot(analyzeNodeReferences(node).contextPaths, 'variables');
}

/** True when `contextPaths` is unknown, or any path is rooted at `root`. */
export function referencesContextRoot(
  contextPaths: ReadonlySet<string> | null,
  root: string
): boolean {
  if (contextPaths === null) {
    return true;
  }
  for (const path of contextPaths) {
    if (parseJsPropertyAccess(path)[0] === root) {
      return true;
    }
  }
  return false;
}

/**
 * Step ids and context paths in a condition evaluated on some other node's context.
 * Covers Liquid and bare KQL. A parse failure leaves both fields `null`.
 */
export function analyzeConditionString(condition: string): ContextReferences {
  try {
    return extractReferencedStepIdsFromVariables(extractPropertyPathsFromKql(condition));
  } catch {
    return UNKNOWN_REFERENCES;
  }
}

function computeNodeReferences(node: GraphNodeUnion): ContextReferences {
  try {
    return extractReferencedStepIdsFromVariables(collectNodeVariables(node));
  } catch {
    // If template parsing fails for any reason, fall back to all predecessors.
    return UNKNOWN_REFERENCES;
  }
}

function collectNodeVariables(node: GraphNodeUnion): string[] {
  const variables: string[] = [];

  // Condition strings (enter-if, enter-while, exit-while, enter-continue,
  // condition branches) can be authored as KQL that references step outputs
  // WITHOUT Liquid `{{ }}` markers — e.g. `steps.foo.output.status: "done"`.
  // `scanForTemplateVariables` only sees Liquid expressions, so such bare-KQL
  // conditions would otherwise be invisible to the rehydration planner,
  // leaving an evicted source un-rehydrated (blank render -> wrong control
  // flow). `extractPropertyPathsFromKql` handles both KQL field paths and any
  // embedded `{{ }}` templates, so it is safe to apply to every condition.
  const condition = getNodeConditionString(node);
  if (condition !== undefined) {
    variables.push(...extractPropertyPathsFromKql(condition));
  }

  // Scan the full graph node so template-bearing fields outside `configuration`
  // (for example exit-while.condition) are included automatically.
  variables.push(...scanForTemplateVariables(node));

  return variables;
}

/**
 * Step id from a scanned `steps…` path via {@link parseJsPropertyAccess}.
 *
 * - `steps.myStep.output` → `myStep`
 * - `steps["my.produce"].output` → `my.produce` (Liquid keeps brackets when the key has a `.`)
 */
function stepIdFromStepsPath(variable: string): string | undefined {
  const parts = parseJsPropertyAccess(variable);
  if (parts[0] !== 'steps' || parts.length < 2) {
    return undefined;
  }
  return parts[1] || undefined;
}

export function extractReferencedStepIdsFromVariables(variables: string[]): ContextReferences {
  const referencedStepIds = new Set<string>();
  const contextPaths = new Set<string>();
  let stepsAmbiguous = false;

  for (const variable of variables) {
    // Bare `steps` means the path was truncated at a dynamic bracket access
    // (e.g. `steps[variables.name].output`). The step id is not known.
    // Keep collecting context paths from the rest of the node.
    if (variable === 'steps') {
      stepsAmbiguous = true;
    } else {
      const stepId = stepIdFromStepsPath(variable);
      if (stepId) {
        referencedStepIds.add(stepId);
      } else if (parseJsPropertyAccess(variable)[0] !== 'steps') {
        contextPaths.add(variable);
      }
    }
  }

  return {
    stepIds: stepsAmbiguous ? null : referencedStepIds,
    contextPaths,
  };
}
