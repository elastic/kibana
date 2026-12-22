/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import {
  type EsWorkflowStepExecution,
  type SerializedError,
  type StackFrame,
  type StepContext,
  type WorkflowContext,
} from '@kbn/workflows';
import type { GraphNodeUnion } from '@kbn/workflows/graph';
import { executionIoId } from '@kbn/workflows/server';
import { buildWorkflowRenderContext } from './build_workflow_context';
import {
  analyzeConditionString,
  analyzeNodeReferences,
  type StepReference,
} from './extract_referenced_step_ids';
import { loopInputExecutions, type OpenLoop, openLoops } from './open_loops';
import {
  areParallelBranchesCompatible,
  buildStepIoContextId,
  getParallelBranchScopes,
} from './parallel_branch_scope';
import type { StepIoBatchValue, StepIoRef, StepIoService } from './step_io_service';
import type { ContextDependencies } from './types';
import type { StepExecutionMetadata, WorkflowExecutionState } from './workflow_execution_state';
import type { RuntimeGraphView } from './workflow_runtime_graph';
import { WorkflowScopeStack } from './workflow_scope_stack';
import {
  combineVariablesReferences,
  variableNamesForReference,
  type WorkflowVariableDirectory,
} from './workflow_variable_directory';
import {
  resolveVisibleVariableBindings,
  resolveVisibleVariableDirectory,
} from './workflow_variable_scope';
import {
  callKibanaApi,
  type CallKibanaApiParams,
  type CallKibanaApiResult,
} from '../lib/call_kibana_api';
import { findReferencedSecretNames } from '../secrets/find_referenced_secret_names';
import { evaluateCondition } from '../step/evaluate_condition';
import type { WorkflowTemplatingEngine } from '../templating_engine';
import { buildStepExecutionId, isTemplateExpression } from '../utils';
import { isSerializedError } from '../utils/errors';

/** Builds a read ref for a step execution's input or output document. */
const toStepIoRef = (
  exec: { id: string; stepId: string; scopeStack?: readonly StackFrame[] },
  type: 'input' | 'output'
): StepIoRef => ({
  ioId: executionIoId(type, exec.id),
  contextId: buildStepIoContextId(exec.stepId, exec.scopeStack ?? []),
  type,
});

/**
 * Resolves the step IO refs whose payloads must be loaded before the upcoming
 * context build for `node`. Combines:
 *
 * 1. Template-referenced steps (static analysis via `analyzeNodeReferences`).
 *    A step contributes its input, its output, or both, matching the template.
 *    Falls back to every predecessor output only when step analysis is ambiguous (`steps === null`).
 *    A node with no step references needs none, so nothing is fetched for it.
 * 2. Variable bindings when a context path reads `variables`: directory entries
 *    (new runs) or every `data.set` output (legacy runs without a directory).
 * 3. Steps named by `condition`, when a handler evaluates that string on this node.
 * 4. The loop document a foreach field names. `foreach.item` is the closest iteration
 *    input, `foreach.items` is the closest foreach input, and `steps.<id>.item` or
 *    `.items` is that named loop. `index` and `total` stay on the step record.
 *
 * Each ref carries the document id and the shared cache slot. Step input and output
 * ids are derived from the step execution id. Variable ids are the directory values,
 * and their slot is the scope of the directory layer that supplied the name.
 * Open scope frames are not included: they have no output until they leave the stack.
 * A template that names `steps.X.input` fetches that input. `error` stays on the step record.
 */
export function resolveRehydrationTargets(
  node: GraphNodeUnion,
  predecessors: ReadonlyArray<GraphNodeUnion>,
  state: WorkflowExecutionState,
  stackFrames?: readonly StackFrame[],
  condition?: string
): StepIoRef[] {
  const refs = new Map<string, StepIoRef>();
  const nodeRefs = analyzeNodeReferences(node);
  const conditionRefs = condition ? analyzeConditionString(condition) : undefined;

  const addRef = (exec: StepExecutionMetadata | undefined, type: 'input' | 'output'): void => {
    if (!exec) {
      return;
    }
    refs.set(executionIoId(type, exec.id), toStepIoRef(exec, type));
  };

  const addSteps = (steps: ReadonlyMap<string, StepReference>): void => {
    for (const [stepId, reference] of steps) {
      const exec = state.getLatestStepExecution(stepId, stackFrames);
      if (reference.output) {
        addRef(exec, 'output');
      }
      if (reference.input) {
        addRef(exec, 'input');
      }
    }
  };

  if (nodeRefs.steps === null || conditionRefs?.steps === null) {
    for (const pred of predecessors) {
      addRef(state.getLatestStepExecution(pred.stepId, stackFrames), 'output');
    }
  }
  if (nodeRefs.steps) addSteps(nodeRefs.steps);
  if (conditionRefs?.steps) addSteps(conditionRefs.steps);

  // `getVariables()` needs the bindings this node reads. New runs use the visible
  // directory (main + active branch fallthrough) and only the named (or all) variable
  // IO docs. Legacy runs without a directory still load every `data.set` output.
  const variablesRef = combineVariablesReferences(nodeRefs.variables, conditionRefs?.variables);
  if (variablesRef) {
    const bindings = resolveVisibleVariableBindings(state, stackFrames ?? []);
    if (bindings) {
      const directory = Object.fromEntries(
        Object.entries(bindings).map(([name, binding]) => [name, binding.ioId])
      );
      for (const name of variableNamesForReference(variablesRef, directory)) {
        const binding = bindings[name];
        if (binding) {
          refs.set(binding.ioId, {
            ioId: binding.ioId,
            contextId: `${binding.scope}:${name}`,
            type: 'variable',
          });
        }
      }
    } else {
      for (const step of state.getDataSetStepExecutions()) {
        addRef(step, 'output');
      }
    }
  }

  for (const exec of loopInputExecutions(stackFrames ?? [], state, nodeRefs, conditionRefs)) {
    addRef(exec, 'input');
  }

  return [...refs.values()];
}

export interface ContextManagerInit {
  // New properties for logging
  templateEngine: WorkflowTemplatingEngine;
  workflowExecutionGraph: RuntimeGraphView;
  workflowExecutionState: WorkflowExecutionState;
  stepIoService: StepIoService;
  node: GraphNodeUnion;
  stackFrames: StackFrame[];
  // New properties for internal actions
  esClient: ElasticsearchClient; // ES client (user-scoped if available, fallback otherwise)
  fakeRequest: KibanaRequest;
  coreStart: CoreStart; // For using Kibana's internal HTTP client
  dependencies: ContextDependencies;
}

interface ScopeEntry {
  topFrame: NonNullable<ReturnType<WorkflowScopeStack['getCurrentScope']>>;
  stepExecution: StepExecutionMetadata | undefined;
}

type ContextPathSegment = string | number;
type ContextPath = ContextPathSegment[];

export class WorkflowContextManager {
  private workflowExecutionGraph: RuntimeGraphView;
  private workflowExecutionState: WorkflowExecutionState;
  private stepIoService: StepIoService;
  private esClient: ElasticsearchClient;
  private templateEngine: WorkflowTemplatingEngine;
  private fakeRequest: KibanaRequest;
  private coreStart: CoreStart;
  private dependencies: ContextDependencies;

  private stackFrames: StackFrame[];
  public readonly node: GraphNodeUnion;

  /**
   * Cached predecessors for this node. Since `node` is readonly and the graph is immutable
   * during execution, the result of `getAllPredecessors` is constant for the lifetime of
   * the instance. Computed once on first access to avoid redundant O(V+E) DAG traversals
   * on every `getContext()` call (invoked 5-10x per step via renderValueAccordingToContext, etc.).
   */
  private predecessorsCache: GraphNodeUnion[] | undefined;

  /** Memoised `getVariables()` aggregate, keyed by data.set count and step IO version. */
  private variablesCache: { version: string; value: Record<string, unknown> } | undefined;

  /** Context built by `prepareContext` and served until `releaseContext`. */
  private snapshot: StepContext | undefined;

  /**
   * Values from the `readBatch` that built `snapshot`. Set only while
   * `buildContext` runs. Holds referenced outputs and the loop inputs the node reads.
   */
  private outputBatch: ReadonlyMap<string, StepIoBatchValue> | undefined;

  private get predecessors(): ReadonlyArray<GraphNodeUnion> {
    if (!this.predecessorsCache) {
      this.predecessorsCache = this.workflowExecutionGraph.getAllPredecessors(this.node.id);
    }
    return this.predecessorsCache;
  }

  public get scopeStack(): WorkflowScopeStack {
    return WorkflowScopeStack.fromStackFrames(this.stackFrames);
  }

  constructor(init: ContextManagerInit) {
    this.workflowExecutionGraph = init.workflowExecutionGraph;
    this.workflowExecutionState = init.workflowExecutionState;
    this.stepIoService = init.stepIoService;
    this.esClient = init.esClient;
    this.fakeRequest = init.fakeRequest;
    this.coreStart = init.coreStart;
    this.node = init.node;
    this.stackFrames = init.stackFrames;
    this.templateEngine = init.templateEngine;
    this.dependencies = init.dependencies;
  }

  /**
   * Loads the step IO this context reads and freezes the snapshot.
   * `condition` is included when a handler evaluates that string here.
   * Pair with `releaseContext`.
   */
  public async prepareContext(condition?: string): Promise<void> {
    const neededRefs = resolveRehydrationTargets(
      this.node,
      this.predecessors,
      this.workflowExecutionState,
      this.stackFrames,
      condition
    );
    this.outputBatch = await this.stepIoService.readBatch(neededRefs);
    // The batch changes what variables resolve to.
    this.variablesCache = undefined;
    try {
      this.snapshot = this.buildContext();
    } finally {
      this.outputBatch = undefined;
    }
  }

  /** Drops the snapshot. Fitting outputs remain in the shared LRU. */
  public releaseContext(): void {
    this.snapshot = undefined;
  }

  // Any change here should be reflected in the 'getContextSchemaForPath' function for frontend validation to work
  // x-pack/platform/plugins/shared/workflows_management/public/features/workflow_context/lib/get_context_for_path.ts
  public getContext(): StepContext {
    return this.snapshot ?? this.buildContext();
  }

  private buildContext(): StepContext {
    const stepContext: StepContext = {
      ...this.buildWorkflowContext(),
      steps: {},
      variables: this.getVariables(),
    };

    this.predecessors.forEach((node) => {
      const stepId = node.stepId;
      const stepData = this.getStepData(stepId);

      if (stepData) {
        stepContext.steps[stepId] = {};
        if (stepData.runStepResult) {
          stepContext.steps[stepId] = {
            ...stepContext.steps[stepId],
            ...stepData.runStepResult,
          };
        }

        if (stepData.stepState) {
          stepContext.steps[stepId] = {
            ...stepContext.steps[stepId],
            ...stepData.stepState,
          };
        }
      }
    });

    this.enrichStepContextAccordingToStepScope(stepContext);
    this.enrichStepContextWithMockedData(stepContext);
    return stepContext;
  }

  /**
   * Recursively resolves template expressions in any value (string, object, array, or primitive).
   *
   * This method traverses the input value and replaces all template expressions (e.g., `{{workflow.id}}`,
   * `{{steps.step1.output}}`) with their actual values from the current workflow execution context.
   *
   * @param obj - The value to render. Can be:
   *   - A string with template expressions: `"{{workflow.name}}"`
   *   - An object with string properties: `{ name: "{{workflow.name}}", id: "{{workflow.id}}" }`
   *   - An array: `["{{step1.output}}", "static value"]`
   *   - A nested structure combining any of the above
   *   - Primitive values (numbers, booleans) are returned as-is
   *
   * @returns The same type as the input, with all template expressions resolved to their actual values
   *
   * @example
   * ```typescript
   * // Render a simple string
   * const result = contextManager.renderValueAccordingToContext("Workflow: {{workflow.name}}");
   * // => "Workflow: My Workflow"
   *
   * // Render an object with templates
   * const config = contextManager.renderValueAccordingToContext({
   *   url: "{{steps.fetchData.output.apiUrl}}",
   *   headers: { "X-Request-Id": "{{execution.id}}" }
   * });
   * // => { url: "https://api.example.com", headers: { "X-Request-Id": "exec-123" } }
   * ```
   */
  public renderValueAccordingToContext<T>(obj: T, additionalContext?: Record<string, unknown>): T {
    return this.renderValueWithContext(obj, this.getRenderingContext(obj), additionalContext);
  }

  /**
   * Same as {@link renderValueAccordingToContext}, but yields to the event loop between values at any depth.
   * The context is read synchronously, before the first yield.
   */
  public renderObjectAccordingToContextAsync(
    obj: Record<string, unknown>,
    additionalContext?: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return this.templateEngine.renderAsync(obj, {
      ...this.getRenderingContext(obj),
      ...additionalContext,
    });
  }

  /** Returns the names written as `secrets.<name>` in the templates of a value. */
  public getReferencedSecretNames(template: unknown): string[] {
    return findReferencedSecretNames({ template, templatingEngine: this.templateEngine });
  }

  public renderValueWithContext<T>(
    obj: T,
    context: Record<string, unknown>,
    additionalContext?: Record<string, unknown>
  ): T {
    return this.templateEngine.render(obj, { ...context, ...additionalContext });
  }

  /**
   * Renders a condition that is going to be evaluated as KQL. Values interpolated with `{{ }}`
   * can only be literals in the condition; see `WorkflowTemplatingEngine.renderCondition`.
   */
  public renderConditionWithContext<T>(
    condition: T,
    context: Record<string, unknown>,
    additionalContext?: Record<string, unknown>
  ): T {
    return this.templateEngine.renderCondition(condition, { ...context, ...additionalContext });
  }

  public renderConditionAccordingToContext<T>(
    condition: T,
    additionalContext?: Record<string, unknown>
  ): T {
    return this.renderConditionWithContext(
      condition,
      this.getRenderingContext(condition),
      additionalContext
    );
  }

  public evaluateExpressionInContext(template: string): unknown {
    const context = this.getContext();
    return this.templateEngine.evaluateExpression(template, context);
  }

  public evaluateBooleanExpressionInContext(
    condition: string | boolean | undefined,
    additionalContext?: Record<string, unknown>
  ): boolean {
    const renderedCondition = this.renderConditionAccordingToContext(condition, additionalContext);
    const fullContext = { ...this.getContext(), ...additionalContext };
    return evaluateCondition(renderedCondition, fullContext, this.node.stepId);
  }

  /**
   * Get the Elasticsearch client for internal actions
   * This client is already user-scoped if fakeRequest was available during initialization
   */
  public getEsClientAsUser(): ElasticsearchClient {
    return this.esClient;
  }

  public getWorkflowSpaceId(): string {
    return this.workflowExecutionState.getWorkflowExecution().spaceId;
  }

  /**
   * Get the fake request from task manager for Kibana API authentication
   */
  public getFakeRequest(): KibanaRequest {
    return this.fakeRequest;
  }

  /**
   * Get CoreStart for accessing Kibana's internal services
   */
  public getCoreStart(): CoreStart {
    return this.coreStart;
  }

  /**
   * Calls a Kibana API route on the running Kibana instance, using the workflow's fake
   * request for authentication and propagating event-chain headers so the receiving handler
   * keeps the same chain-depth context.
   *
   * The transport (Core's HTTP self client) is an implementation detail; the public surface is
   * intentionally narrow so it can change without affecting callers. Throws on non-2xx responses.
   */
  public async callKibanaApi<T = unknown>(
    params: CallKibanaApiParams
  ): Promise<CallKibanaApiResult<T>> {
    return callKibanaApi<T>(
      {
        fakeRequest: this.fakeRequest,
        coreStart: this.coreStart,
        workflowRunId: this.workflowExecutionState.getWorkflowExecution().id,
        spaceId: this.getWorkflowSpaceId(),
      },
      params
    );
  }

  /**
   * Resolves `variables` for the current snapshot.
   * New runs build from variable IO via the visible directory (main + branch
   * fallthrough); legacy runs merge `data.set` outputs. Memoised per directory
   * signature or data.set count.
   */
  public getVariables(): Record<string, unknown> {
    const { workflowExecutionState: state } = this;
    const directory = resolveVisibleVariableDirectory(state, this.stackFrames);
    const version = directory
      ? `dir:${Object.entries(directory)
          .map(([name, ioId]) => `${name}=${ioId}`)
          .sort()
          .join(',')}`
      : String(state.getDataSetStepExecutionCount());
    if (this.variablesCache?.version !== version) {
      this.variablesCache = { version, value: this.computeVariables(directory) };
    }
    return { ...this.variablesCache.value };
  }

  private computeVariables(
    directory: WorkflowVariableDirectory | undefined
  ): Record<string, unknown> {
    if (directory) {
      return this.computeVariablesFromDirectory(directory);
    }
    return this.computeVariablesFromDataSetOutputs();
  }

  /** Builds `variables` from directory entries present in the current IO batch. */
  private computeVariablesFromDirectory(
    directory: WorkflowVariableDirectory
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    const batch = this.outputBatch;
    if (!batch) {
      return result;
    }
    for (const [name, ioId] of Object.entries(directory)) {
      if (batch.has(ioId)) {
        result[name] = batch.get(ioId);
      }
    }
    return result;
  }

  /**
   * Legacy path: aggregates outputs from all `data.set` step executions in execution order.
   * Outputs are read from the batch captured for this snapshot.
   */
  private computeVariablesFromDataSetOutputs(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    const readerBranchScopes = getParallelBranchScopes(this.stackFrames);
    const dataSetSteps = this.workflowExecutionState.getDataSetStepExecutions().filter((step) => {
      if (readerBranchScopes.length === 0) {
        return true;
      }
      return areParallelBranchesCompatible(
        readerBranchScopes,
        getParallelBranchScopes(step.scopeStack ?? [])
      );
    });
    for (const step of dataSetSteps) {
      const output = this.readIoValue(step.id, 'output');
      if (output != null && typeof output === 'object' && !Array.isArray(output)) {
        Object.assign(result, output);
      }
    }
    return result;
  }

  /**
   * Get dependencies
   */
  public getDependencies(): ContextDependencies {
    return this.dependencies;
  }

  private buildWorkflowContext(): WorkflowContext {
    const workflowExecution = this.workflowExecutionState.getWorkflowExecution();
    return buildWorkflowRenderContext(workflowExecution, this.coreStart, this.dependencies);
  }

  private getRenderingContext(value: unknown): StepContext {
    if (!this.stackFramesAllowNarrowing()) {
      return this.getContext();
    }

    const referencedVariableSegments = this.templateEngine.extractGlobalVariableSegments(value);
    if (referencedVariableSegments === null) {
      return this.getContext();
    }

    return this.getContextForVariableSegments(referencedVariableSegments);
  }

  // Active scopes (foreach/while/retry/if) bind new top-level identifiers and
  // merge into steps[stepId] via enrichStepContextAccordingToStepScope, which
  // doesn't compose with the partial steps map the narrowing path builds.
  private stackFramesAllowNarrowing(): boolean {
    return this.stackFrames.every((frame) =>
      frame.nestedScopes.every((scope) => scope.nodeType === 'enter-timeout-zone')
    );
  }

  private getContextForVariableSegments(referencedVariableSegments: ContextPath[]): StepContext {
    const hasUnsupportedStepPath = referencedVariableSegments.some(
      (path) => path[0] === 'steps' && typeof path[1] !== 'string'
    );
    if (hasUnsupportedStepPath) {
      return this.getContext();
    }

    const referencedRoots = new Set(
      referencedVariableSegments.flatMap((path) => (typeof path[0] === 'string' ? [path[0]] : []))
    );

    // Snapshot variables were loaded with the batch. An input write leaves them in place.
    const variables = referencedRoots.has('variables')
      ? this.snapshot
        ? { ...this.snapshot.variables }
        : this.getVariables()
      : {};

    const stepContext: StepContext = {
      ...this.buildWorkflowContext(),
      steps: {},
      variables,
    };

    if (referencedRoots.has('steps')) {
      this.populateReferencedStepPaths(stepContext, referencedVariableSegments);
    }

    this.enrichStepContextAccordingToStepScope(stepContext);
    this.enrichStepContextWithMockedData(stepContext);
    return stepContext;
  }

  private populateReferencedStepPaths(
    stepContext: StepContext,
    referencedVariableSegments: ContextPath[]
  ): void {
    const pathsByStepId = new Map<string, ContextPath[]>();

    for (const path of referencedVariableSegments) {
      if (path[0] === 'steps') {
        const [, stepId, ...stepPath] = path;
        if (typeof stepId !== 'string') {
          return;
        }

        const existing = pathsByStepId.get(stepId);
        if (existing) {
          existing.push(stepPath);
        } else {
          pathsByStepId.set(stepId, [stepPath]);
        }
      }
    }

    for (const [stepId, requestedPaths] of pathsByStepId) {
      // The snapshot already holds outputs the LRU refused. Reading IO again
      // would miss them.
      const stepData = this.snapshot ? undefined : this.getStepData(stepId);
      const mergedStepData = this.snapshot
        ? this.snapshot.steps[stepId]
        : stepData && {
            ...stepData.runStepResult,
            ...(stepData.stepState ?? {}),
          };
      if (mergedStepData) {
        stepContext.steps[stepId] ??= {};
        const partialStepData = stepContext.steps[stepId];
        for (const requestedPath of requestedPaths) {
          if (requestedPath.length === 0) {
            Object.assign(partialStepData, mergedStepData);
          } else {
            const { pathExists, value } = this.readValueAtPath(mergedStepData, requestedPath);
            if (pathExists) {
              this.writeValueAtPath(partialStepData, requestedPath, value);
            }
          }
        }
      }
    }
  }

  private readValueAtPath(
    value: unknown,
    propertyPath: ContextPath
  ): { pathExists: boolean; value: unknown } {
    let result = value;

    for (const segment of propertyPath) {
      if (result === null || result === undefined || typeof result !== 'object') {
        return { pathExists: false, value: undefined };
      }

      const resultAsRecord = result as Record<string | number, unknown>;
      if (!(segment in resultAsRecord)) {
        return { pathExists: false, value: undefined };
      }

      result = resultAsRecord[segment];
    }

    return { pathExists: true, value: result };
  }

  private writeValueAtPath(
    target: Record<string, unknown>,
    propertyPath: ContextPath,
    value: unknown
  ): void {
    let currentTarget: Record<string, unknown> = target;

    for (const [index, segment] of propertyPath.entries()) {
      const targetKey = String(segment);
      const isLeaf = index === propertyPath.length - 1;

      if (isLeaf) {
        currentTarget[targetKey] = value;
        return;
      }

      const existingValue = currentTarget[targetKey];
      if (existingValue === null || typeof existingValue !== 'object') {
        currentTarget[targetKey] = {};
      }

      currentTarget = currentTarget[targetKey] as Record<string, unknown>;
    }
  }

  private enrichStepContextWithMockedData(stepContext: StepContext): void {
    const contextOverride: StepContext | undefined =
      this.workflowExecutionState.getWorkflowExecution().context?.contextOverride;

    if (contextOverride) {
      stepContext.consts = {
        ...stepContext.consts,
        ...(contextOverride.consts || {}),
      };

      stepContext.inputs = {
        ...stepContext.inputs,
        ...(contextOverride.inputs || {}),
      };

      stepContext.event = {
        ...stepContext.event,
        ...(contextOverride.event || {}),
      } as StepContext['event'];

      stepContext.execution = {
        ...stepContext.execution,
        ...(contextOverride.execution || {}),
      };

      stepContext.workflow = {
        ...stepContext.workflow,
        ...(contextOverride.workflow || {}),
      };

      stepContext.variables = {
        ...stepContext.variables,
        ...(contextOverride.variables || {}),
      };

      if (!stepContext.foreach) {
        stepContext.foreach = contextOverride.foreach;
      }

      Object.entries(contextOverride.steps || {}).forEach(([stepId, stepData]) => {
        if (!stepContext.steps[stepId]) {
          stepContext.steps[stepId] = stepData;
        }
      });
    }
  }

  private enrichStepContextAccordingToStepScope(stepContext: StepContext): void {
    let scopeStack = WorkflowScopeStack.fromStackFrames(this.stackFrames);

    const executionId = this.workflowExecutionState.getWorkflowExecution().id;
    const scopeEntries: Array<ScopeEntry> = [];
    const whileEntries: Array<ScopeEntry> = [];

    while (!scopeStack.isEmpty()) {
      const topFrame = scopeStack.getCurrentScope();
      scopeStack = scopeStack.exitScope();
      const stepExecution = this.workflowExecutionState.getStepExecution(
        buildStepExecutionId(executionId, topFrame.stepId, scopeStack.stackFrames)
      );
      scopeEntries.push({ topFrame, stepExecution });
      if (stepExecution?.stepType === 'while') {
        whileEntries.push({ topFrame, stepExecution });
      }
    }

    const loops = openLoops(this.stackFrames, this.workflowExecutionState);

    // When there is only one foreach frame (e.g. single-step run with subgraph), use
    // contextOverride.foreach as the parent so inner expressions like {{foreach.item}} resolve.
    const contextOverride =
      this.workflowExecutionState.getWorkflowExecution().context?.contextOverride;
    if (loops.length === 1 && contextOverride?.foreach != null) {
      stepContext.foreach = contextOverride.foreach;
    }

    // Build foreach context in outer-to-inner order so inner expressions like
    // {{foreach.item}} resolve against the outer foreach context.
    for (const loop of loops.toReversed()) {
      // For parallel branches the per-branch item index lives on the scope
      // frame (each branch runs in its own scopeId), not in the shared step
      // state. Pass it through so {{ foreach.item }} resolves per branch.
      const branchIndexOverride =
        loop.step.stepType === 'parallel' ? this.parseScopeIndex(loop.scopeId) : undefined;
      const foreachCtx = this.buildForeachContext(loop, stepContext, branchIndexOverride);
      stepContext.foreach = foreachCtx;
      /**
       * Merge foreach context into step context so that inner foreach can
       * access the outer context.
       */
      if (loop.step.stepId && foreachCtx) {
        if (!stepContext.steps[loop.step.stepId]) {
          stepContext.steps[loop.step.stepId] = {};
        }
        const { item, items, index, total } = foreachCtx;
        Object.assign(stepContext.steps[loop.step.stepId], { item, items, index, total });
      }
    }

    // Build while context in outer-to-inner order so the last write is the
    // innermost while scope — {{while.iteration}} resolves to the closest
    // enclosing while loop.
    for (const { stepExecution } of whileEntries.toReversed()) {
      if (stepExecution) {
        const whileCtx = this.buildWhileContext(stepExecution);
        stepContext.while = whileCtx;
        if (stepExecution.stepId && whileCtx) {
          if (!stepContext.steps[stepExecution.stepId]) {
            stepContext.steps[stepExecution.stepId] = {};
          }
          Object.assign(stepContext.steps[stepExecution.stepId], {
            iteration: whileCtx.iteration,
          });
        }
      }
    }

    // Apply fallback scope error in original (innermost-first) order.
    for (const { topFrame, stepExecution } of scopeEntries) {
      if (topFrame.scopeId === 'fallback' && stepExecution) {
        // This is not good approach, but we can't do it better right now.
        // The problem is that Context is dynamic depending on the step scopes (like whether the current step is inside foreach, fallback path, etc)
        // but here we are trying to mutate the static StepContext object.
        // Proper solution would be to have dynamic context object that would resolve properties on demand,
        // but it requires significant changes in the codebase.
        // So for now, we just set the error on the context when we are in fallback scope.
        const rawError = stepExecution.state?.error;
        if (isSerializedError(rawError)) {
          stepContext.error = rawError;
        }
      }
    }
  }

  /**
   * Builds the foreach context from the iteration snapshot `{ item }` and the
   * list on the foreach step. `index` and `total` stay on the step record.
   * A dynamic parallel, or an older execution with no iteration snapshot, still
   * takes `item` from `items[index]`.
   */
  private parseScopeIndex(scopeId: string | undefined): number | undefined {
    if (scopeId == null) return undefined;
    const parsed = Number(scopeId);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }

  private buildForeachContext(
    loop: OpenLoop,
    stepContext: StepContext,
    indexOverride?: number
  ): StepContext['foreach'] {
    const foreachState = loop.step.state ?? {};
    const index =
      indexOverride ?? (typeof foreachState.index === 'number' ? foreachState.index : 0);
    const total = typeof foreachState.total === 'number' ? foreachState.total : 0;

    // Prefer the list snapshotted onto input at enter. Re-evaluate the
    // expression only for older executions that never stored `items`.
    const foreachInput = this.readIoValue(
      loop.step.id,
      'input'
    ) as EsWorkflowStepExecution['input'];
    const foreachExpression = this.extractForeachExpression(foreachInput);
    const items =
      this.extractPersistedForeachItems(foreachInput) ??
      (foreachExpression ? this.resolveForeachItems(foreachExpression, stepContext) : undefined);

    const availableItems = items ?? [];
    const iterationItem = this.readIterationItem(loop.iteration?.id);

    return {
      items: availableItems,
      item: iterationItem.present ? iterationItem.value : availableItems[index],
      index,
      total,
    };
  }

  /** `{ item }` stored on the foreach-iteration step. Absent when that input was not loaded. */
  private readIterationItem(executionId: string | undefined): {
    present: boolean;
    value?: unknown;
  } {
    const input = this.readIoValue(executionId, 'input');
    if (input !== null && typeof input === 'object' && !Array.isArray(input) && 'item' in input) {
      return { present: true, value: (input as { item: unknown }).item };
    }
    return { present: false };
  }

  private buildWhileContext(stepExecution: StepExecutionMetadata): StepContext['while'] {
    const whileState = stepExecution.state ?? {};
    const iteration = typeof whileState.iteration === 'number' ? whileState.iteration : 0;
    return { iteration };
  }

  /**
   * Extracts the foreach expression string from a step execution's input.
   * The input is typed as JsonValue, so we narrow it to a record and pull the `foreach` key.
   */
  private extractForeachExpression(input: EsWorkflowStepExecution['input']): string | undefined {
    if (input !== null && typeof input === 'object' && !Array.isArray(input)) {
      const { foreach: expression } = input;
      return typeof expression === 'string' ? expression : undefined;
    }
    return undefined;
  }

  /**
   * Evaluated list snapshotted onto foreach `input.items` at loop entry.
   * Missing on older executions that only stored the foreach expression.
   */
  private extractPersistedForeachItems(
    input: EsWorkflowStepExecution['input']
  ): unknown[] | undefined {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      return undefined;
    }

    const { items } = input as { items?: unknown };
    return Array.isArray(items) ? items : undefined;
  }

  /**
   * Evaluates a foreach expression against the given context and returns the resulting array.
   * Mirrors the evaluation logic in EnterForeachNodeImpl.processForeachConfiguration / getItems.
   */
  private resolveForeachItems(
    foreachExpression: string,
    context: Record<string, unknown>
  ): unknown[] | undefined {
    try {
      let resolvedValue: unknown;

      if (isTemplateExpression(foreachExpression)) {
        resolvedValue = this.templateEngine.evaluateExpression(foreachExpression, context);
      } else {
        resolvedValue = this.templateEngine.render(foreachExpression, context);
      }

      if (typeof resolvedValue === 'string') {
        try {
          resolvedValue = JSON.parse(resolvedValue);
        } catch {
          return undefined;
        }
      }

      return Array.isArray(resolvedValue) ? resolvedValue : undefined;
    } catch {
      return undefined;
    }
  }

  private getStepData(stepId: string):
    | {
        runStepResult: {
          output: unknown;
          error: SerializedError | undefined;
        };
        stepState: Record<string, unknown> | undefined;
      }
    | undefined {
    const latestStepExecution = this.workflowExecutionState.getLatestStepExecution(
      stepId,
      this.stackFrames
    );
    if (!latestStepExecution) {
      return;
    }
    return {
      runStepResult: {
        output: this.readIoValue(latestStepExecution.id, 'output'),
        error: latestStepExecution.error,
      },
      stepState: latestStepExecution.state,
    };
  }

  /** Reads a step payload from the batch captured for this snapshot. */
  private readIoValue(
    id: string | undefined,
    type: 'input' | 'output'
  ): StepIoBatchValue | undefined {
    if (id === undefined) {
      return undefined;
    }
    return this.outputBatch?.get(executionIoId(type, id));
  }
}
