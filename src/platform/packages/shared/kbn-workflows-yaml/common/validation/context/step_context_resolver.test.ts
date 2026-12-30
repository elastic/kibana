/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { WorkflowYaml } from '@kbn/workflows';
import { getSchemaAtPath } from '@kbn/workflows/common/utils/zod';
import { WorkflowGraph } from '@kbn/workflows/graph';
import { z } from '@kbn/zod/v4';
import { createMockWorkflowContextRegistry } from './registry.mock';
import { createStepContextResolver } from './step_context_resolver';

const definition: WorkflowYaml = {
  version: '1',
  name: 'test-workflow',
  enabled: true,
  triggers: [{ type: 'manual' }],
  steps: [
    { name: 'source', type: 'console', with: { message: 'hello' } },
    { name: 'second', type: 'console', with: { message: '{{ steps.source.output }}' } },
    { name: 'third', type: 'console', with: { message: '{{ steps.source.output }}' } },
  ],
};

describe('createStepContextResolver', () => {
  it('shares predecessor entries and traverses each resolved step only once within a run', () => {
    const registry = createMockWorkflowContextRegistry();
    const graph = WorkflowGraph.fromWorkflowDefinition(definition);
    const getAllPredecessors = jest.spyOn(graph, 'getAllPredecessors');
    const resolver = createStepContextResolver(registry, definition, graph);
    const second = resolver.forStep('second');
    const third = resolver.forStep('third');

    expect(getSchemaAtPath(second, 'steps.source').schema).not.toBeNull();
    expect(getSchemaAtPath(second, 'steps.source').schema).toBe(
      getSchemaAtPath(third, 'steps.source').schema
    );
    expect(resolver.forStep('second')).toBe(second);
    expect(resolver.forStep('third')).toBe(third);
    expect(getAllPredecessors).toHaveBeenCalledTimes(2);
  });

  it('rebuilds entry schemas for a new run using the same graph and registry', () => {
    let outputSchema: z.ZodType = z.string();
    const registry = createMockWorkflowContextRegistry({
      getStepOutput: () => ({ outputSchema }),
    });
    const graph = WorkflowGraph.fromWorkflowDefinition(definition);
    const firstRun = createStepContextResolver(registry, definition, graph);
    const firstContext = firstRun.forStep('second');

    expect(getSchemaAtPath(firstContext, 'steps.source.output').schema).toBeInstanceOf(z.ZodString);

    outputSchema = z.number();
    const secondRun = createStepContextResolver(registry, definition, graph);
    const secondContext = secondRun.forStep('second');

    expect(getSchemaAtPath(secondContext, 'steps.source').schema).not.toBe(
      getSchemaAtPath(firstContext, 'steps.source').schema
    );
    expect(getSchemaAtPath(secondContext, 'steps.source.output').schema).toBeInstanceOf(
      z.ZodNumber
    );
  });

  describe('forWorkflowEnd', () => {
    const loopDefinition: WorkflowYaml = {
      version: '1',
      name: 'test-workflow',
      enabled: true,
      triggers: [{ type: 'manual' }],
      steps: [
        { name: 'source', type: 'console', with: { message: 'hello' } },
        {
          name: 'loop',
          type: 'foreach',
          foreach: '{{ steps.source.output }}',
          steps: [{ name: 'inner', type: 'console' }],
        },
        { name: 'last', type: 'console', with: { message: 'bye' } },
      ],
    };

    it('has the entry of every step, the last one included', () => {
      const registry = createMockWorkflowContextRegistry({
        getStepOutput: () => ({ outputSchema: z.string() }),
      });
      const graph = WorkflowGraph.fromWorkflowDefinition(loopDefinition);
      const context = createStepContextResolver(registry, loopDefinition, graph).forWorkflowEnd();

      ['source', 'inner', 'last'].forEach((name) => {
        expect(getSchemaAtPath(context, `steps.${name}.output`).schema).toBeInstanceOf(z.ZodString);
      });
    });

    it('types a foreach step as the loop state, which has no output', () => {
      const registry = createMockWorkflowContextRegistry();
      const graph = WorkflowGraph.fromWorkflowDefinition(loopDefinition);
      const context = createStepContextResolver(registry, loopDefinition, graph).forWorkflowEnd();

      expect(getSchemaAtPath(context, 'steps.loop.items').schema).not.toBeNull();
      expect(getSchemaAtPath(context, 'steps.loop.output').schema).toBeNull();
    });

    describe('a step wrapped by a timeout or an on-failure policy', () => {
      const withWrapper = (wrapperOf: (stepName: string) => object): WorkflowYaml =>
        ({
          ...loopDefinition,
          steps: [
            { name: 'source', type: 'console', with: { message: 'hello' }, ...wrapperOf('source') },
            {
              name: 'loop',
              type: 'foreach',
              foreach: '{{ steps.source.output }}',
              ...wrapperOf('loop'),
              steps: [{ name: 'inner', type: 'console' }],
            },
            { name: 'last', type: 'console', with: { message: 'bye' } },
          ],
        }) as unknown as WorkflowYaml;

      it.each([
        ['a timeout', () => ({ timeout: '10s' })],
        ['a retry', () => ({ 'on-failure': { retry: { 'max-attempts': 2 } } })],
        ['continue', () => ({ 'on-failure': { continue: true } })],
        [
          'a fallback',
          (stepName: string) => ({
            'on-failure': { fallback: [{ name: `recover_${stepName}`, type: 'console' }] },
          }),
        ],
      ])('is typed as its own step, with %s', (_name, wrapperOf) => {
        const wrapped = withWrapper(wrapperOf);
        const registry = createMockWorkflowContextRegistry({
          getStepOutput: () => ({ outputSchema: z.string() }),
        });
        const graph = WorkflowGraph.fromWorkflowDefinition(wrapped);
        const context = createStepContextResolver(registry, wrapped, graph).forWorkflowEnd();

        expect(getSchemaAtPath(context, 'steps.source.output').schema).toBeInstanceOf(z.ZodString);
        expect(getSchemaAtPath(context, 'steps.loop.items').schema).not.toBeNull();
        expect(getSchemaAtPath(context, 'steps.loop.output').schema).toBeNull();
      });
    });

    describe('variables set by data.set steps', () => {
      const withDataSet: WorkflowYaml = {
        ...loopDefinition,
        steps: [
          { name: 'source', type: 'console', with: { message: 'hello' } },
          { name: 'set_early', type: 'data.set', with: { count: 1 } },
          { name: 'middle', type: 'console', with: { message: 'bye' } },
          { name: 'set_last', type: 'data.set', with: { label: 'done', count: 'two' } },
        ],
      };

      it('has the variables of every data.set step, the last one included', () => {
        const registry = createMockWorkflowContextRegistry();
        const graph = WorkflowGraph.fromWorkflowDefinition(withDataSet);
        const context = createStepContextResolver(registry, withDataSet, graph).forWorkflowEnd();

        expect(getSchemaAtPath(context, 'variables.label').schema).toBeInstanceOf(z.ZodString);
        expect(getSchemaAtPath(context, 'variables.count').schema).not.toBeNull();
      });

      it('lets a later data.set step override an earlier one', () => {
        const registry = createMockWorkflowContextRegistry();
        const graph = WorkflowGraph.fromWorkflowDefinition(withDataSet);
        const context = createStepContextResolver(registry, withDataSet, graph).forWorkflowEnd();

        expect(getSchemaAtPath(context, 'variables.count').schema).toBeInstanceOf(z.ZodString);
      });

      it('has no variables when no step sets one', () => {
        const registry = createMockWorkflowContextRegistry();
        const graph = WorkflowGraph.fromWorkflowDefinition(loopDefinition);
        const context = createStepContextResolver(registry, loopDefinition, graph).forWorkflowEnd();

        expect(getSchemaAtPath(context, 'variables.anything').schema).toBeNull();
      });
    });

    it('returns the same context each time and the base context when there are no steps', () => {
      const registry = createMockWorkflowContextRegistry();
      const graph = WorkflowGraph.fromWorkflowDefinition(loopDefinition);
      const resolver = createStepContextResolver(registry, loopDefinition, graph);
      expect(resolver.forWorkflowEnd()).toBe(resolver.forWorkflowEnd());

      const empty: WorkflowYaml = { ...loopDefinition, steps: [] };
      const emptyResolver = createStepContextResolver(
        registry,
        empty,
        WorkflowGraph.fromWorkflowDefinition(empty)
      );
      expect(emptyResolver.forWorkflowEnd()).toBe(emptyResolver.baseSchema);
    });
  });
});
