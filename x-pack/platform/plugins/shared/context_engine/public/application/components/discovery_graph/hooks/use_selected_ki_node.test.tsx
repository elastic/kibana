/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { createMemoryHistory, type MemoryHistory } from 'history';
import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import type { KiListItem } from '../../../../../common/http_api/knowledge_indicators';
import { getNodeId } from '../helpers';
import { packKiLayout, packTypeLayout } from '../graph/layout/pack_layout';
import type { KiNode } from '../types';
import { useSelectedKiNode } from './use_selected_ki_node';

const AI_INDEX_ID = 'test-ai';

const graphDocPath = (kiId: string): string =>
  `/ai_index/${AI_INDEX_ID}/knowledge_documents?doc=${encodeURIComponent(kiId)}&mode=graph`;

const layout = packTypeLayout([{ type: `${FACT_TYPE_PREFIX}query`, count: 4 }]);
const factTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factType = layout.byId.get(factTypeId);

if (factType === undefined || factType.level !== 'type') {
  throw new Error('expected fact type in layout fixture');
}

const activeKi = (id: string): KiListItem => ({ id, index: 'idx', status: 'active' });
const kiNodes = packKiLayout(factType, [activeKi('ki-a'), activeKi('ki-b')]);

const kiNodeByDocId = (docId: string): KiNode => {
  const node = kiNodes.find(({ ki }) => ki.id === docId);
  if (node === undefined) {
    throw new Error(`expected node for ${docId}`);
  }
  return node;
};

const kiANode = kiNodeByDocId('ki-a');
const kiBNode = kiNodeByDocId('ki-b');

interface HookProps {
  kiNodes: readonly KiNode[];
  isPending: boolean;
}

const renderSelectedKiNode = (
  initialPath: string,
  initialProps: HookProps
): {
  history: MemoryHistory;
  result: ReturnType<typeof renderHook<ReturnType<typeof useSelectedKiNode>, HookProps>>['result'];
  rerender: (next: HookProps) => void;
} => {
  const history = createMemoryHistory({ initialEntries: [initialPath] });
  const { result, rerender } = renderHook(
    (props) => useSelectedKiNode(props.kiNodes, props.isPending),
    {
      initialProps,
      wrapper: ({ children }) => <Router history={history}>{children}</Router>,
    }
  );
  return {
    history,
    result,
    rerender: (next) => rerender(next),
  };
};

const baseProps = (overrides: Partial<HookProps> = {}): HookProps => ({
  kiNodes,
  isPending: false,
  ...overrides,
});

describe('useSelectedKiNode', () => {
  it('resolves selection from the URL doc param', () => {
    const { result } = renderSelectedKiNode(graphDocPath('ki-a'), baseProps());

    expect(result.current.selectedKiId).toBe('ki-a');
    expect(result.current.selectedKi?.id).toBe(kiANode.id);
    expect(result.current.selectedKi?.ki).toEqual({ id: 'ki-a' });
  });

  it('selectKi selects a drawn KI by node id', () => {
    const { history, result } = renderSelectedKiNode(graphDocPath('ki-a'), baseProps());

    act(() => {
      result.current.selectKi(kiBNode.id);
    });

    expect(history.length).toBe(1);
    expect(history.action).toBe('REPLACE');
    expect(history.location.pathname).toBe(`/ai_index/${AI_INDEX_ID}/knowledge_documents`);
    expect(history.location.search).toBe('?doc=ki-b&mode=graph');
    expect(result.current.selectedKiId).toBe('ki-b');
    expect(result.current.selectedKi?.ki).toEqual({ id: 'ki-b' });
  });

  it('selectKi selects a KI that is not on the canvas', () => {
    const { history, result } = renderSelectedKiNode(
      `/ai_index/${AI_INDEX_ID}/knowledge_documents?mode=graph`,
      baseProps()
    );

    act(() => {
      result.current.selectKi(getNodeId('ki', 'off-canvas'));
    });

    expect(history.length).toBe(1);
    expect(history.action).toBe('REPLACE');
    expect(history.location.search).toBe('?doc=off-canvas&mode=graph');
    expect(result.current.selectedKiId).toBe('off-canvas');
    expect(result.current.selectedKi).toBeUndefined();
  });

  it('deselectKi clears the selection', () => {
    const { history, result } = renderSelectedKiNode(graphDocPath('ki-a'), baseProps());

    act(() => {
      result.current.deselectKi();
    });

    expect(history.location.search).toBe('?mode=graph');
    expect(history.location.pathname).toBe(`/ai_index/${AI_INDEX_ID}/knowledge_documents`);
    expect(result.current.selectedKiId).toBeUndefined();
    expect(result.current.selectedKi).toBeUndefined();
  });

  it('clears the URL when a shown KI disappears after loading finishes', () => {
    const { history, rerender } = renderSelectedKiNode(graphDocPath('ki-a'), baseProps());

    rerender(baseProps({ kiNodes: [], isPending: false }));

    expect(history.location.search).toBe('?mode=graph');
    expect(history.location.pathname).toBe(`/ai_index/${AI_INDEX_ID}/knowledge_documents`);
  });

  it('keeps the URL doc while kiNodes are pending', () => {
    const { history, rerender } = renderSelectedKiNode(graphDocPath('ki-b'), baseProps());

    rerender(baseProps({ kiNodes: [], isPending: true }));

    expect(history.location.search).toBe(`?doc=ki-b&mode=graph`);
  });

  it('does not clear the URL when the doc KI was never shown on the canvas', () => {
    const { history, rerender } = renderSelectedKiNode(
      graphDocPath('ki-a'),
      baseProps({ kiNodes: [] })
    );

    rerender(baseProps({ kiNodes: [], isPending: false }));

    expect(history.location.search).toBe('?doc=ki-a&mode=graph');
  });

  it('keeps a newly selected off-canvas doc in the URL while another KI was shown', () => {
    const { history, result, rerender } = renderSelectedKiNode(graphDocPath('ki-a'), baseProps());

    act(() => {
      result.current.selectKi(getNodeId('ki', 'off-canvas'));
    });

    expect(history.location.search).toBe('?doc=off-canvas&mode=graph');

    rerender(baseProps({ kiNodes: [], isPending: false }));

    expect(history.location.search).toBe('?doc=off-canvas&mode=graph');
  });
});
