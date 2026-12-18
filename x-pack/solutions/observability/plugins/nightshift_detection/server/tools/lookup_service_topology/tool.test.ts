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
import { attachmentsOf, detectionCaseData } from '../../test_utils/triager_case';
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
  caseData = detectionCaseData(),
}: { result?: DependencyGraph; caseData?: unknown } = {}) => {
  const neighborhoodOf = jest.fn().mockResolvedValue(result ?? graph());
  const builder = { neighborhoodOf } as unknown as DetectionCaseBuilder;
  const tool = createLookupServiceTopologyTool({ getBuilder: () => builder });
  const read = async (name: string) => {
    const output = await tool.handler({ name }, {
      attachments: attachmentsOf(caseData),
      request,
      spaceId: 'space-1',
    } as unknown as ToolHandlerContext);
    return 'results' in output ? output.results[0].data : undefined;
  };
  return { read, neighborhoodOf };
};

describe('lookup_service_topology', () => {
  it("reads the name's neighborhood in the case's source, as the caller, in the caller's space", async () => {
    const { read, neighborhoodOf } = setup();

    expect(await read(' checkout ')).toEqual({
      status: 'read',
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

  it('reports the edges cut at the limit', async () => {
    const { read } = setup({ result: graph({ omitted_edges: 7 }) });

    expect(await read('checkout')).toMatchObject({ omitted_edges: 7 });
  });

  it('returns in_topology null, not false, when the map cannot say', async () => {
    const { read } = setup({
      result: graph({ edges: [], coverage: 'unavailable', in_topology: undefined }),
    });

    expect(await read('checkout')).toMatchObject({ in_topology: null, coverage: 'unavailable' });
  });

  it('returns no_case, without reading the map, for a conversation with no detection case', async () => {
    const { read, neighborhoodOf } = setup({ caseData: null });

    expect(await read('checkout')).toEqual({ status: 'no_case' });
    expect(neighborhoodOf).not.toHaveBeenCalled();
  });
});
