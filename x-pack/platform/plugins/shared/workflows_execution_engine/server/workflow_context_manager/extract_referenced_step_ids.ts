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

/** Whether a template reads a step's input, output, error, or any combination of them. */
export interface StepReference {
  input: boolean;
  output: boolean;
  /** `steps.<id>.error`. The value lives on the step record, not the IO stream. */
  error: boolean;
}

/**
 * Fields of the foreach context.
 * `item` and `items` mean the closest loop. A named `steps.<id>.item` or
 * `steps.<id>.items` is recorded on the sets and does not set those flags.
 */
export interface ForeachReference {
  item: boolean;
  items: boolean;
  index: boolean;
  total: boolean;
  /** Step ids named by `steps.<id>.item`. */
  itemSteps: ReadonlySet<string>;
  /** Step ids named by `steps.<id>.items`. */
  itemsSteps: ReadonlySet<string>;
}

/** Fields of the while context. `iteration` lives on the step record. */
export interface WhileReference {
  iteration: boolean;
}

/** Fallback `error` root. Distinct from `steps.<id>.error`. */
export interface ErrorReference {
  type: boolean;
  message: boolean;
  details: boolean;
  retryable: boolean;
}

/** Fields of `workflow`. */
export interface WorkflowReference {
  id: boolean;
  name: boolean;
  enabled: boolean;
  spaceId: boolean;
  version: boolean;
}

/** Fields of `parent`. */
export interface ParentReference {
  workflowId: boolean;
  executionId: boolean;
  depth: boolean;
}

/** Fields of `execution.effectiveIdentity`. */
export interface EffectiveIdentityReference {
  type: boolean;
  id: boolean;
  inheritedFrom: { workloadId: boolean };
}

/** Fields of `execution.usage`. */
export interface UsageReference {
  inputTokens: boolean;
  outputTokens: boolean;
  cachedTokens: boolean;
  totalTokens: boolean;
}

/** Fields of `execution`. */
export interface ExecutionReference {
  id: boolean;
  isTestRun: boolean;
  startedAt: boolean;
  url: boolean;
  executedBy: boolean;
  triggeredBy: boolean;
  effectiveIdentity: EffectiveIdentityReference;
  usage: UsageReference;
}

/** External HITL links under `context.hitl`. */
export interface HitlReference {
  externalFormLink: boolean;
  externalQueryLink: boolean;
  externalApproveLink: boolean;
  externalRejectLink: boolean;
}

/**
 * How a template or condition reads `variables`.
 * `false` when unused. `{ all: true }` for bare `variables` or a dynamic key.
 * `{ keys }` lists static root keys (`variables.foo` → `foo`).
 */
export type VariablesReference =
  | false
  | { readonly all: true }
  | { readonly keys: ReadonlySet<string> };

/** Step payload references plus every other referenced context root. */
export interface ContextReferences {
  /**
   * `null` when a `steps` path is dynamic or the scan threw. Caller loads every predecessor output.
   * A path that names the step and then stops sets every step flag: the field was not visible.
   * `steps.<id>.item` and `steps.<id>.items` are recorded on `foreach.itemSteps` and
   * `foreach.itemsSteps`. `index` and `total` are recorded on `foreach`.
   * A `Map` so a template step name such as `__proto__` cannot touch `Object.prototype`.
   */
  steps: ReadonlyMap<string, StepReference> | null;
  /** Paths whose root is not a known context field. `null` when the scan threw. */
  contextPaths: ReadonlySet<string> | null;
  foreach: ForeachReference;
  while: WhileReference;
  /**
   * `variables` template references.
   * `false` — none. `{ all: true }` — bare / dynamic access (load every visible directory key,
   * or every `data.set` output on legacy runs). `{ keys }` — static root keys only.
   */
  variables: VariablesReference;
  inputs: boolean;
  consts: boolean;
  /** Workflow `output`, not `steps.<id>.output`. */
  output: boolean;
  metadata: boolean;
  /** One flag: trigger payloads add their own fields. */
  event: boolean;
  kibanaUrl: boolean;
  now: boolean;
  form: { inputs: boolean };
  error: ErrorReference;
  workflow: WorkflowReference;
  parent: ParentReference;
  execution: ExecutionReference;
  context: { hitl: HitlReference };
}

const BOOLEAN_ROOTS = [
  'inputs',
  'consts',
  'output',
  'metadata',
  'event',
  'kibanaUrl',
  'now',
] as const;

type BooleanRoot = (typeof BOOLEAN_ROOTS)[number];

const FOREACH_FIELDS = ['item', 'items', 'index', 'total'] as const;
type ForeachField = (typeof FOREACH_FIELDS)[number];

const ERROR_FIELDS = ['type', 'message', 'details', 'retryable'] as const;
const WORKFLOW_FIELDS = ['id', 'name', 'enabled', 'spaceId', 'version'] as const;
const PARENT_FIELDS = ['workflowId', 'executionId', 'depth'] as const;
const EXECUTION_FIELDS = [
  'id',
  'isTestRun',
  'startedAt',
  'url',
  'executedBy',
  'triggeredBy',
] as const;
const USAGE_FIELDS = ['inputTokens', 'outputTokens', 'cachedTokens', 'totalTokens'] as const;
const HITL_FIELDS = [
  'externalFormLink',
  'externalQueryLink',
  'externalApproveLink',
  'externalRejectLink',
] as const;

const blankForeach = (): ForeachReference => ({
  item: false,
  items: false,
  index: false,
  total: false,
  itemSteps: new Set(),
  itemsSteps: new Set(),
});

const blankWhile = (): WhileReference => ({ iteration: false });

const blankError = (): ErrorReference => ({
  type: false,
  message: false,
  details: false,
  retryable: false,
});

const blankWorkflow = (): WorkflowReference => ({
  id: false,
  name: false,
  enabled: false,
  spaceId: false,
  version: false,
});

const blankParent = (): ParentReference => ({
  workflowId: false,
  executionId: false,
  depth: false,
});

const blankIdentity = (): EffectiveIdentityReference => ({
  type: false,
  id: false,
  inheritedFrom: { workloadId: false },
});

const blankUsage = (): UsageReference => ({
  inputTokens: false,
  outputTokens: false,
  cachedTokens: false,
  totalTokens: false,
});

const blankExecution = (): ExecutionReference => ({
  id: false,
  isTestRun: false,
  startedAt: false,
  url: false,
  executedBy: false,
  triggeredBy: false,
  effectiveIdentity: blankIdentity(),
  usage: blankUsage(),
});

const blankHitl = (): HitlReference => ({
  externalFormLink: false,
  externalQueryLink: false,
  externalApproveLink: false,
  externalRejectLink: false,
});

const filled = <T extends { [K in keyof T]: boolean }>(fields: readonly (keyof T)[]): T =>
  Object.fromEntries(fields.map((field) => [field, true])) as T;

const UNKNOWN_REFERENCES: ContextReferences = {
  steps: null,
  contextPaths: null,
  foreach: {
    ...filled<Pick<ForeachReference, (typeof FOREACH_FIELDS)[number]>>(FOREACH_FIELDS),
    itemSteps: new Set(),
    itemsSteps: new Set(),
  },
  while: { iteration: true },
  variables: { all: true },
  inputs: true,
  consts: true,
  output: true,
  metadata: true,
  event: true,
  kibanaUrl: true,
  now: true,
  form: { inputs: true },
  error: filled<ErrorReference>(ERROR_FIELDS),
  workflow: filled<WorkflowReference>(WORKFLOW_FIELDS),
  parent: filled<ParentReference>(PARENT_FIELDS),
  execution: {
    ...filled<Pick<ExecutionReference, (typeof EXECUTION_FIELDS)[number]>>(EXECUTION_FIELDS),
    effectiveIdentity: {
      type: true,
      id: true,
      inheritedFrom: { workloadId: true },
    },
    usage: filled<UsageReference>(USAGE_FIELDS),
  },
  context: { hitl: filled<HitlReference>(HITL_FIELDS) },
};

interface ScanState {
  steps: Map<string, StepReference>;
  contextPaths: Set<string>;
  stepsAmbiguous: boolean;
  foreach: ForeachReference;
  while: WhileReference;
  variables: VariablesReference;
  booleans: Record<BooleanRoot, boolean>;
  formInputs: boolean;
  error: ErrorReference;
  workflow: WorkflowReference;
  parent: ParentReference;
  execution: ExecutionReference;
  hitl: HitlReference;
}

const blankScan = (): ScanState => ({
  steps: new Map(),
  contextPaths: new Set(),
  stepsAmbiguous: false,
  foreach: blankForeach(),
  while: blankWhile(),
  variables: false,
  booleans: {
    inputs: false,
    consts: false,
    output: false,
    metadata: false,
    event: false,
    kibanaUrl: false,
    now: false,
  },
  formInputs: false,
  error: blankError(),
  workflow: blankWorkflow(),
  parent: blankParent(),
  execution: blankExecution(),
  hitl: blankHitl(),
});

/**
 * Step payload references and other context paths used by a node's template expressions.
 *
 * `steps` is `null` when a `steps` path is dynamic (for example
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
 * Step payload references and context paths in a condition evaluated on some other node's context.
 * Covers Liquid and bare KQL. A parse failure leaves `steps` and `contextPaths` null and sets every flag.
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

/** Marks the side a path reads. A missing field marks every side. */
function recordStepReference(
  steps: Map<string, StepReference>,
  stepId: string,
  field: string | undefined
): void {
  const current = steps.get(stepId) ?? { input: false, output: false, error: false };
  if (field === 'input' || field === undefined) {
    current.input = true;
  }
  if (field === 'output' || field === undefined) {
    current.output = true;
  }
  if (field === 'error' || field === undefined) {
    current.error = true;
  }
  steps.set(stepId, current);
}

const isBooleanRoot = (root: string): root is BooleanRoot =>
  (BOOLEAN_ROOTS as readonly string[]).includes(root);

const isForeachField = (field: string): field is ForeachField =>
  (FOREACH_FIELDS as readonly string[]).includes(field);

/** Sets every listed flag when the path stops at this object, otherwise the named field. */
function markFields<K extends string>(
  target: Record<K, boolean>,
  field: string | undefined,
  fields: readonly K[]
): void {
  if (field === undefined) {
    for (const key of fields) {
      target[key] = true;
    }
    return;
  }
  if ((fields as readonly string[]).includes(field)) {
    target[field as K] = true;
  }
}

/** Records a named loop field without flipping the closest-loop flag. */
function nameLoopStep(steps: ReadonlySet<string>, stepId: string): void {
  (steps as Set<string>).add(stepId);
}

function recordSteps(state: ScanState, parts: string[]): void {
  const stepId = parts[1];
  if (!stepId) {
    state.stepsAmbiguous = true;
    return;
  }
  const field = parts[2];
  recordStepReference(state.steps, stepId, field);
  if (field === 'item') {
    nameLoopStep(state.foreach.itemSteps, stepId);
    return;
  }
  if (field === 'items') {
    nameLoopStep(state.foreach.itemsSteps, stepId);
    return;
  }
  if (field === 'iteration') {
    state.while.iteration = true;
    return;
  }
  if (field !== undefined && isForeachField(field)) {
    state.foreach[field] = true;
  }
}

function recordForeach(state: ScanState, field: string | undefined): void {
  markFields(state.foreach, field, FOREACH_FIELDS);
}

function recordExecution(state: ScanState, parts: string[]): void {
  const field = parts[1];
  if (field === undefined) {
    markFields(state.execution, undefined, EXECUTION_FIELDS);
    markIdentity(state, undefined, undefined);
    markFields(state.execution.usage, undefined, USAGE_FIELDS);
    return;
  }
  if (field === 'effectiveIdentity') {
    markIdentity(state, parts[2], parts[3]);
    return;
  }
  if (field === 'usage') {
    markFields(state.execution.usage, parts[2], USAGE_FIELDS);
    return;
  }
  markFields(state.execution, field, EXECUTION_FIELDS);
}

function markIdentity(
  state: ScanState,
  field: string | undefined,
  nested: string | undefined
): void {
  const identity = state.execution.effectiveIdentity;
  if (field === undefined) {
    identity.type = true;
    identity.id = true;
    identity.inheritedFrom.workloadId = true;
    return;
  }
  if (field === 'type' || field === 'id') {
    identity[field] = true;
    return;
  }
  if (field === 'inheritedFrom' && (nested === undefined || nested === 'workloadId')) {
    identity.inheritedFrom.workloadId = true;
  }
}

function recordContext(state: ScanState, parts: string[]): void {
  const section = parts[1];
  if (section === undefined || section === 'hitl') {
    markFields(state.hitl, section === undefined ? undefined : parts[2], HITL_FIELDS);
  }
}

/** Records a `variables` path: bare/dynamic → all keys; `variables.foo…` → root key `foo`. */
function recordVariables(state: ScanState, parts: string[]): void {
  const key = parts[1];
  if (!key) {
    state.variables = { all: true };
    return;
  }
  if (state.variables !== false && 'all' in state.variables) {
    return;
  }
  const keys = state.variables === false ? new Set<string>() : new Set(state.variables.keys);
  keys.add(key);
  state.variables = { keys };
}

function recordPath(state: ScanState, variable: string): void {
  const parts = parseJsPropertyAccess(variable);
  const root = parts[0];
  if (!root) {
    return;
  }
  if (root === 'steps') {
    recordSteps(state, parts);
    return;
  }
  if (root === 'foreach') {
    recordForeach(state, parts[1]);
    return;
  }
  if (root === 'while') {
    markFields(state.while, parts[1], ['iteration']);
    return;
  }
  if (root === 'variables') {
    recordVariables(state, parts);
    return;
  }
  if (isBooleanRoot(root)) {
    state.booleans[root] = true;
    return;
  }
  if (root === 'form') {
    state.formInputs = true;
    return;
  }
  if (root === 'error') {
    markFields(state.error, parts[1], ERROR_FIELDS);
    return;
  }
  if (root === 'workflow') {
    markFields(state.workflow, parts[1], WORKFLOW_FIELDS);
    return;
  }
  if (root === 'parent') {
    markFields(state.parent, parts[1], PARENT_FIELDS);
    return;
  }
  if (root === 'execution') {
    recordExecution(state, parts);
    return;
  }
  if (root === 'context') {
    recordContext(state, parts);
    return;
  }
  state.contextPaths.add(variable);
}

function toContextReferences(state: ScanState): ContextReferences {
  return {
    steps: state.stepsAmbiguous ? null : state.steps,
    contextPaths: state.contextPaths,
    foreach: state.foreach,
    while: state.while,
    variables: state.variables,
    inputs: state.booleans.inputs,
    consts: state.booleans.consts,
    output: state.booleans.output,
    metadata: state.booleans.metadata,
    event: state.booleans.event,
    kibanaUrl: state.booleans.kibanaUrl,
    now: state.booleans.now,
    form: { inputs: state.formInputs },
    error: state.error,
    workflow: state.workflow,
    parent: state.parent,
    execution: state.execution,
    context: { hitl: state.hitl },
  };
}

export function extractReferencedStepIdsFromVariables(variables: string[]): ContextReferences {
  const state = blankScan();
  for (const variable of variables) {
    recordPath(state, variable);
  }
  return toContextReferences(state);
}
