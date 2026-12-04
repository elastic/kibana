/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, renderHook, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import type { KiListItem } from '../../../../../common/http_api/knowledge_indicators';
import { getNodeId } from '../helpers';
import { packKiLayout, packTypeLayout } from '../graph/layout/pack_layout';
import { DiscoveryGraphNotices } from './discovery_graph_notices';
import { useDiscoveryKiNodes } from './use_discovery_ki_nodes';

const mockUseListKi = jest.fn();

jest.mock('../../../hooks/use_list_ki', () => ({
  useListKi: (args: { aiIndexId: string; type?: string; size?: number; enabled?: boolean }) =>
    mockUseListKi(args),
}));

const AI_INDEX_ID = 'ai-index-sample';

const layout = packTypeLayout([
  { type: `${FACT_TYPE_PREFIX}query`, count: 8 },
  { type: `${ENTITY_TYPE_PREFIX}user`, count: 2 },
]);

const factGroupId = getNodeId('group', 'fact');
const factQueryTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factQueryTypeKey = `${FACT_TYPE_PREFIX}query`;
const typeNode = layout.byId.get(factQueryTypeId);
if (typeNode === undefined) {
  throw new Error('expected fact query type node');
}

const mockKis: KiListItem[] = Array.from({ length: 3 }, (_, index) => ({
  id: `ki-${index}`,
  index: 'idx-a',
  status: 'active',
}));

const listKiResult = (
  overrides: Partial<{
    kis: KiListItem[];
    total: number;
    isLoading: boolean;
    isPreviousData: boolean;
    error: Error;
  }> = {}
) => ({
  kis: mockKis,
  total: mockKis.length,
  summary: { total: mockKis.length, countsByType: [] },
  isLoading: false,
  isFetching: false,
  isPreviousData: false,
  error: undefined,
  refetch: jest.fn(),
  ...overrides,
});

const listKiQuery = () => mockUseListKi.mock.calls.at(-1)?.[0];

const renderKiNodesHook = (focus: string | undefined) =>
  renderHook(() => useDiscoveryKiNodes(AI_INDEX_ID, layout, focus));

const renderNoticesFromHook = (focus: string | undefined) => {
  const { result } = renderKiNodesHook(focus);
  return render(
    <I18nProvider>
      <DiscoveryGraphNotices notices={result.current.notices} />
    </I18nProvider>
  );
};

describe('useDiscoveryKiNodes', () => {
  beforeEach(() => {
    mockUseListKi.mockReturnValue(listKiResult());
  });

  it('enables useListKi only when focus is a type node', () => {
    renderKiNodesHook(undefined);
    expect(listKiQuery()).toEqual(
      expect.objectContaining({ enabled: false, aiIndexId: AI_INDEX_ID })
    );

    renderKiNodesHook(factGroupId);
    expect(listKiQuery()).toEqual(expect.objectContaining({ enabled: false }));

    renderKiNodesHook(factQueryTypeId);
    expect(listKiQuery()).toEqual(
      expect.objectContaining({
        enabled: true,
        type: factQueryTypeKey,
        size: MAX_KI_PAGE_SIZE,
      })
    );
  });

  it('returns no kiNodes while loading or when isPreviousData is true', () => {
    mockUseListKi.mockReturnValue(listKiResult({ isLoading: true }));
    const loadingView = renderKiNodesHook(factQueryTypeId);
    expect(loadingView.result.current.kiNodes).toEqual([]);
    expect(loadingView.result.current.isPending).toBe(true);

    mockUseListKi.mockReturnValue(listKiResult({ isPreviousData: true }));
    const staleView = renderKiNodesHook(factQueryTypeId);
    expect(staleView.result.current.kiNodes).toEqual([]);
    expect(staleView.result.current.isPending).toBe(true);
  });

  it('returns no notices when there is no error and the list is not capped', () => {
    mockUseListKi.mockReturnValue(listKiResult({ total: MAX_KI_PAGE_SIZE }));
    const { result } = renderKiNodesHook(factQueryTypeId);

    expect(result.current.notices).toEqual([]);
  });

  it('includes the cap notice when total exceeds MAX_KI_PAGE_SIZE', () => {
    mockUseListKi.mockReturnValue(listKiResult({ total: MAX_KI_PAGE_SIZE + 1 }));
    const { result } = renderKiNodesHook(factQueryTypeId);

    expect(result.current.notices).toEqual([
      expect.objectContaining({
        id: 'kiListCap',
        severity: 'warning',
        'data-test-subj': 'contextDiscoveryGraphKiListCap',
      }),
    ]);
  });

  it('packs ki nodes when data is ready', () => {
    mockUseListKi.mockReturnValue(listKiResult({ kis: mockKis, total: mockKis.length }));
    const { result } = renderKiNodesHook(factQueryTypeId);

    expect(result.current.kiNodes).toEqual(packKiLayout(typeNode, mockKis));
    expect(result.current.isPending).toBe(false);
  });

  it('includes the KI list error notice with danger severity', () => {
    const error = new Error('load failed');
    mockUseListKi.mockReturnValue(listKiResult({ error }));
    const { result } = renderKiNodesHook(factQueryTypeId);

    expect(result.current.notices).toEqual([
      expect.objectContaining({
        id: 'kiListError',
        severity: 'danger',
        'data-test-subj': 'contextDiscoveryGraphKiListError',
        body: 'load failed',
      }),
    ]);
  });

  it('returns error notice before cap notice when both apply', () => {
    const error = new Error('partial failure');
    mockUseListKi.mockReturnValue(listKiResult({ error, total: 150 }));
    const { result } = renderKiNodesHook(factQueryTypeId);

    expect(result.current.notices.map((notice) => notice.id)).toEqual(['kiListError', 'kiListCap']);
  });

  it('renders formatted shown and total values in the cap notice title', () => {
    mockUseListKi.mockReturnValue(listKiResult({ total: 1_500 }));
    renderNoticesFromHook(factQueryTypeId);

    expect(screen.getByTestId('contextDiscoveryGraphKiListCap')).toHaveTextContent(
      `Showing ${MAX_KI_PAGE_SIZE} of 1,500 Knowledge documents`
    );
  });
});
