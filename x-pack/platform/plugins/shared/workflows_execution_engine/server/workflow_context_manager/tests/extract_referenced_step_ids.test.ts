/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GraphNodeUnion } from '@kbn/workflows/graph';
import {
  analyzeConditionString,
  analyzeNodeReferences,
  type ContextReferences,
  type ForeachReference,
  type StepReference,
  type VariablesReference,
  type WorkflowReference,
} from '../extract_referenced_step_ids';

const variableKeys = (...keys: string[]): VariablesReference => ({ keys: new Set(keys) });
const allVariables: VariablesReference = { all: true };

const outputSteps = (...stepIds: string[]): Record<string, StepReference> =>
  Object.fromEntries(
    stepIds.map((stepId) => [stepId, { input: false, output: true, error: false }])
  );

const blankForeach = (): ForeachReference => ({
  item: false,
  items: false,
  index: false,
  total: false,
  itemSteps: new Set(),
  itemsSteps: new Set(),
});

const toSteps = (
  steps: Record<string, StepReference> | null
): ReadonlyMap<string, StepReference> | null =>
  steps === null ? null : new Map(Object.entries(steps));

const blankContext = (): ContextReferences => ({
  steps: new Map(),
  contextPaths: new Set(),
  foreach: blankForeach(),
  while: { iteration: false },
  variables: false,
  inputs: false,
  consts: false,
  output: false,
  metadata: false,
  event: false,
  kibanaUrl: false,
  now: false,
  form: { inputs: false },
  error: { type: false, message: false, details: false, retryable: false },
  workflow: { id: false, name: false, enabled: false, spaceId: false, version: false },
  parent: { workflowId: false, executionId: false, depth: false },
  execution: {
    id: false,
    isTestRun: false,
    startedAt: false,
    url: false,
    executedBy: false,
    triggeredBy: false,
    effectiveIdentity: { type: false, id: false, inheritedFrom: { workloadId: false } },
    usage: { inputTokens: false, outputTokens: false, cachedTokens: false, totalTokens: false },
  },
  context: {
    hitl: {
      externalFormLink: false,
      externalQueryLink: false,
      externalApproveLink: false,
      externalRejectLink: false,
    },
  },
});

interface ExpectedPatch {
  contextPaths?: string[];
  foreach?: Partial<ForeachReference>;
  while?: ContextReferences['while'];
  variables?: VariablesReference;
  inputs?: boolean;
  workflow?: Partial<WorkflowReference>;
  execution?: ContextReferences['execution'];
}

const expected = (
  steps: Record<string, StepReference> | null,
  patch: ExpectedPatch = {}
): ContextReferences => {
  const base = blankContext();
  return {
    ...base,
    steps: toSteps(steps),
    contextPaths: new Set(patch.contextPaths ?? []),
    foreach: { ...base.foreach, ...patch.foreach },
    while: patch.while ?? base.while,
    variables: patch.variables ?? false,
    inputs: patch.inputs ?? false,
    workflow: { ...base.workflow, ...patch.workflow },
    ...(patch.execution ? { execution: patch.execution } : {}),
  };
};

const expectRefs = (
  node: GraphNodeUnion,
  steps: Record<string, StepReference> | null,
  patch: ExpectedPatch = {}
) => {
  expect(analyzeNodeReferences(node)).toEqual(expected(steps, patch));
};

const makeAtomicNode = (configuration: Record<string, unknown>): GraphNodeUnion =>
  ({
    id: 'test-node',
    type: 'atomic',
    stepId: 'test_step',
    stepType: 'connector',
    configuration,
  }) as unknown as GraphNodeUnion;

const makeIfNode = (condition: string): GraphNodeUnion =>
  ({
    id: 'test-if',
    type: 'enter-if',
    stepId: 'test_if',
    stepType: 'if',
    exitNodeId: 'exit-if',
    configuration: { condition },
  }) as unknown as GraphNodeUnion;

const makeForeachNode = (foreachExpr: string): GraphNodeUnion =>
  ({
    id: 'test-foreach',
    type: 'enter-foreach',
    stepId: 'test_foreach',
    stepType: 'foreach',
    exitNodeId: 'exit-foreach',
    configuration: { foreach: foreachExpr },
  }) as unknown as GraphNodeUnion;

describe('analyzeNodeReferences', () => {
  it('should extract a single step ID from a connector step with template', () => {
    const node = makeAtomicNode({
      with: { message: '{{steps.step_a.output}}' },
    });
    expectRefs(node, outputSteps('step_a'));
  });

  it('should extract multiple step IDs from different template expressions', () => {
    const node = makeAtomicNode({
      with: {
        first: '{{steps.s1.output.name}}',
        second: '{{steps.s2.output.value}}',
      },
    });
    expectRefs(node, outputSteps('s1', 's2'));
  });

  it('should extract step IDs from nested object values', () => {
    const node = makeAtomicNode({
      with: {
        config: {
          deeply: {
            nested: '{{steps.deep_step.output}}',
          },
        },
      },
    });
    expectRefs(node, outputSteps('deep_step'));
  });

  it('should extract step IDs from array values', () => {
    const node = makeAtomicNode({
      with: {
        items: ['{{steps.arr_step.output.a}}', '{{steps.arr_step2.output.b}}'],
      },
    });
    expectRefs(node, outputSteps('arr_step', 'arr_step2'));
  });

  it('should extract step ID from an enter-if node KQL condition', () => {
    const node = makeIfNode('steps.check.output.value: true');
    expectRefs(node, outputSteps('check'));
  });

  it('should extract step ID from an enter-if node with template condition', () => {
    const node = makeIfNode('{{steps.check.output.value}} > 5');
    expectRefs(node, outputSteps('check'), { contextPaths: ['__TEMPLATE_PLACEHOLDER__'] });
  });

  it('should extract step ID from a foreach node expression', () => {
    const node = makeForeachNode('{{steps.fetch_all.output.items}}');
    expectRefs(node, outputSteps('fetch_all'));
  });

  it('should return null for dynamic bracket access (steps[variables.name])', () => {
    const node = makeAtomicNode({
      with: { message: '{{steps[variables.step_name].output}}' },
    });
    expectRefs(node, null, { variables: variableKeys('step_name') });
  });

  it('should extract a step ID from a literal bracket reference', () => {
    const node = makeAtomicNode({
      with: { message: '{{ steps["produce"].output.payload }}' },
    });
    expectRefs(node, outputSteps('produce'));
  });

  it('should extract a dotted step ID from a literal bracket reference', () => {
    // Liquid keeps `steps['my.produce']` when the key contains a `.`; the extractor
    // must not treat that as an empty / truncated path.
    const node = makeAtomicNode({
      with: { message: '{{ steps["my.produce"].output.payload }}' },
    });
    expectRefs(node, outputSteps('my.produce'));
  });

  it('should return empty set when no template expressions are present', () => {
    const node = makeAtomicNode({
      with: { message: 'static text', count: 42 },
    });
    expectRefs(node, {});
  });

  it('includes a step output that is named only inside a quoted filter expression', () => {
    const node = makeAtomicNode({
      with: {
        batch_verdicts:
          "${{ variables.batch_result_verdicts | where_exp: 'v', 'steps.lookup.output.ids contains v.id' }}",
      },
    });
    expectRefs(node, outputSteps('lookup'), {
      variables: variableKeys('batch_result_verdicts'),
    });
  });

  it('includes a variable that is named only inside a quoted filter expression', () => {
    const node = makeAtomicNode({
      with: {
        batch_verdicts:
          "${{ variables.batch_result_verdicts | where_exp: 'v', 'variables.batch_alert_ids contains v.id' }}",
      },
    });
    expectRefs(
      node,
      {},
      { variables: variableKeys('batch_result_verdicts', 'batch_alert_ids'), consts: true }
    );
  });

  it('reports context paths when no step is referenced', () => {
    const node = makeAtomicNode({
      with: {
        message: '{{variables.counter}}',
        item: '{{foreach.item}}',
        id: '{{workflow.id}}',
      },
    });
    expectRefs(
      node,
      {},
      {
        variables: variableKeys('counter'),
        foreach: { item: true },
        workflow: { id: true },
      }
    );
  });

  it('reports step ids and context paths from the same node', () => {
    const node = makeAtomicNode({
      with: {
        message: '{{variables.prefix}}: {{steps.data_step.output.name}}',
        item: '{{foreach.item}}',
      },
    });
    expectRefs(node, outputSteps('data_step'), {
      variables: variableKeys('prefix'),
      foreach: { item: true },
    });
  });

  it('records bare variables as all keys', () => {
    const node = makeAtomicNode({
      with: { message: '{{ variables }}' },
    });
    expectRefs(node, {}, { variables: allVariables });
  });

  it('records a dynamic variables key as all keys', () => {
    const node = makeAtomicNode({
      with: { message: '{{ variables[name] }}' },
    });
    // Truncation leaves `variables` (all keys); the bracket index is also a free path.
    expectRefs(node, {}, { variables: allVariables, contextPaths: ['name'] });
  });

  it('should deduplicate step IDs referenced multiple times', () => {
    const node = makeAtomicNode({
      with: {
        a: '{{steps.same_step.output.field1}}',
        b: '{{steps.same_step.output.field2}}',
      },
    });
    expectRefs(node, outputSteps('same_step'));
  });

  it('should handle nodes without configuration gracefully', () => {
    const node = {
      id: 'exit-node',
      type: 'exit-if',
      stepId: 'test',
      stepType: 'if',
      startNodeId: 'start',
    } as unknown as GraphNodeUnion;
    expectRefs(node, {});
  });

  it('should extract step ID when dynamic access is within a known step output (steps.X[dynamic])', () => {
    // steps.myStep[variables.key] truncates to steps.myStep — the step ID IS known
    const node = makeAtomicNode({
      with: { value: '{{steps.my_step[variables.field_name].value}}' },
    });
    expectRefs(
      node,
      { my_step: { input: true, output: true, error: true } },
      { variables: variableKeys('field_name') }
    );
  });

  it('should extract step ID from an enter-while node condition', () => {
    const node = {
      id: 'test-while',
      type: 'enter-while',
      stepId: 'test_while',
      stepType: 'while',
      exitNodeId: 'exit-while',
      configuration: { condition: '{{steps.check.output.done}}' },
    } as unknown as GraphNodeUnion;
    expectRefs(node, outputSteps('check'));
  });

  it('should extract step ID from an exit-while node condition', () => {
    const node = {
      id: 'exit-while',
      type: 'exit-while',
      stepId: 'test_while',
      stepType: 'while',
      startNodeId: 'enter-while',
      condition: '{{steps.check.output.done}}',
    } as unknown as GraphNodeUnion;
    expectRefs(node, outputSteps('check'));
  });

  it('should extract step ID from an enter-while node with a bare KQL condition', () => {
    // Authoring a while condition as KQL (no {{ }}) is fully supported by
    // evaluateCondition, but the referenced step must still be discovered so
    // prepareContext can fetch its output. Mirrors the enter-if KQL case.
    const node = {
      id: 'test-while',
      type: 'enter-while',
      stepId: 'test_while',
      stepType: 'while',
      exitNodeId: 'exit-while',
      configuration: { condition: 'steps.check.output.done: false' },
    } as unknown as GraphNodeUnion;
    expectRefs(node, outputSteps('check'));
  });

  it('should extract step ID from an exit-while node with a bare KQL condition', () => {
    // The exit-while node re-evaluates this condition on every iteration. If the
    // referenced step is not discovered here, prepareContext never fetches it,
    // so a dropped output renders blank and the loop exits prematurely.
    const node = {
      id: 'exit-while',
      type: 'exit-while',
      stepId: 'test_while',
      stepType: 'while',
      startNodeId: 'enter-while',
      condition: 'steps.check.output.status: "running"',
    } as unknown as GraphNodeUnion;
    expectRefs(node, outputSteps('check'));
  });

  it('should extract step IDs from node template dependencies', () => {
    const node = {
      id: 'test-switch',
      type: 'enter-switch',
      stepId: 'test_switch',
      stepType: 'switch',
      exitNodeId: 'exit-switch',
      configuration: { expression: '{{steps.expression_source.output}}' },
      templateDependencies: ['{{steps.match_source.output}}'],
    } as unknown as GraphNodeUnion;
    expectRefs(node, outputSteps('expression_source', 'match_source'));
  });

  it('should extract step ID from an enter-continue node condition', () => {
    const node = {
      id: 'test-continue',
      type: 'enter-continue',
      stepId: 'test_continue',
      stepType: 'continue',
      exitNodeId: 'exit-continue',
      configuration: { condition: '{{steps.failed_step.error}}' },
    } as unknown as GraphNodeUnion;
    expectRefs(node, { failed_step: { input: false, output: false, error: true } });
  });

  it('should return null when mixing static and dynamic step access', () => {
    // steps.known is fine, but steps[variables.x] forces fallback
    const node = makeAtomicNode({
      with: {
        a: '{{steps.known_step.output}}',
        b: '{{steps[variables.dynamic_name].output}}',
      },
    });
    expectRefs(node, null, { variables: variableKeys('dynamic_name') });
  });

  it('keeps foreach.item when a dynamic steps path makes step ids unknown', () => {
    const node = makeAtomicNode({
      with: {
        a: '{{steps[variables.dynamic_name].output}}',
        b: '{{foreach.item}}',
      },
    });
    expectRefs(node, null, {
      variables: variableKeys('dynamic_name'),
      foreach: { item: true },
    });
  });
});

describe('analyzeConditionString', () => {
  it('reads a Liquid step reference and a bare KQL field', () => {
    expect(analyzeConditionString('{{ steps.producer.output }} == "ok"')).toEqual(
      expected(outputSteps('producer'))
    );
    expect(analyzeConditionString('steps.producer.output.status: "done"')).toEqual(
      expected(outputSteps('producer'))
    );
  });

  it('records a variables read', () => {
    expect(analyzeConditionString('{{ variables.connector_id }} == "abc"')).toEqual(
      expected({}, { variables: variableKeys('connector_id') })
    );
  });

  it('records a foreach item read', () => {
    expect(analyzeConditionString('{{ foreach.item }} == "a"')).toEqual(
      expected({}, { foreach: { item: true } })
    );
  });

  it('records input and output separately, and both when one step reads each', () => {
    expect(analyzeConditionString('{{ steps.producer.input.message }}')).toEqual(
      expected({ producer: { input: true, output: false, error: false } })
    );
    expect(
      analyzeConditionString('{{ steps.producer.input.message }} == {{ steps.producer.output.id }}')
    ).toEqual(expected({ producer: { input: true, output: true, error: false } }));
  });

  it('records steps.<id>.item and steps.<id>.items on the named loop, not the closest one', () => {
    expect(analyzeConditionString('{{ steps.outer.item }}')).toEqual(
      expected(
        { outer: { input: false, output: false, error: false } },
        { foreach: { itemSteps: new Set(['outer']) } }
      )
    );
    expect(analyzeConditionString('{{ steps.outer.items }}')).toEqual(
      expected(
        { outer: { input: false, output: false, error: false } },
        { foreach: { itemsSteps: new Set(['outer']) } }
      )
    );
  });

  it('records steps.__proto__ on the map and leaves Object.prototype alone', () => {
    expect(analyzeConditionString('{{ steps.__proto__.output }}')).toEqual(
      expected(outputSteps('__proto__'))
    );
    expect(Object.prototype).not.toHaveProperty('input');
    expect(Object.prototype).not.toHaveProperty('output');
  });

  it('records while.iteration, a workflow field, and an open inputs record', () => {
    expect(analyzeConditionString('{{ while.iteration }}')).toEqual(
      expected({}, { while: { iteration: true } })
    );
    expect(analyzeConditionString('{{ workflow.spaceId }}')).toEqual(
      expected({}, { workflow: { spaceId: true } })
    );
    expect(analyzeConditionString('{{ inputs.rule_name }}')).toEqual(
      expected({}, { inputs: true })
    );
  });

  it('records a nested execution usage field', () => {
    const execution = blankContext().execution;
    execution.usage.inputTokens = true;
    expect(analyzeConditionString('{{ execution.usage.inputTokens }}')).toEqual(
      expected({}, { execution })
    );
  });
});
