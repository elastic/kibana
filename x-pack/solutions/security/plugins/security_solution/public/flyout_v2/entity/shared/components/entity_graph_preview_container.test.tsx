/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { METRIC_TYPE } from '@kbn/analytics';
import { useEntityGraphData } from '@kbn/cloud-security-posture-graph/src/hooks';
import {
  GRAPH_PREVIEW,
  uiMetricService,
} from '@kbn/cloud-security-posture-common/utils/ui_metrics';
import { TestProviders } from '../../../../common/mock';
import { useUpsellingComponent } from '../../../../common/hooks/use_upselling';
import { useShouldShowGraph } from '../hooks/use_should_show_graph';
import {
  EXPANDABLE_PANEL_HEADER_TITLE_LINK_TEST_ID,
  GRAPH_PREVIEW_TEST_ID,
} from '../../../shared/components/test_ids';
import { useGraphTelemetry } from '../../../shared/hooks/use_graph_telemetry';
import { ENTITY_ANALYTICS_TABLE_ID } from '../../../../entity_analytics/components/home/constants';
import { EntityGraphPreviewContainer } from './entity_graph_preview_container';

jest.mock('../../../../common/hooks/use_upselling');
jest.mock('../hooks/use_should_show_graph');
jest.mock('../../../shared/hooks/use_graph_telemetry');
jest.mock('@kbn/cloud-security-posture-graph/src/hooks', () => ({
  useEntityGraphData: jest.fn(),
}));
jest.mock('@kbn/cloud-security-posture-common/utils/ui_metrics', () => ({
  uiMetricService: { trackUiMetric: jest.fn() },
}));
jest.mock('@kbn/cloud-security-posture-graph', () => ({
  Graph: () => <div data-test-subj="securitySolutionFlyoutGraphPreview" />,
}));

const mockUseUpsellingComponent = useUpsellingComponent as jest.Mock;
const mockUseShouldShowGraph = useShouldShowGraph as jest.Mock;
const mockUseEntityGraphData = useEntityGraphData as jest.Mock;
const uiMetricServiceMock = uiMetricService as jest.Mocked<typeof uiMetricService>;

const mockUseGraphTelemetry = useGraphTelemetry as jest.Mock;
const mockReportGraphPreviewExpanded = jest.fn();

const mockOnShowGraph = jest.fn();

const renderContainer = (
  overrides: Partial<React.ComponentProps<typeof EntityGraphPreviewContainer>> = {}
) =>
  render(
    <TestProviders>
      <EntityGraphPreviewContainer
        entityId="test-entity-id"
        onShowGraph={mockOnShowGraph}
        showIcon
        {...overrides}
      />
    </TestProviders>
  );

describe('<EntityGraphPreviewContainer />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseUpsellingComponent.mockReturnValue(null);
    mockUseShouldShowGraph.mockReturnValue(true);
    mockUseGraphTelemetry.mockReturnValue({
      onTelemetryEvent: jest.fn(),
      reportGraphPreviewShown: jest.fn(),
      reportGraphPreviewExpanded: mockReportGraphPreviewExpanded,
      reportGraphOpened: jest.fn(),
      reportDrillThrough: jest.fn(),
    });
    mockUseEntityGraphData.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { nodes: [{ id: '1', color: 'primary', kind: 'entity' }], edges: [] },
    });
  });

  it('fetches graph data from the entity id', async () => {
    const { findByTestId } = renderContainer();

    expect(await findByTestId(GRAPH_PREVIEW_TEST_ID)).toBeInTheDocument();
    expect(mockUseEntityGraphData).toHaveBeenCalledWith({
      entityId: 'test-entity-id',
      start: 'now-30d',
      end: 'now',
      enabled: true,
    });
  });

  it("fetches the entity's events by passing its record", async () => {
    const entityRecord = { user: { name: 'alice' } };
    const { findByTestId } = renderContainer({ entityRecord });

    expect(await findByTestId(GRAPH_PREVIEW_TEST_ID)).toBeInTheDocument();
    expect(mockUseEntityGraphData).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: 'test-entity-id', entityRecord })
    );
  });

  it('fetches graph data over the pinned time range when opened from the new Entity Analytics home', async () => {
    const { findByTestId } = render(
      <TestProviders>
        <EntityGraphPreviewContainer
          entityId="test-entity-id"
          scopeId="entity-analytics-new-entities-table-24h"
          onShowGraph={mockOnShowGraph}
          showIcon
        />
      </TestProviders>
    );

    expect(await findByTestId(GRAPH_PREVIEW_TEST_ID)).toBeInTheDocument();
    expect(mockUseEntityGraphData).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: 'test-entity-id', start: 'now-24h', end: 'now' })
    );
  });

  it('calls onShowGraph when the header link is clicked', async () => {
    const { findByTestId, getByTestId } = renderContainer();

    expect(await findByTestId(GRAPH_PREVIEW_TEST_ID)).toBeInTheDocument();
    getByTestId(EXPANDABLE_PANEL_HEADER_TITLE_LINK_TEST_ID(GRAPH_PREVIEW_TEST_ID)).click();

    expect(mockOnShowGraph).toHaveBeenCalled();
  });

  it('reports the graph preview expand when the header link is clicked', async () => {
    const { findByTestId, getByTestId } = renderContainer();

    expect(await findByTestId(GRAPH_PREVIEW_TEST_ID)).toBeInTheDocument();
    getByTestId(EXPANDABLE_PANEL_HEADER_TITLE_LINK_TEST_ID(GRAPH_PREVIEW_TEST_ID)).click();

    expect(mockReportGraphPreviewExpanded).toHaveBeenCalledTimes(1);
  });

  it('reports through the entity_flyout entry point by default', async () => {
    const { findByTestId } = renderContainer();
    await findByTestId(GRAPH_PREVIEW_TEST_ID);

    expect(mockUseGraphTelemetry).toHaveBeenCalledWith('entity_flyout');
  });

  it('reports through the entity_flyout entry point for another scope', async () => {
    const { findByTestId } = renderContainer({ scopeId: 'alerts-page' });
    await findByTestId(GRAPH_PREVIEW_TEST_ID);

    expect(mockUseGraphTelemetry).toHaveBeenCalledWith('entity_flyout');
  });

  it('reports through the entity_flyout entry point for the entities table scope too', async () => {
    const { findByTestId } = renderContainer({ scopeId: ENTITY_ANALYTICS_TABLE_ID });
    await findByTestId(GRAPH_PREVIEW_TEST_ID);

    expect(mockUseGraphTelemetry).toHaveBeenCalledWith('entity_flyout');
    expect(mockUseGraphTelemetry).not.toHaveBeenCalledWith('entity_data_grid');
  });

  it('reports through the entry point it is given', async () => {
    const { findByTestId } = renderContainer({ entryPoint: 'ai_chat_attachment' });
    await findByTestId(GRAPH_PREVIEW_TEST_ID);

    expect(mockUseGraphTelemetry).toHaveBeenCalledWith('ai_chat_attachment');
    expect(mockUseGraphTelemetry).not.toHaveBeenCalledWith('entity_flyout');
  });

  it('tracks ui metric when graph is available', async () => {
    const { findByTestId } = renderContainer();
    await findByTestId(GRAPH_PREVIEW_TEST_ID);

    expect(uiMetricServiceMock.trackUiMetric).toHaveBeenCalledWith(
      METRIC_TYPE.LOADED,
      GRAPH_PREVIEW
    );
  });
});
