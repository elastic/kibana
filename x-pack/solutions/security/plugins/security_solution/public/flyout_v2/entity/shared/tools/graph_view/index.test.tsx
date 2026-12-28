/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TestProviders } from '../../../../../common/mock';
import { ENTITY_ANALYTICS_TABLE_ID } from '../../../../../entity_analytics/components/home/constants';
import { useGraphTelemetry } from '../../../../shared/hooks/use_graph_telemetry';
import { useOpenFlyout } from '../../../../shared/hooks/use_open_flyout';
import { GraphVisualization } from '../../../../document/tools/graph/components/graph_visualization';
import { GraphView } from '.';
import type { GraphViewProps } from '.';

jest.mock('../../../../shared/hooks/use_graph_telemetry');
jest.mock('../../../../shared/hooks/use_open_flyout');
jest.mock('../../../../document/tools/graph/components/graph_visualization', () => ({
  GraphVisualization: jest.fn(() => <div data-test-subj="mockGraphVisualization" />),
}));

const mockOnTelemetryEvent = jest.fn();
const mockOpen = jest.fn();

const renderGraphView = (
  scopeId: string,
  entryPoint: GraphViewProps['entryPoint'],
  mode?: GraphViewProps['mode'],
  onShowEntity: GraphViewProps['onShowEntity'] = jest.fn(),
  entityIds: GraphViewProps['entityIds'] = ['entity-id']
) =>
  render(
    <TestProviders>
      <GraphView
        entityIds={entityIds}
        scopeId={scopeId}
        label="entity-name"
        onShowEntity={onShowEntity}
        entryPoint={entryPoint}
        mode={mode}
      />
    </TestProviders>
  );

const openGroupedPanel = () => {
  const { onShowGrouped } = jest.mocked(GraphVisualization).mock.calls[0][0];
  onShowGrouped({
    docMode: 'grouped-entities',
    scopeId: 'graph-scope',
    dataViewId: 'data-view-id',
    documentIds: [],
    entityItems: [],
  });
  const [panel] = mockOpen.mock.calls[0];
  return panel;
};

describe('<GraphView />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useGraphTelemetry).mockReturnValue({
      onTelemetryEvent: mockOnTelemetryEvent,
      reportGraphPreviewShown: jest.fn(),
      reportGraphPreviewExpanded: jest.fn(),
      reportGraphOpened: jest.fn(),
      reportDrillThrough: jest.fn(),
    });
    jest.mocked(useOpenFlyout).mockReturnValue(mockOpen);
  });

  it('passes the given entry point to the grouped panel telemetry and the graph it renders', () => {
    renderGraphView('some-flyout-scope', 'entity_flyout');

    expect(useGraphTelemetry).toHaveBeenCalledWith('entity_flyout');
    expect(jest.mocked(GraphVisualization).mock.calls[0][0]).toEqual(
      expect.objectContaining({ mode: 'entity', entryPoint: 'entity_flyout' })
    );
    expect(openGroupedPanel().props.onTelemetryEvent).toBe(mockOnTelemetryEvent);
  });

  it('passes the entities grid entry point as is when the scope is the entities table scope', () => {
    renderGraphView(ENTITY_ANALYTICS_TABLE_ID, 'entity_data_grid');

    expect(useGraphTelemetry).toHaveBeenCalledWith('entity_data_grid');
    expect(useGraphTelemetry).not.toHaveBeenCalledWith('entity_flyout');
    expect(jest.mocked(GraphVisualization).mock.calls[0][0]).toEqual(
      expect.objectContaining({ mode: 'entity', entryPoint: 'entity_data_grid' })
    );
    expect(openGroupedPanel().props.onTelemetryEvent).toBe(mockOnTelemetryEvent);
  });

  it('draws the graph of a single entity', () => {
    renderGraphView('some-flyout-scope', 'entity_flyout');

    expect(jest.mocked(GraphVisualization).mock.calls[0][0]).toEqual(
      expect.objectContaining({ entityIds: ['entity-id'] })
    );
  });

  it('draws the graph of all the given entities', () => {
    render(
      <TestProviders>
        <GraphView
          entityIds={['entity-id', 'other-id']}
          scopeId="some-flyout-scope"
          label="Riskiest entities"
          onShowEntity={jest.fn()}
          entryPoint="overview_riskiest_entities"
        />
      </TestProviders>
    );

    expect(jest.mocked(GraphVisualization).mock.calls[0][0]).toEqual(
      expect.objectContaining({ entityIds: ['entity-id', 'other-id'] })
    );
  });

  it('does not fall back to an entry point when none is given', () => {
    renderGraphView('some-flyout-scope', undefined);

    expect(useGraphTelemetry).toHaveBeenCalledWith(undefined);
    expect(useGraphTelemetry).not.toHaveBeenCalledWith('entity_flyout');
    const props = jest.mocked(GraphVisualization).mock.calls[0][0];
    expect(props).toHaveProperty('entryPoint', undefined);
    expect(openGroupedPanel().props.onTelemetryEvent).toBe(mockOnTelemetryEvent);
  });

  it('does not fall back to an entry point for the entities table scope either', () => {
    renderGraphView(ENTITY_ANALYTICS_TABLE_ID, undefined);

    expect(useGraphTelemetry).toHaveBeenCalledWith(undefined);
    expect(useGraphTelemetry).not.toHaveBeenCalledWith('entity_flyout');
    expect(useGraphTelemetry).not.toHaveBeenCalledWith('entity_data_grid');
    const props = jest.mocked(GraphVisualization).mock.calls[0][0];
    expect(props).toHaveProperty('entryPoint', undefined);
  });

  it.each([
    ['resolved', 'resolved'],
    ['single', 'single'],
    [undefined, 'single'],
  ] as const)(
    'asks the graph for the %s flyout mode as the %s AI summary',
    (mode, expectedAiSummaryMode) => {
      renderGraphView('some-flyout-scope', 'entity_flyout', mode);

      expect(jest.mocked(GraphVisualization).mock.calls[0][0]).toEqual(
        expect.objectContaining({ aiSummaryMode: expectedAiSummaryMode })
      );
    }
  );

  describe('a graph of several entities', () => {
    const entityIds = ['entity-id', 'other-id'];

    it.each(['resolved', 'single', undefined] as const)(
      'asks the graph for no AI summary when the flyout mode is %s',
      (mode) => {
        renderGraphView('some-flyout-scope', 'entity_flyout', mode, jest.fn(), entityIds);

        const props = jest.mocked(GraphVisualization).mock.calls[0][0];
        expect(props).toEqual(expect.objectContaining({ entityIds }));
        expect(props).toHaveProperty('aiSummaryMode', undefined);
      }
    );

    it('opens each of its entities in the resolved flyout mode, and others without a mode', () => {
      const onShowEntity = jest.fn();
      renderGraphView('some-flyout-scope', 'entity_flyout', 'resolved', onShowEntity, entityIds);
      const onShow = jest.mocked(GraphVisualization).mock.calls[0][0].onShowEntity;
      const entity = { engineType: 'host', entityId: 'entity-id', entityName: 'entity-name' };
      const second = { engineType: 'host', entityId: 'other-id', entityName: 'other' };
      const unrelated = { engineType: 'host', entityId: 'unrelated-id', entityName: 'unrelated' };

      onShow(entity);
      onShow(second);
      onShow(unrelated);

      expect(onShowEntity).toHaveBeenNthCalledWith(1, { ...entity, mode: 'resolved' });
      expect(onShowEntity).toHaveBeenNthCalledWith(2, { ...second, mode: 'resolved' });
      expect(onShowEntity).toHaveBeenNthCalledWith(3, unrelated);
    });
  });

  describe('opening an entity from the graph', () => {
    const origin = { engineType: 'host', entityId: 'entity-id', entityName: 'entity-name' };
    const related = { engineType: 'user', entityId: 'other-id', entityName: 'other' };

    const clickEntity = (params: typeof origin) =>
      jest.mocked(GraphVisualization).mock.calls[0][0].onShowEntity(params);

    it('opens the origin entity in the resolved flyout mode', () => {
      const onShowEntity = jest.fn();
      renderGraphView('some-flyout-scope', 'entity_flyout', 'resolved', onShowEntity);

      clickEntity(origin);

      expect(onShowEntity).toHaveBeenCalledWith({ ...origin, mode: 'resolved' });
    });

    it('opens a related entity without a mode in a resolved flyout', () => {
      const onShowEntity = jest.fn();
      renderGraphView('some-flyout-scope', 'entity_flyout', 'resolved', onShowEntity);

      clickEntity(related);

      expect(onShowEntity).toHaveBeenCalledWith(related);
      expect(onShowEntity.mock.calls[0][0]).not.toHaveProperty('mode');
    });

    it.each(['single', undefined] as const)(
      'opens the origin entity without a mode when the flyout mode is %s',
      (mode) => {
        const onShowEntity = jest.fn();
        renderGraphView('some-flyout-scope', 'entity_flyout', mode, onShowEntity);

        clickEntity(origin);

        expect(onShowEntity).toHaveBeenCalledWith(origin);
        expect(onShowEntity.mock.calls[0][0]).not.toHaveProperty('mode');
      }
    );

    it('opens the origin entity in the resolved flyout mode from the grouped nodes panel', () => {
      const onShowEntity = jest.fn();
      renderGraphView('some-flyout-scope', 'entity_flyout', 'resolved', onShowEntity);

      openGroupedPanel().props.onShowEntity(origin);

      expect(onShowEntity).toHaveBeenCalledWith({ ...origin, mode: 'resolved' });
    });
  });
});
