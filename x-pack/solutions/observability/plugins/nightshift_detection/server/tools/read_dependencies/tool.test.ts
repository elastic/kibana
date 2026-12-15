/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import type { DependencyGraph, IDependencyMap } from '../../../common/dependency_map';
import { CaseRunRegistry } from '../../agents/detection_triager/case_run_registry';
import { EXECUTION_ID, caseRunState, runContextOf } from '../../test_utils/triager_case';
import {
  READ_DEPENDENCIES_MAX_NAME_LENGTH,
  createReadDependenciesTool,
  readDependenciesInputSchema,
} from './tool';

const graph = (overrides: Partial<DependencyGraph> = {}): DependencyGraph => ({
  root: 'checkout',
  edges: [
    {
      source: 'checkout',
      target: 'payment',
      kind: 'calls',
      corroborated: true,
      observed_at: 1,
      direction: 'downstream',
    },
  ],
  coverage: 'complete',
  in_topology: true,
  ...overrides,
});

const setup = ({
  result,
  withMap = true,
}: { result?: DependencyGraph; withMap?: boolean } = {}) => {
  const neighborhoodOf = jest.fn().mockResolvedValue(result ?? graph());
  const dependencyMap = { neighborhoodOf, edgesOf: jest.fn() } as unknown as IDependencyMap;
  const registry = new CaseRunRegistry();
  const state = caseRunState(withMap ? { dependencyMap } : {});
  registry.register(EXECUTION_ID, state);
  const tool = createReadDependenciesTool({ registry });
  const read = async (name: string) => {
    const output = await tool.handler({ name }, {
      runContext: runContextOf(),
    } as unknown as ToolHandlerContext);
    return 'results' in output ? output.results[0].data : undefined;
  };
  return { state, read, neighborhoodOf };
};

describe('read_dependencies', () => {
  it('returns the edges, coverage and in_topology of a name, and records the lookup', async () => {
    const { read, state, neighborhoodOf } = setup();

    expect(await read(' checkout ')).toEqual({
      status: 'read',
      in_topology: true,
      coverage: 'complete',
      edges: [{ from: 'checkout', to: 'payment', kind: 'calls', direction: 'downstream' }],
      omitted_edges: 0,
    });
    expect(neighborhoodOf).toHaveBeenCalledWith({
      service: 'checkout',
      sourceId: 'source-1',
      depth: 5,
    });
    expect(state.dependencyLookups).toEqual({ checkout: true });
  });

  it('reports the edges cut at the limit', async () => {
    const { read } = setup({ result: graph({ omitted_edges: 7 }) });

    expect(await read('checkout')).toMatchObject({ omitted_edges: 7 });
  });

  it('returns an empty result with in_topology false for a name that matches nothing', async () => {
    const { read, state } = setup({ result: graph({ edges: [], in_topology: false }) });

    expect(await read('nowhere')).toMatchObject({ in_topology: false, edges: [] });
    expect(state.dependencyLookups).toEqual({ nowhere: false });
  });

  it('returns in_topology null, not false, when the map cannot say', async () => {
    const { read, state } = setup({
      result: graph({ edges: [], coverage: 'unavailable', in_topology: undefined }),
    });

    expect(await read('checkout')).toMatchObject({ in_topology: null, coverage: 'unavailable' });
    expect(state.dependencyLookups).toEqual({ checkout: null });
  });

  it('returns not read when the run has no map', async () => {
    const { read } = setup({ withMap: false });

    expect(await read('checkout')).toMatchObject({
      status: 'read',
      in_topology: null,
      coverage: 'unavailable',
      edges: [],
    });
  });

  it('returns capped after the per-case tool call cap', async () => {
    const { read, state } = setup();
    state.toolCallsLeft = 0;

    expect(await read('checkout')).toEqual({ status: 'capped', cap: 'case_tool_calls' });
  });

  it('rejects a name over its bound', () => {
    expect(readDependenciesInputSchema.safeParse({ name: 'checkout' }).success).toBe(true);
    expect(
      readDependenciesInputSchema.safeParse({
        name: 'x'.repeat(READ_DEPENDENCIES_MAX_NAME_LENGTH + 1),
      }).success
    ).toBe(false);
  });
});
