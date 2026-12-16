/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { listKiTestAiIndex } from '../../ki/list/test_helpers';
import type { KiViewMode } from '../../ki/ki_view_mode_toggle';
import { DISCOVERY_GRAPH_TYPE_PATTERNS } from '../constants';
import { getNodeId } from '../helpers';
import type { DiscoverySelectedKi } from '../types';
import type { DiscoveryGraphNotice } from './discovery_graph_notices';
import { DiscoveryGraphNotices } from './discovery_graph_notices';
import { DiscoveryGraphPanel } from './discovery_graph_panel';

interface MockBodyProps {
  aiIndexId: string;
  notices?: readonly DiscoveryGraphNotice[];
  selectedKi?: DiscoverySelectedKi;
}

const mockUseKiTypeCounts = jest.fn();
const mockUseKi = jest.fn();
const mockUseSelectedKi = jest.fn();
const mockDiscoveryGraphBody = jest.fn(({ aiIndexId, notices }: MockBodyProps) => (
  <div
    data-test-subj="mockDiscoveryGraphBody"
    data-notice-ids={(notices ?? []).map((n) => n.id).join(',')}
  >
    {aiIndexId}
  </div>
));

jest.mock('../../../hooks/use_ki_type_counts', () => ({
  useKiTypeCounts: (...args: unknown[]) => mockUseKiTypeCounts(...args),
}));

jest.mock('../../../hooks/use_ki', () => ({
  useKi: (...args: unknown[]) => mockUseKi(...args),
}));

jest.mock('../../../hooks/use_selected_ki', () => ({
  useSelectedKi: () => mockUseSelectedKi(),
}));

jest.mock('./discovery_graph_body', () => ({
  DiscoveryGraphBody: (props: MockBodyProps) => mockDiscoveryGraphBody(props),
}));

const noKi = { ki: undefined, isLoading: false, error: undefined };

const renderPanel = ({
  viewMode = 'graph',
  onViewModeChange = jest.fn(),
}: {
  viewMode?: KiViewMode;
  onViewModeChange?: (viewMode: KiViewMode) => void;
} = {}) =>
  render(
    <I18nProvider>
      <DiscoveryGraphPanel
        aiIndex={listKiTestAiIndex}
        viewMode={viewMode}
        onViewModeChange={onViewModeChange}
      />
    </I18nProvider>
  );

const bodyNoticesFromLastCall = (): readonly DiscoveryGraphNotice[] =>
  mockDiscoveryGraphBody.mock.calls.at(-1)?.[0]?.notices ?? [];

const bodySelectedKiFromLastCall = (): DiscoverySelectedKi | undefined =>
  mockDiscoveryGraphBody.mock.calls.at(-1)?.[0]?.selectedKi;

describe('DiscoveryGraphPanel', () => {
  beforeEach(() => {
    mockUseSelectedKi.mockReturnValue({ selectedKi: undefined });
    mockUseKi.mockReturnValue(noKi);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading skeleton while type counts load', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: undefined,
    });

    renderPanel();

    expect(screen.getByTestId('contextDiscoveryGraphLoading')).toBeInTheDocument();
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
    expect(screen.queryByTestId('mockDiscoveryGraphBody')).not.toBeInTheDocument();
  });

  it('shows an empty prompt when there are no types', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: { types: [], truncated: false },
      isLoading: false,
      error: undefined,
    });

    renderPanel();

    expect(screen.getByTestId('contextDiscoveryGraphEmpty')).toBeInTheDocument();
    expect(screen.queryByTestId('mockDiscoveryGraphBody')).not.toBeInTheDocument();
  });

  it('renders the graph body when types exist', () => {
    mockUseKiTypeCounts.mockReturnValue({
      data: { types: [{ type: 'fact.topic', count: 3 }], truncated: false },
      isLoading: false,
      error: undefined,
    });

    renderPanel();

    expect(screen.getByTestId('mockDiscoveryGraphBody')).toHaveTextContent(listKiTestAiIndex.id);
    expect(screen.getByTestId('mockDiscoveryGraphBody')).toHaveAttribute('data-notice-ids', '');
    expect(screen.queryByTestId('contextDiscoveryGraphEmpty')).not.toBeInTheDocument();
  });

  it('passes the types truncated notice to the graph body only when type counts are capped', () => {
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

    expect(bodyNoticesFromLastCall()).toEqual([
      expect.objectContaining({
        id: 'typesTruncated',
        severity: 'warning',
        'data-test-subj': 'contextDiscoveryGraphTypeCountsTruncated',
      }),
    ]);
    expect(screen.getByTestId('mockDiscoveryGraphBody')).toHaveAttribute(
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

    const notices = bodyNoticesFromLastCall();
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

  describe('with a selected KI', () => {
    const selectedKi = { kiId: 'ki-1', index: 'ai-index-idx-sample' };
    const typeCounts = {
      data: { types: [{ type: 'fact.topic', count: 3 }], truncated: false },
      isLoading: false,
      error: undefined,
    };

    beforeEach(() => {
      mockUseKiTypeCounts.mockReturnValue(typeCounts);
      mockUseSelectedKi.mockReturnValue({ selectedKi });
    });

    it('does not load a KI when none is selected', () => {
      mockUseSelectedKi.mockReturnValue({ selectedKi: undefined });

      renderPanel();

      expect(mockUseKi).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
      expect(bodySelectedKiFromLastCall()).toBeUndefined();
    });

    it('shows the loading skeleton while the KI loads', () => {
      mockUseKi.mockReturnValue({ ki: undefined, isLoading: true, error: undefined });

      renderPanel();

      expect(mockUseKi).toHaveBeenCalledWith({
        aiIndexId: listKiTestAiIndex.id,
        kiId: 'ki-1',
        index: 'ai-index-idx-sample',
        enabled: true,
      });
      expect(screen.getByTestId('contextDiscoveryGraphLoading')).toBeInTheDocument();
      expect(screen.queryByTestId('mockDiscoveryGraphBody')).not.toBeInTheDocument();
    });

    it('opens the graph on the KI type with its dot selected', () => {
      mockUseKi.mockReturnValue({
        ki: { id: 'ki-1', document: { type: 'fact.topic' }, resolved_references: [] },
        isLoading: false,
        error: undefined,
      });

      renderPanel();

      expect(bodySelectedKiFromLastCall()).toEqual({
        typeNodeId: getNodeId('type', 'fact.topic'),
        key: 'ai-index-idx-sample:ki-1',
      });
    });

    it('opens the plain graph when the KI type is not in the layout', () => {
      mockUseKi.mockReturnValue({
        ki: { id: 'ki-1', document: { type: 'fact.hidden' }, resolved_references: [] },
        isLoading: false,
        error: undefined,
      });

      renderPanel();

      expect(screen.getByTestId('mockDiscoveryGraphBody')).toBeInTheDocument();
      expect(bodySelectedKiFromLastCall()).toBeUndefined();
    });

    it('opens the plain graph when the KI has no type', () => {
      mockUseKi.mockReturnValue({
        ki: { id: 'ki-1', document: {}, resolved_references: [] },
        isLoading: false,
        error: undefined,
      });

      renderPanel();

      expect(screen.getByTestId('mockDiscoveryGraphBody')).toBeInTheDocument();
      expect(bodySelectedKiFromLastCall()).toBeUndefined();
    });

    it('opens the plain graph when the KI fails to load', () => {
      mockUseKi.mockReturnValue({ ki: undefined, isLoading: false, error: new Error('nope') });

      renderPanel();

      expect(screen.getByTestId('mockDiscoveryGraphBody')).toBeInTheDocument();
      expect(bodySelectedKiFromLastCall()).toBeUndefined();
    });

    it('ignores a selected KI without a backing index', () => {
      mockUseSelectedKi.mockReturnValue({ selectedKi: { kiId: 'ki-1', index: '' } });
      mockUseKi.mockReturnValue({ ki: undefined, isLoading: true, error: undefined });

      renderPanel();

      expect(mockUseKi).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
      expect(screen.getByTestId('mockDiscoveryGraphBody')).toBeInTheDocument();
      expect(bodySelectedKiFromLastCall()).toBeUndefined();
    });
  });
});
