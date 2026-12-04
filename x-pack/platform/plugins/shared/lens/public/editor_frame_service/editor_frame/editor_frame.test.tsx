/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { EditorFrameProps } from './editor_frame';
import { EditorFrame } from './editor_frame';
import type {
  DatasourceMap,
  DatasourcePublicAPI,
  Visualization,
  VisualizationMap,
  LensAppState,
} from '@kbn/lens-common';
import { coreMock } from '@kbn/core/public/mocks';
import type { DatasourceMock } from '../../mocks';
import {
  createMockVisualization,
  createMockDatasource,
  createExpressionRendererMock,
  mockStoreDeps,
  renderWithReduxStore,
} from '../../mocks';
import { inspectorPluginMock } from '@kbn/inspector-plugin/public/mocks';
import { uiActionsPluginMock } from '@kbn/ui-actions-plugin/public/mocks';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { expressionsPluginMock } from '@kbn/expressions-plugin/public/mocks';
import { mockDataPlugin } from '../../mocks';
import { setState } from '../../state_management';
import { getLensInspectorService } from '../../lens_inspector_service';
import { createIndexPatternServiceMock } from '../../mocks/data_views_service_mock';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import type { EventAnnotationServiceType } from '@kbn/event-annotation-plugin/public';
import { EditorFrameServiceProvider } from '../editor_frame_service_context';

function wrapDataViewsContract() {
  const dataViewsContract = dataViewPluginMocks.createStartContract();
  return {
    ...dataViewsContract,
    getIdsWithTitle: jest.fn(async () => [
      { id: '1', title: 'IndexPatternTitle' },
      { id: '2', title: 'OtherIndexPatternTitle' },
    ]),
  };
}

function getDefaultProps() {
  const defaultProps = {
    store: {
      save: jest.fn(),
      load: jest.fn(),
    },
    redirectTo: jest.fn(),
    onError: jest.fn(),
    onChange: jest.fn(),
    dateRange: { fromDate: '', toDate: '' },
    query: { query: '', language: 'lucene' },
    core: coreMock.createStart(),
    plugins: {
      uiActions: uiActionsPluginMock.createStartContract(),
      data: mockDataPlugin(),
      expressions: expressionsPluginMock.createStartContract(),
      charts: chartPluginMock.createStartContract(),
      dataViews: wrapDataViewsContract(),
      eventAnnotationService: {} as EventAnnotationServiceType,
    },
    palettes: chartPluginMock.createPaletteRegistry(),
    lensInspector: getLensInspectorService(inspectorPluginMock.createStartContract()),
    showNoDataPopover: jest.fn(),
    indexPatternService: createIndexPatternServiceMock(),
    getUserMessages: () => [],
    addUserMessages: () => () => {},
    ExpressionRenderer: createExpressionRendererMock(),
  };
  return defaultProps;
}

describe('editor_frame', () => {
  let mockVisualization: jest.Mocked<Visualization>;
  let mockDatasource: DatasourceMock;

  let mockVisualization2: jest.Mocked<Visualization>;
  let mockDatasource2: DatasourceMock;

  let visualizationMap: VisualizationMap;
  let datasourceMap: DatasourceMap;

  beforeEach(() => {
    mockVisualization = {
      ...createMockVisualization(),
      FlyoutToolbarComponent: jest.fn(() => <div />),
    };

    mockVisualization2 = createMockVisualization('testVis2', ['second']);

    mockDatasource = createMockDatasource();
    mockDatasource2 = createMockDatasource('textBased');
    mockDatasource.getLayers.mockReturnValue(['first']);
    mockDatasource.getDatasourceSuggestionsFromCurrentState.mockReturnValue([
      {
        state: {},
        table: {
          columns: [],
          isMultiRow: true,
          layerId: 'first',
          changeType: 'unchanged',
        },
        keptLayerIds: [],
      },
    ]);

    visualizationMap = {
      testVis: mockVisualization,
      testVis2: mockVisualization2,
    };

    datasourceMap = {
      formBased: mockDatasource,
      textBased: mockDatasource2,
    };
  });

  const renderEditorFrame = (
    propsOverrides: Partial<EditorFrameProps> = {},
    { preloadedStateOverrides }: { preloadedStateOverrides: Partial<LensAppState> } = {
      preloadedStateOverrides: {},
    }
  ) => {
    const { store, ...rtlRender } = renderWithReduxStore(
      <EditorFrameServiceProvider visualizationMap={visualizationMap} datasourceMap={datasourceMap}>
        <EditorFrame {...getDefaultProps()} {...propsOverrides} />
      </EditorFrameServiceProvider>,

      {},
      {
        preloadedState: {
          activeDatasourceId: 'formBased',
          visualization: {
            activeId: mockVisualization.id,
            state: 'initialState',
            selectedLayerId: 'layer1',
          },
          datasourceStates: {
            formBased: {
              isLoading: false,
              state: {
                internalState: 'datasourceState',
              },
            },
          },
          ...preloadedStateOverrides,
        },
        storeDeps: mockStoreDeps({ datasourceMap, visualizationMap }),
      }
    );

    const queryLayerPanel = () => screen.queryByTestId('lns-layerPanel-0');
    const queryWorkspacePanel = () => screen.queryByTestId('lnsWorkspace');
    const queryDataPanel = () => screen.queryByTestId('lnsDataPanelWrapper');

    const queryVisualizationToolbar = () => screen.queryByTestId('lnsVisualizationToolbar');
    const queryVisualizationToolbarArea = () => screen.queryByTestId('lnsVisualizationToolbarArea');

    return {
      ...rtlRender,
      store,
      queryLayerPanel,
      queryWorkspacePanel,
      queryDataPanel,
      queryVisualizationToolbar,
      queryVisualizationToolbarArea,
      simulateLoadingDatasource: () =>
        store.dispatch(
          setState({
            datasourceStates: {
              formBased: {
                isLoading: false,
                state: {
                  internalState: 'datasourceState',
                },
              },
            },
          })
        ),
    };
  };

  describe('initialization', () => {
    it('should render workspace panel, data panel and layer panel when all datasources are initialized', async () => {
      const {
        queryWorkspacePanel,
        queryDataPanel,
        queryLayerPanel,
        queryVisualizationToolbar,
        simulateLoadingDatasource,
      } = renderEditorFrame(undefined, {
        preloadedStateOverrides: {
          datasourceStates: {
            formBased: {
              isLoading: true,
              state: {
                internalState: 'datasourceState',
              },
            },
          },
        },
      });

      expect(mockVisualization.getConfiguration).not.toHaveBeenCalled();

      expect(queryWorkspacePanel()).not.toBeInTheDocument();
      expect(queryDataPanel()).not.toBeInTheDocument();
      expect(queryLayerPanel()).not.toBeInTheDocument();
      expect(queryVisualizationToolbar()).not.toBeInTheDocument();

      act(() => {
        simulateLoadingDatasource();
      });

      expect(mockVisualization.getConfiguration).toHaveBeenCalledWith(
        expect.objectContaining({ state: 'initialState' })
      );

      expect(queryWorkspacePanel()).toBeInTheDocument();
      expect(queryDataPanel()).toBeInTheDocument();
      expect(queryLayerPanel()).toBeInTheDocument();
      expect(queryVisualizationToolbar()).toBeInTheDocument();
    });

    it('should render the resulting expression using the expression renderer', async () => {
      renderEditorFrame();
      expect(screen.getByTestId('lnsExpressionRenderer')).toHaveTextContent(
        'datasource_expression | testVis'
      );
    });

    it('should render the visualization toolbar for a single-layer visualization', () => {
      const { queryVisualizationToolbar, queryVisualizationToolbarArea } = renderEditorFrame();

      expect(queryVisualizationToolbarArea()).toBeInTheDocument();
      expect(queryVisualizationToolbar()).toBeInTheDocument();
    });

    it('should not render the toolbar area when the visualization has no toolbar or add-layer button', () => {
      visualizationMap = {
        testVis: mockVisualization2,
      };
      const { queryVisualizationToolbar, queryVisualizationToolbarArea } = renderEditorFrame(
        undefined,
        {
          preloadedStateOverrides: {
            visualization: {
              activeId: mockVisualization2.id,
              state: 'initialState',
              selectedLayerId: 'layer1',
            },
          },
        }
      );

      expect(queryVisualizationToolbarArea()).not.toBeInTheDocument();
      expect(queryVisualizationToolbar()).not.toBeInTheDocument();
    });
  });

  describe('state update', () => {
    it('should re-render config panel after state update', async () => {
      const { store } = renderEditorFrame();
      const updatedState = 'updatedVisState';

      act(() => {
        store.dispatch(
          setState({
            visualization: {
              activeId: mockVisualization.id,
              state: updatedState,
              selectedLayerId: null,
            },
          })
        );
      });

      expect(mockVisualization.getConfiguration).toHaveBeenCalledTimes(4);
      expect(mockVisualization.getConfiguration).toHaveBeenLastCalledWith(
        expect.objectContaining({
          state: updatedState,
        })
      );
    });

    it('should re-render data panel after state update', async () => {
      renderEditorFrame();

      const setDatasourceState = (mockDatasource.DataPanelComponent as jest.Mock).mock.calls[0][0]
        .setState;

      mockDatasource.DataPanelComponent.mockClear();

      const updatedState = {
        title: 'shazm',
      };

      act(() => {
        setDatasourceState(updatedState);
      });

      expect(mockDatasource.DataPanelComponent).toHaveBeenCalledTimes(1);
      expect(mockDatasource.DataPanelComponent).toHaveBeenLastCalledWith(
        expect.objectContaining({
          state: updatedState,
        })
      );
    });

    it('should re-render config panel with updated datasource api after datasource state update', async () => {
      renderEditorFrame();

      const updatedPublicAPI: DatasourcePublicAPI = {
        datasourceId: 'formBased',
        getOperationForColumnId: jest.fn(),
        getTableSpec: jest.fn(),
        getVisualDefaults: jest.fn(),
        getSourceId: jest.fn(),
        getFilters: jest.fn(),
        getMaxPossibleNumValues: jest.fn(),
        isTextBasedLanguage: jest.fn(() => false),
        hasDefaultTimeField: jest.fn(() => true),
      };
      mockDatasource.getPublicAPI.mockReturnValue(updatedPublicAPI);
      mockVisualization.getConfiguration.mockClear();

      const setDatasourceState = (mockDatasource.DataPanelComponent as jest.Mock).mock.calls[0][0]
        .setState;

      act(() => {
        setDatasourceState('newState');
      });

      expect(mockVisualization.getConfiguration).toHaveBeenCalledTimes(2);
      expect(mockVisualization.getConfiguration).toHaveBeenCalledWith(
        expect.objectContaining({
          frame: expect.objectContaining({
            datasourceLayers: {
              first: updatedPublicAPI,
            },
          }),
        })
      );
    });
  });

  describe('datasource public api communication', () => {
    it('should give access to the datasource state in the datasource factory function', async () => {
      renderEditorFrame();

      expect(mockDatasource.getPublicAPI).toHaveBeenCalledWith({
        state: { internalState: 'datasourceState' },
        layerId: 'first',
        indexPatterns: {},
      });
    });
  });

  describe('suggestions', () => {
    it('should fetch suggestions of currently active datasource', async () => {
      renderEditorFrame();
      expect(mockDatasource.getDatasourceSuggestionsFromCurrentState).toHaveBeenCalled();
      expect(mockDatasource2.getDatasourceSuggestionsFromCurrentState).not.toHaveBeenCalled();
    });

    it('should fetch suggestions of all visualizations', async () => {
      renderEditorFrame();

      expect(mockVisualization.getSuggestions).toHaveBeenCalled();
      expect(mockVisualization2.getSuggestions).toHaveBeenCalled();
    });

    it('should display top 5 suggestions in descending order', async () => {
      visualizationMap = {
        testVis: {
          ...mockVisualization,
          getSuggestions: () => [
            {
              score: 0.1,
              state: {},
              title: 'Suggestion6',
              previewIcon: 'empty',
            },
            {
              score: 0.5,
              state: {},
              title: 'Suggestion3',
              previewIcon: 'empty',
            },
            {
              score: 0.7,
              state: {},
              title: 'Suggestion2',
              previewIcon: 'empty',
            },
            {
              score: 0.8,
              state: {},
              title: 'Suggestion1',
              previewIcon: 'empty',
            },
          ],
        },
        testVis2: {
          ...mockVisualization,
          getSuggestions: () => [
            {
              score: 0.4,
              state: {},
              title: 'Suggestion5',
              previewIcon: 'empty',
            },
            {
              score: 0.45,
              state: {},
              title: 'Suggestion4',
              previewIcon: 'empty',
            },
          ],
        },
      };

      renderEditorFrame();

      expect(
        within(screen.getByTestId('lnsSuggestionsPanel'))
          .getAllByTestId('lnsSuggestion')
          .map((el) => el.textContent)
      ).toEqual([
        'Current visualization',
        'Suggestion1',
        'Suggestion2',
        'Suggestion3',
        'Suggestion4',
        'Suggestion5',
      ]);
    });

    it('should switch to suggested visualization', async () => {
      mockDatasource.getLayers.mockReturnValue(['first', 'second', 'third']);
      const newDatasourceState = {};
      const suggestionVisState = { suggested: true };

      visualizationMap = {
        testVis: {
          ...mockVisualization,
          getSuggestions: () => [
            {
              score: 0.8,
              state: suggestionVisState,
              title: 'Suggestion1',
              previewIcon: 'empty',
            },
          ],
        },
        testVis2: mockVisualization2,
      };

      renderEditorFrame();
      await userEvent.click(screen.getByLabelText(/Suggestion1/i));

      expect(mockVisualization.getConfiguration).toHaveBeenLastCalledWith(
        expect.objectContaining({
          state: suggestionVisState,
        })
      );
      expect(mockDatasource.DataPanelComponent).toHaveBeenLastCalledWith(
        expect.objectContaining({
          state: newDatasourceState,
        })
      );
    });
  });
});
