/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import type { DependencyGraph, DependencyGraphEdge } from '../../../common/dependency_map';
import type { DetectionCaseBuilder } from '../../lib/triager_case/detection_case_builder';
import {
  attachmentsOf,
  detectionBatchData,
  detectionCaseData,
} from '../../test_utils/triager_case';
import { createLookupServiceTopologyTool, readDependenciesInputSchema } from './tool';

const request = {} as KibanaRequest;

const edge = (
  source: string,
  target: string,
  direction: DependencyGraphEdge['direction'] = 'downstream'
): DependencyGraphEdge => ({
  source,
  target,
  kind: 'calls',
  corroborated: true,
  observed_at: 1,
  direction,
});

const graph = (overrides: Partial<DependencyGraph> = {}): DependencyGraph => ({
  root: 'checkout',
  edges: [edge('checkout', 'payment')],
  coverage: 'complete',
  in_topology: true,
  ...overrides,
});

const setup = ({
  graphs = {},
  batch = detectionBatchData(),
}: { graphs?: Record<string, DependencyGraph>; batch?: unknown } = {}) => {
  const neighborhoodOf = jest.fn(
    async ({ service }: { service: string }) => graphs[service] ?? graph()
  );
  const builder = { neighborhoodOf } as unknown as DetectionCaseBuilder;
  const tool = createLookupServiceTopologyTool({ getBuilder: () => builder });
  const read = async (input: { names: string[]; source_id?: string; depth?: number }) => {
    const output = await tool.handler(
      readDependenciesInputSchema.parse({ source_id: 'source-1', ...input }),
      {
        attachments: attachmentsOf(batch),
        request,
        spaceId: 'space-1',
      } as unknown as ToolHandlerContext
    );
    return 'results' in output ? output.results[0].data : undefined;
  };
  return { read, neighborhoodOf };
};

describe('lookup_service_topology', () => {
  it("reads a name's own edges in the source, as the caller, in the caller's space", async () => {
    const { read, neighborhoodOf } = setup();

    expect(await read({ names: [' checkout '] })).toEqual({
      status: 'read',
      source_id: 'source-1',
      coverage: 'complete',
      names: [{ name: 'checkout', in_topology: true }],
      edges: [{ from: 'checkout', to: 'payment', kind: 'calls' }],
      omitted_edges: 0,
    });
    expect(neighborhoodOf).toHaveBeenCalledWith({
      request,
      spaceId: 'space-1',
      sourceId: 'source-1',
      service: 'checkout',
      depth: 1,
    });
  });

  it('answers several names in one result, each shared edge once', async () => {
    const { read, neighborhoodOf } = setup({
      graphs: {
        checkout: graph({ edges: [edge('checkout', 'payment'), edge('checkout', 'cart')] }),
        payment: graph({ edges: [edge('checkout', 'payment', 'upstream')] }),
        unmapped: graph({ edges: [], in_topology: false }),
      },
    });

    expect(await read({ names: ['checkout', 'payment', 'unmapped', 'checkout'] })).toMatchObject({
      names: [
        { name: 'checkout', in_topology: true },
        { name: 'payment', in_topology: true },
        { name: 'unmapped', in_topology: false },
      ],
      edges: [
        { from: 'checkout', to: 'payment' },
        { from: 'checkout', to: 'cart' },
      ],
    });
    expect(neighborhoodOf).toHaveBeenCalledTimes(3);
  });

  it('follows more hops only when asked, up to the limit of the map', async () => {
    const { read, neighborhoodOf } = setup();

    await read({ names: ['checkout'], depth: 3 });

    expect(neighborhoodOf).toHaveBeenCalledWith(expect.objectContaining({ depth: 3 }));
    expect(
      readDependenciesInputSchema.safeParse({ source_id: 's', names: ['a'], depth: 6 }).success
    ).toBe(false);
  });

  it('keeps the nearest edges of every name when the result is cut, and counts the rest', async () => {
    const far = 'x'.repeat(1_600);
    const { read } = setup({
      graphs: {
        a: graph({ edges: [edge('a', 'near-a'), edge('a', `${far}1`)], omitted_edges: 7 }),
        b: graph({ edges: [edge('b', 'near-b'), edge('b', `${far}2`)] }),
      },
    });

    const result = await read({ names: ['a', 'b'] });

    expect(result).toMatchObject({
      edges: [{ to: 'near-a' }, { to: 'near-b' }, { to: `${far}1` }],
      omitted_edges: 8,
    });
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(3_000);
  });

  it('claims no more than the weakest read, with in_topology null when the map cannot say', async () => {
    const { read } = setup({
      graphs: {
        payment: graph({ edges: [], coverage: 'unavailable', in_topology: undefined }),
      },
    });

    expect(await read({ names: ['checkout', 'payment'] })).toMatchObject({
      coverage: 'unavailable',
      names: [{ in_topology: true }, { in_topology: null }],
    });
  });

  it.each([
    ['a conversation with no detection case', null],
    ['a source no attached case names', detectionBatchData()],
  ])('refuses %s, without reading the map', async (_name, batch) => {
    const { read, neighborhoodOf } = setup({ batch });

    expect(await read({ names: ['checkout'], source_id: 'source-9' })).toEqual({
      status: 'unknown_source',
      source_id: 'source-9',
    });
    expect(neighborhoodOf).not.toHaveBeenCalled();
  });

  it('reads the map of the source it names in a batch over several', async () => {
    const { read, neighborhoodOf } = setup({
      batch: detectionBatchData([
        detectionCaseData({ detection_id: 'detection-1', source_id: 'source-1' }),
        detectionCaseData({ detection_id: 'detection-2', source_id: 'source-2' }),
      ]),
    });

    await read({ names: ['checkout'], source_id: 'source-2' });

    expect(neighborhoodOf).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'source-2' }));
  });
});
