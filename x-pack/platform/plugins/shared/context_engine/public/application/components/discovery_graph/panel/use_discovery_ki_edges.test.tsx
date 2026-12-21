/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import type { KiConnection } from '../../../../../common/http_api/knowledge_indicators';
import { packKiLayout, packTypeLayout } from '../graph/layout/pack_layout';
import { getNodeId } from '../helpers';
import { useDiscoveryKiEdges } from './use_discovery_ki_edges';

interface UseKiConnectionsArgs {
  aiIndexId: string;
  kiId: string;
  index: string;
  enabled?: boolean;
}

interface UseKiConnectionsResult {
  connections: KiConnection[] | undefined;
  error: Error | undefined;
  isTruncated: boolean;
}

const mockUseKiConnections = jest.fn<UseKiConnectionsResult, [UseKiConnectionsArgs]>(() => ({
  connections: undefined,
  error: undefined,
  isTruncated: false,
}));

jest.mock('../../../hooks/use_ki_connections', () => ({
  useKiConnections: (args: UseKiConnectionsArgs) => mockUseKiConnections(args),
}));

const layout = packTypeLayout([{ type: `${FACT_TYPE_PREFIX}query`, count: 4 }]);
const factTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factType = layout.byId.get(factTypeId);

if (factType === undefined || factType.level !== 'type') {
  throw new Error('fixture layout incomplete');
}

const factKis = packKiLayout(factType, [
  { id: 'source', index: 'idx', status: 'active' },
  { id: 'drawn-target', index: 'idx', status: 'active' },
]);
const sourceKi = factKis.find(({ ki }) => ki.id === 'source');
const drawnTargetKi = factKis.find(({ ki }) => ki.id === 'drawn-target');

if (sourceKi === undefined || drawnTargetKi === undefined) {
  throw new Error('fixture KIs incomplete');
}

const connectionToDrawnTarget: KiConnection = {
  relationship: { id: 'rel-1', index: 'rel-idx' },
  relation: 'relates_to',
  direction: 'outgoing',
  ki: { id: 'drawn-target', index: 'idx', type: `${FACT_TYPE_PREFIX}query` },
};

describe('useDiscoveryKiEdges', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('returns an empty list when nothing is selected', () => {
    mockUseKiConnections.mockReturnValue({
      connections: undefined,
      error: undefined,
      isTruncated: false,
    });

    const { result } = renderHook(() =>
      useDiscoveryKiEdges({
        aiIndexId: 'sample-ki',
        layout,
        kiNodes: factKis,
        focus: factTypeId,
        selectedKi: undefined,
      })
    );

    expect(result.current.edges).toEqual([]);
    expect(result.current.notices).toEqual([]);
    expect(result.current.isTruncated).toBe(false);
    expect(mockUseKiConnections).toHaveBeenCalledWith({
      aiIndexId: 'sample-ki',
      kiId: '',
      index: '',
      enabled: false,
    });
  });

  it('returns one edge when the selected KI has a connection to a drawn KI', () => {
    mockUseKiConnections.mockReturnValue({
      connections: [connectionToDrawnTarget],
      error: undefined,
      isTruncated: false,
    });

    const { result } = renderHook(() =>
      useDiscoveryKiEdges({
        aiIndexId: 'sample-ki',
        layout,
        kiNodes: factKis,
        focus: factTypeId,
        selectedKi: sourceKi,
      })
    );

    expect(result.current.edges).toHaveLength(1);
    expect(result.current.edges[0]?.targetId).toBe(drawnTargetKi.id);
    expect(result.current.notices).toEqual([]);
    expect(mockUseKiConnections).toHaveBeenCalledWith({
      aiIndexId: 'sample-ki',
      kiId: 'source',
      index: 'idx',
      enabled: true,
    });
  });

  it('returns an empty list while connections are still loading', () => {
    mockUseKiConnections.mockReturnValue({
      connections: undefined,
      error: undefined,
      isTruncated: false,
    });

    const { result } = renderHook(() =>
      useDiscoveryKiEdges({
        aiIndexId: 'sample-ki',
        layout,
        kiNodes: factKis,
        focus: factTypeId,
        selectedKi: sourceKi,
      })
    );

    expect(result.current.edges).toEqual([]);
    expect(result.current.notices).toEqual([]);
    expect(result.current.isTruncated).toBe(false);
  });

  it('returns a danger notice when connections fail to load for the selected KI', () => {
    mockUseKiConnections.mockReturnValue({
      connections: undefined,
      error: new Error('boom'),
      isTruncated: false,
    });

    const { result } = renderHook(() =>
      useDiscoveryKiEdges({
        aiIndexId: 'sample-ki',
        layout,
        kiNodes: factKis,
        focus: factTypeId,
        selectedKi: sourceKi,
      })
    );

    expect(result.current.edges).toEqual([]);
    expect(result.current.notices).toEqual([
      expect.objectContaining({
        id: 'kiConnectionsError',
        severity: 'danger',
        body: 'boom',
      }),
    ]);
  });

  it('passes through isTruncated from useKiConnections', () => {
    mockUseKiConnections.mockReturnValue({
      connections: [connectionToDrawnTarget],
      error: undefined,
      isTruncated: true,
    });

    const { result } = renderHook(() =>
      useDiscoveryKiEdges({
        aiIndexId: 'sample-ki',
        layout,
        kiNodes: factKis,
        focus: factTypeId,
        selectedKi: sourceKi,
      })
    );

    expect(result.current.isTruncated).toBe(true);
  });
});
