/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { listKiTestAiIndex } from '../ki/list/test_helpers';
import type { KiViewMode } from '../ki/ki_view_mode_toggle';
import { DISCOVERY_GRAPH_TYPE_PATTERNS } from './constants';
import type { DiscoveryGraphNotice } from './graph/canvas/discovery_graph_notices';
import { DiscoveryGraphNotices } from './graph/canvas/discovery_graph_notices';
import { DiscoveryGraph } from './discovery_graph';

const mockUseKiTypeCounts = jest.fn();
const mockDiscoveryGraphExplorer = jest.fn(
  ({
    aiIndexId,
    isLoading,
    notices,
  }: {
    aiIndexId: string;
    isLoading?: boolean;
    notices?: readonly DiscoveryGraphNotice[];
  }) => (
    <div
      data-test-subj="mockDiscoveryGraphExplorer"
      data-loading={isLoading ? 'true' : 'false'}
      data-notice-ids={(notices ?? []).map((n) => n.id).join(',')}
    >
      {aiIndexId}
    </div>
  )
);

jest.mock('../../hooks/use_ki_type_counts', () => ({
  useKiTypeCounts: (args: { aiIndexId: string; types: readonly string[] }) =>
    mockUseKiTypeCounts(args),
}));

jest.mock('./discovery_graph_explorer', () => ({
  DiscoveryGraphExplorer: (props: {
    aiIndexId: string;
    isLoading?: boolean;
    notices?: readonly DiscoveryGraphNotice[];
  }) => mockDiscoveryGraphExplorer(props),
}));

const renderPanel = ({
  viewMode = 'graph',
  onViewModeChange = jest.fn(),
}: {
  viewMode?: KiViewMode;
  onViewModeChange?: (viewMode: KiViewMode) => void;
} = {}) =>
  render(
    <I18nProvider>
      <DiscoveryGraph
        aiIndex={listKiTestAiIndex}
        viewMode={viewMode}
        onViewModeChange={onViewModeChange}
      />
    </I18nProvider>
  );

const explorerNoticesFromLastCall = (): readonly DiscoveryGraphNotice[] =>
  mockDiscoveryGraphExplorer.mock.calls.at(-1)?.[0]?.notices ?? [];

describe('DiscoveryGraph', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('passes type-count loading to the explorer and hides the empty state', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: undefined,
    });

    renderPanel();

    expect(screen.getByTestId('mockDiscoveryGraphExplorer')).toHaveAttribute(
      'data-loading',
      'true'
    );
    expect(screen.queryByTestId('contextDiscoveryGraphEmpty')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextListKiViewMode')).toBeInTheDocument();
    expect(mockUseKiTypeCounts).toHaveBeenCalledWith({
      aiIndexId: listKiTestAiIndex.id,
      types: DISCOVERY_GRAPH_TYPE_PATTERNS,
    });
  });

  it('shows an error callout when type counts fail', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('type counts failed'),
    });

    renderPanel();

    expect(screen.getByTestId('contextDiscoveryGraphTypeCountsError')).toHaveTextContent(
      'type counts failed'
    );
    expect(screen.queryByTestId('mockDiscoveryGraphExplorer')).not.toBeInTheDocument();
  });

  it('shows an empty prompt when there are no types', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: { types: [], truncated: false },
      isLoading: false,
      error: undefined,
    });

    renderPanel();

    expect(screen.getByTestId('contextDiscoveryGraphEmpty')).toBeInTheDocument();
    expect(screen.queryByTestId('mockDiscoveryGraphExplorer')).not.toBeInTheDocument();
  });

  it('renders the explorer when types exist', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: { types: [{ type: 'fact.topic', count: 3 }], truncated: false },
      isLoading: false,
      error: undefined,
    });

    renderPanel();

    expect(screen.getByTestId('mockDiscoveryGraphExplorer')).toHaveTextContent(
      listKiTestAiIndex.id
    );
    expect(screen.getByTestId('mockDiscoveryGraphExplorer')).toHaveAttribute('data-notice-ids', '');
    expect(screen.queryByTestId('contextDiscoveryGraphEmpty')).not.toBeInTheDocument();
  });

  it('passes the types truncated notice to the explorer only when type counts are capped', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: {
        types: [
          { type: 'fact.topic', count: 3 },
          { type: 'entity.user', count: 1 },
        ],
        truncated: true,
      },
      isLoading: false,
      error: undefined,
    });

    renderPanel();

    expect(explorerNoticesFromLastCall()).toEqual([
      expect.objectContaining({
        id: 'typesTruncated',
        severity: 'warning',
        'data-test-subj': 'contextDiscoveryGraphTypeCountsTruncated',
      }),
    ]);
    expect(screen.getByTestId('mockDiscoveryGraphExplorer')).toHaveAttribute(
      'data-notice-ids',
      'typesTruncated'
    );
  });

  it('renders formatted type count in the truncated notice title', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: {
        types: Array.from({ length: 1_000 }, (_, index) => ({
          type: `fact.topic-${index}`,
          count: 1,
        })),
        truncated: true,
      },
      isLoading: false,
      error: undefined,
    });

    renderPanel();

    const notices = explorerNoticesFromLastCall();
    render(
      <I18nProvider>
        <DiscoveryGraphNotices notices={notices} />
      </I18nProvider>
    );

    expect(screen.getByTestId('contextDiscoveryGraphTypeCountsTruncated')).toHaveTextContent(
      'Displaying only the 1,000 largest Knowledge document types'
    );
  });

  it('always shows the view mode toggle and reports a change', () => {
    const onViewModeChange = jest.fn();
    mockUseKiTypeCounts.mockReturnValue({
      data: { types: [], truncated: false },
      isLoading: false,
      error: undefined,
    });

    renderPanel({ viewMode: 'graph', onViewModeChange });

    expect(screen.getByTestId('contextListKiViewMode-graph')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.click(screen.getByTestId('contextListKiViewMode-list'));

    expect(onViewModeChange).toHaveBeenCalledWith('list');
  });
});
