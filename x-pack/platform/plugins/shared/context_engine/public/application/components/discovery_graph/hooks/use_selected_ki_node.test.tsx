/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import type { KiListItem } from '../../../../../common/http_api/knowledge_indicators';
import { getNodeId } from '../helpers';
import { packKiLayout, packTypeLayout } from '../graph/layout/pack_layout';
import { useSelectedKiNode } from './use_selected_ki_node';

const layout = packTypeLayout([{ type: `${FACT_TYPE_PREFIX}query`, count: 4 }]);
const factTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factType = layout.byId.get(factTypeId);

if (factType === undefined || factType.level !== 'type') {
  throw new Error('expected fact type in layout fixture');
}

const activeKi = (id: string): KiListItem => ({ id, index: 'idx', status: 'active' });
const kiNodes = packKiLayout(factType, [activeKi('ki-a'), activeKi('ki-b')]);
const firstKiId = kiNodes[0]?.id;
const secondKiId = kiNodes[1]?.id;

if (firstKiId === undefined || secondKiId === undefined) {
  throw new Error('expected two KIs in fixture');
}

describe('useSelectedKiNode', () => {
  it('resolves selectedKi when the id is in kiNodes', () => {
    const { result } = renderHook(() => useSelectedKiNode(kiNodes, false));

    act(() => {
      result.current.selectKi(firstKiId);
    });

    expect(result.current.selectedKi?.id).toBe(firstKiId);
  });

  it('keeps selection while ki list is pending until nodes load', () => {
    const { result, rerender } = renderHook(
      ({ nodes, pending }) => useSelectedKiNode(nodes, pending),
      {
        initialProps: { nodes: kiNodes, pending: false },
      }
    );

    act(() => {
      result.current.selectKi(secondKiId);
    });

    act(() => {
      rerender({ nodes: [], pending: true });
    });

    expect(result.current.selectedKi).toBeUndefined();

    act(() => {
      rerender({ nodes: kiNodes, pending: false });
    });

    expect(result.current.selectedKi?.id).toBe(secondKiId);
  });

  it('drops selection when not pending and the node is missing from kiNodes', () => {
    const { result, rerender } = renderHook(
      ({ nodes, pending }) => useSelectedKiNode(nodes, pending),
      {
        initialProps: { nodes: kiNodes, pending: false },
      }
    );

    act(() => {
      result.current.selectKi(firstKiId);
    });

    act(() => {
      rerender({ nodes: [], pending: false });
    });

    expect(result.current.selectedKi).toBeUndefined();
  });

  it('clears selection when deselectKi is called', () => {
    const { result } = renderHook(() => useSelectedKiNode(kiNodes, false));

    act(() => {
      result.current.selectKi(firstKiId);
    });

    expect(result.current.selectedKi?.id).toBe(firstKiId);

    act(() => {
      result.current.deselectKi();
    });

    expect(result.current.selectedKi).toBeUndefined();
  });

  it('replaces selection when selectKi is called again', () => {
    const { result } = renderHook(() => useSelectedKiNode(kiNodes, false));

    act(() => {
      result.current.selectKi(firstKiId);
    });
    act(() => {
      result.current.selectKi(secondKiId);
    });

    expect(result.current.selectedKi?.id).toBe(secondKiId);
  });
});
