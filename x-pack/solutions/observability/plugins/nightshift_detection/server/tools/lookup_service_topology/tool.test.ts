/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import type { DependencyGraph } from '../../../common/dependency_map';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';
import {
  attachmentsOf,
  detectionBatchData,
  detectionCaseData,
} from '../../test_utils/triager_case';
import { createLookupServiceTopologyTool } from './tool';

const request = {} as KibanaRequest;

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
  batch = detectionBatchData(),
}: { result?: DependencyGraph; batch?: unknown } = {}) => {
  const neighborhoodOf = jest.fn().mockResolvedValue(result ?? graph());
  const builder = { neighborhoodOf } as unknown as DetectionCaseBuilder;
  const tool = createLookupServiceTopologyTool({ getBuilder: () => builder });
  const read = async (name: string, detectionId?: string) => {
    const output = await tool.handler(
      { name, ...(detectionId ? { detection_id: detectionId } : {}) },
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
  it("reads the name's neighborhood in the case's source, as the caller, in the caller's space", async () => {
    const { read, neighborhoodOf } = setup();

    expect(await read(' checkout ')).toEqual({
      status: 'read',
      detection_id: 'detection-1',
      in_topology: true,
      coverage: 'complete',
      edges: [{ from: 'checkout', to: 'payment', kind: 'calls', direction: 'downstream' }],
      omitted_edges: 0,
    });
    expect(neighborhoodOf).toHaveBeenCalledWith({
      request,
      spaceId: 'space-1',
      sourceId: 'source-1',
      service: 'checkout',
      depth: 5,
    });
  });

  it('counts both map omissions and edges that cannot fit the result budget', async () => {
    const [edge] = graph().edges;
    const edges = [edge, { ...edge, target: 'x'.repeat(3000) }];
    const { read } = setup({ result: graph({ edges, omitted_edges: 7 }) });

    expect(await read('checkout')).toMatchObject({ edges: [{ to: 'payment' }], omitted_edges: 8 });
  });

  it('returns in_topology null, not false, when the map cannot say', async () => {
    const { read } = setup({
      result: graph({ edges: [], coverage: 'unavailable', in_topology: undefined }),
    });

    expect(await read('checkout')).toMatchObject({ in_topology: null, coverage: 'unavailable' });
  });

  it('returns no_case, without reading the map, for a conversation with no detection case', async () => {
    const { read, neighborhoodOf } = setup({ batch: null });

    expect(await read('checkout')).toEqual({ status: 'no_case' });
    expect(neighborhoodOf).not.toHaveBeenCalled();
  });

  describe('in a batch of several cases', () => {
    const batch = detectionBatchData([
      detectionCaseData({ detection_id: 'detection-1', source_id: 'source-1' }),
      detectionCaseData({ detection_id: 'detection-2', source_id: 'source-2' }),
    ]);

    it.each([
      ['no detection_id', undefined],
      ['a detection_id outside the batch', 'detection-9'],
    ])('returns no_case, without reading the map, for %s', async (_name, detectionId) => {
      const { read, neighborhoodOf } = setup({ batch });

      expect(await read('checkout', detectionId)).toEqual({ status: 'no_case' });
      expect(neighborhoodOf).not.toHaveBeenCalled();
    });

    it('reads the map of the source of the case the detection_id names, and says which case it read', async () => {
      const { read, neighborhoodOf } = setup({ batch });

      expect(await read('checkout', 'detection-2')).toMatchObject({
        status: 'read',
        detection_id: 'detection-2',
      });
      expect(neighborhoodOf).toHaveBeenCalledWith(
        expect.objectContaining({ sourceId: 'source-2' })
      );
    });
  });
});
