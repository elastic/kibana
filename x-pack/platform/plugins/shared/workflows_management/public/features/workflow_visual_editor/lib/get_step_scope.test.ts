/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowYaml } from '@kbn/workflows';
import { unwrapSchema } from '@kbn/workflows/common/utils/zod';
import { WorkflowGraph } from '@kbn/workflows/graph';
import type { WorkflowContextRegistry } from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import { getStepScope, getWorkflowEndScope } from './get_step_scope';

const registry: WorkflowContextRegistry = {
  getStepOutput: () => undefined,
  getConnector: () => undefined,
  getTriggerDefinition: () => undefined,
};

const consoleStep = (name: string) => ({ name, type: 'console', with: { message: 'x' } });

const scopeOf = (steps: unknown[], stepName: string) => {
  const definition = {
    version: '1',
    name: 'w',
    enabled: true,
    triggers: [{ type: 'alert' }],
    steps,
  } as unknown as WorkflowYaml;
  return (
    getStepScope({
      registry,
      definition,
      graph: WorkflowGraph.fromWorkflowDefinition(definition),
      stepName,
    }).schemas ?? {}
  );
};

describe('getStepScope', () => {
  const loop = [
    consoleStep('before'),
    {
      name: 'loop',
      type: 'foreach',
      foreach: '{{event.alerts | json}}',
      steps: [consoleStep('inner')],
    },
    consoleStep('after'),
  ];

  it('gives a step inside a foreach the foreach scope', () => {
    expect(Object.keys(scopeOf(loop, 'inner'))).toEqual(['foreach']);
  });

  it('gives steps outside any loop nothing', () => {
    expect(scopeOf(loop, 'before')).toEqual({});
    expect(scopeOf(loop, 'after')).toEqual({});
  });

  it('gives nothing for a step that is not in the workflow', () => {
    expect(scopeOf(loop, 'missing')).toEqual({});
  });

  it('gives a step inside a while the while scope', () => {
    const steps = [
      {
        name: 'repeat',
        type: 'while',
        condition: 'true',
        steps: [consoleStep('inner')],
      },
    ];
    expect(Object.keys(scopeOf(steps, 'inner'))).toEqual(['while']);
  });

  it('offers variables only after a Set Variables step', () => {
    const steps = [
      consoleStep('first'),
      { name: 'set', type: 'data.set', with: { count: 1 } },
      consoleStep('last'),
    ];
    expect(scopeOf(steps, 'first')).toEqual({});
    expect(Object.keys(scopeOf(steps, 'last'))).toEqual(['variables']);
  });

  it('gives Map Collection its item and index', () => {
    const steps = [
      {
        name: 'mapper',
        type: 'data.map',
        items: [{ id: 'a' }],
        with: { fields: { id: '{{ item.id }}' } },
      },
    ];
    expect(Object.keys(scopeOf(steps, 'mapper')).sort()).toEqual(['index', 'item']);
  });

  describe('the steps and inputs it can read', () => {
    const definition = {
      version: '1',
      name: 'w',
      enabled: true,
      triggers: [{ type: 'manual' }],
      inputs: [{ name: 'request', type: 'string' }],
      steps: loop,
    } as unknown as WorkflowYaml;
    const graph = WorkflowGraph.fromWorkflowDefinition(definition);

    it('has the steps before the step, by name', () => {
      const { steps } = getStepScope({ registry, definition, graph, stepName: 'after' });

      expect(Object.keys(steps ?? {})).toEqual(['before', 'loop', 'inner']);
      expect(
        Object.keys(getStepScope({ registry, definition, graph, stepName: 'before' }).steps ?? {})
      ).toEqual([]);
    });

    it('has the workflow inputs', () => {
      expect(getStepScope({ registry, definition, graph, stepName: 'after' }).inputs).toBeDefined();
    });

    it('has every step once the run is over', () => {
      const { steps } = getWorkflowEndScope({ registry, definition, graph });

      expect(Object.keys(steps ?? {})).toEqual(['before', 'loop', 'inner', 'after']);
    });

    it('has the variables of every data.set step once the run is over, the last step included', () => {
      const withVariables = {
        ...definition,
        steps: [
          consoleStep('before'),
          { name: 'set_first', type: 'data.set', with: { total: 1 } },
          { name: 'set_last', type: 'data.set', with: { label: 'done' } },
        ],
      } as unknown as WorkflowYaml;
      const { schemas } = getWorkflowEndScope({
        registry,
        definition: withVariables,
        graph: WorkflowGraph.fromWorkflowDefinition(withVariables),
      });

      const variables = unwrapSchema(schemas?.variables as z.ZodType) as z.ZodObject;

      expect(Object.keys(variables.shape)).toEqual(['total', 'label']);
    });

    it('has no variables when no step sets one', () => {
      expect(getWorkflowEndScope({ registry, definition, graph }).schemas).not.toHaveProperty(
        'variables'
      );
    });
  });
});
