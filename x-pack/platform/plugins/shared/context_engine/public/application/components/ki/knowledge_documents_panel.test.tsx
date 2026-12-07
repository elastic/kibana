/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen } from '@testing-library/react';
import React from 'react';
import { KnowledgeDocumentsPanel } from './knowledge_documents_panel';
import { listKiTestAiIndex, renderListKiWithProviders } from './list/test_helpers';

const mockUseListKiGroups = jest.fn();

jest.mock('../discovery_graph/panel/discovery_graph_panel', () => {
  const { KiViewModeToggle } =
    jest.requireActual<typeof import('./ki_view_mode_toggle')>('./ki_view_mode_toggle');

  return {
    DiscoveryGraphPanel: ({
      viewMode,
      onViewModeChange,
    }: React.ComponentProps<typeof KiViewModeToggle>) => (
      <div data-test-subj="mockDiscoveryGraphPanel">
        <KiViewModeToggle viewMode={viewMode} onViewModeChange={onViewModeChange} />
      </div>
    ),
  };
});

jest.mock('../../hooks/use_list_ki_groups', () => ({
  useListKiGroups: (...args: unknown[]) => mockUseListKiGroups(...args),
}));

jest.mock('../../hooks/use_list_ki_by_type', () => ({
  useListKiByType: () => ({}),
}));

describe('KnowledgeDocumentsPanel', () => {
  beforeEach(() => {
    mockUseListKiGroups.mockReturnValue({
      groups: [
        {
          type: 'playbook',
          count: 6,
          kis: [
            {
              id: 'ki-1',
              index: 'ai-index-idx-sample-ki',
              type: 'playbook',
              title: 'Refund playbook',
            },
          ],
        },
      ],
      total: 6,
      totalOther: 0,
      isLoading: false,
      isFetching: false,
      isPreviousData: false,
      error: undefined,
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('composes the header, the tiles, the filters row, the list and the viewer column', () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);

    expect(screen.getByTestId('contextListKiPanel')).toBeInTheDocument();
    expect(screen.getByTestId('contextListKiHeaderCount')).toHaveTextContent(
      '6 Knowledge documents'
    );
    expect(screen.getByTestId('contextListKiTiles')).toBeInTheDocument();
    expect(screen.queryByTestId('contextListKiTileOther')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextListKiFilters')).toBeInTheDocument();
    expect(screen.getByTestId('contextListKiList')).toBeInTheDocument();
    expect(screen.getByTestId('contextListKiViewerColumn')).toBeInTheDocument();
  });

  it('swaps the tiles, filters and list for the graph when the Graph mode is selected', async () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />);

    fireEvent.click(screen.getByTestId('contextListKiViewMode-graph'));

    expect(await screen.findByTestId('mockDiscoveryGraphPanel')).toBeInTheDocument();
    expect(screen.queryByTestId('contextListKiHeader')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextListKiTiles')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextListKiFilters')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextListKiList')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('contextListKiViewMode-list'));

    expect(screen.queryByTestId('mockDiscoveryGraphPanel')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextListKiList')).toBeInTheDocument();
  });

  it('keeps the mode in the URL', async () => {
    const { history } = renderListKiWithProviders(
      <KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />
    );

    fireEvent.click(screen.getByTestId('contextListKiViewMode-graph'));

    expect(await screen.findByTestId('mockDiscoveryGraphPanel')).toBeInTheDocument();
    expect(history.location.search).toBe('?mode=graph');

    fireEvent.click(screen.getByTestId('contextListKiViewMode-list'));

    expect(history.location.search).not.toContain('mode=graph');
  });

  it('opens the graph from a ?mode=graph link', async () => {
    renderListKiWithProviders(<KnowledgeDocumentsPanel aiIndex={listKiTestAiIndex} />, {
      initialPath: '/ai_index/sample-ki/knowledge_documents?mode=graph',
    });

    expect(await screen.findByTestId('mockDiscoveryGraphPanel')).toBeInTheDocument();
    expect(screen.queryByTestId('contextListKiList')).not.toBeInTheDocument();
  });
});
