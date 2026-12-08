/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useContext } from 'react';
import '@testing-library/jest-dom';
import { act, render } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import {
  ACTION_INSPECT_PANEL,
  EmbeddableRendererContext,
  type QuickActionIds,
} from '@kbn/embeddable-plugin/public';
import { LensWrapper } from './lens_wrapper';
import type { LensWrapperProps } from './lens_wrapper';
import { ESQLVariableType } from '@kbn/esql-types';
import { useLensExtraActions } from './hooks/use_lens_extra_actions';
import { ChartLoadedContextProvider } from '../../context/chart_loaded_context';
import {
  ACTION_COPY_TO_DASHBOARD,
  ACTION_EXPLORE_IN_DISCOVER_TAB,
  ACTION_VIEW_DETAILS,
} from '../../common/constants';

// Mock the EmbeddableComponent
const mockEmbeddableComponent = jest.fn((props) => (
  <div data-test-subj="embeddable-component" data-title-highlight={props.titleHighlight}>
    Mock EmbeddableComponent
  </div>
));

// Mock useLensExtraActions
jest.mock('./hooks/use_lens_extra_actions', () => ({
  useLensExtraActions: jest.fn(() => []),
}));

const useLensExtraActionsMock = useLensExtraActions as jest.MockedFunction<
  typeof useLensExtraActions
>;

describe('LensWrapper', () => {
  const mockLensProps = {
    attributes: {
      title: 'Test Chart',
      visualizationType: 'bar',
      state: {
        datasourceStates: {},
        visualization: {},
        query: { query: '', language: 'kuery' },
        filters: [],
      },
      references: [],
    },
    timeRange: {
      from: 'now-15m',
      to: 'now',
    },
  };

  const mockServices = {
    lens: {
      EmbeddableComponent: mockEmbeddableComponent,
    },
  };

  const defaultProps: LensWrapperProps = {
    lensProps: mockLensProps,
    services: mockServices as any,
    abortController: undefined,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('titleHighlight prop', () => {
    it('passes titleHighlight prop to EmbeddableComponent', () => {
      const { getByTestId } = render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} titleHighlight="cpu" />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({
          titleHighlight: 'cpu',
        }),
        expect.anything()
      );

      const embeddableElement = getByTestId('embeddable-component');
      expect(embeddableElement).toHaveAttribute('data-title-highlight', 'cpu');
    });

    it('passes multiple title highlights to EmbeddableComponent', () => {
      render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} titleHighlight={['system', 'usage']} />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({
          titleHighlight: ['system', 'usage'],
        }),
        expect.anything()
      );
    });

    it('passes xyOverlayProviders to EmbeddableComponent', () => {
      render(
        <EuiThemeProvider>
          <LensWrapper
            {...defaultProps}
            xyOverlayProviders={{ 'metricsExemplars.exemplars': false }}
          />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({
          xyOverlayProviders: { 'metricsExemplars.exemplars': false },
        }),
        expect.anything()
      );
    });

    it('passes xyOverlayProviders when undefined', () => {
      render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({ xyOverlayProviders: undefined }),
        expect.anything()
      );
    });

    it('passes titleHighlight when undefined', () => {
      render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({
          titleHighlight: undefined,
        }),
        expect.anything()
      );
    });

    it('passes titleHighlight along with other props to EmbeddableComponent', () => {
      render(
        <EuiThemeProvider>
          <LensWrapper
            {...defaultProps}
            titleHighlight="memory"
            syncTooltips={true}
            syncCursor={true}
          />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({
          titleHighlight: 'memory',
          syncTooltips: true,
          syncCursor: true,
          title: mockLensProps.attributes.title,
          withDefaultActions: true,
        }),
        expect.anything()
      );
    });
  });

  describe('header visibility', () => {
    it('header remains visible when titleHighlight is provided', () => {
      const { getByTestId } = render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} titleHighlight="cpu" />
        </EuiThemeProvider>
      );

      // Verify that the embeddable component is rendered (header will be rendered by EmbeddableComponent)
      expect(getByTestId('embeddable-component')).toBeInTheDocument();
    });

    it('does not hide .embPanel__header with CSS', () => {
      const { container } = render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} titleHighlight="cpu" />
        </EuiThemeProvider>
      );

      // Verify no CSS rules hiding the header
      const style = container.querySelector('style');
      if (style) {
        expect(style.textContent).not.toContain('.embPanel__header');
        expect(style.textContent).not.toContain('visibility: hidden');
      }
    });
  });

  describe('integration with EmbeddableComponent', () => {
    it('passes all required props to EmbeddableComponent', () => {
      const onBrushEnd = jest.fn();
      const onFilter = jest.fn();
      const abortController = new AbortController();

      render(
        <EuiThemeProvider>
          <LensWrapper
            {...defaultProps}
            titleHighlight="test"
            onBrushEnd={onBrushEnd}
            onFilter={onFilter}
            abortController={abortController}
          />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({
          titleHighlight: 'test',
          title: mockLensProps.attributes.title,
          ...mockLensProps,
          onBrushEnd,
          onFilter,
          abortController,
          withDefaultActions: true,
          disabledActions: [
            'ACTION_CUSTOMIZE_PANEL',
            'ACTION_EXPORT_CSV',
            'ACTION_FILTERS_NOTIFICATION',
            'ACTION_ESQL_NOTIFICATION',
            'alertRule',
          ],
        }),
        expect.anything()
      );
    });

    it('appends extraDisabledActions after the default disabled actions', () => {
      render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} extraDisabledActions={['ACTION_OPEN_IN_DISCOVER']} />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({
          disabledActions: [
            'ACTION_CUSTOMIZE_PANEL',
            'ACTION_EXPORT_CSV',
            'ACTION_FILTERS_NOTIFICATION',
            'ACTION_ESQL_NOTIFICATION',
            'alertRule',
            'ACTION_OPEN_IN_DISCOVER',
          ],
        }),
        expect.anything()
      );
    });

    it('wraps EmbeddableComponent in EmbeddableRendererContext', () => {
      const { getByTestId } = render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} titleHighlight="test" />
        </EuiThemeProvider>
      );

      // The component should be wrapped in the context provider
      expect(getByTestId('embeddable-component')).toBeInTheDocument();
    });

    it('checks if  LensProps fields are passed to EmbeddableComponent', () => {
      const lensProps = {
        ...mockLensProps,
        id: 'chart-1',
        viewMode: 'view' as const,
        esqlVariables: [{ key: 'k', value: 'v', type: ESQLVariableType.VALUES }],
        noPadding: true,
        searchSessionId: 'session-abc',
        executionContext: { description: 'test ctx' },
        lastReloadRequestTime: 123456,
        userMessages: [{ message: 'test message', type: 'info' }],
        description: 'A chart description',
      };

      render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} lensProps={lensProps as any} />
        </EuiThemeProvider>
      );

      expect(mockEmbeddableComponent).toHaveBeenCalledWith(
        expect.objectContaining({
          id: lensProps.id,
          viewMode: lensProps.viewMode,
          timeRange: lensProps.timeRange,
          attributes: lensProps.attributes,
          esqlVariables: lensProps.esqlVariables,
          noPadding: lensProps.noPadding,
          searchSessionId: lensProps.searchSessionId,
          executionContext: lensProps.executionContext,
          lastReloadRequestTime: lensProps.lastReloadRequestTime,
          userMessages: lensProps.userMessages,
          description: lensProps.description,
          title: lensProps.attributes.title,
        }),
        expect.anything()
      );
    });
  });

  describe('quick-action view list', () => {
    function renderAndCaptureViewList(props: Partial<LensWrapperProps>): string[] | undefined {
      let captured: string[] | undefined;
      function ContextSnoop() {
        const value = useContext(EmbeddableRendererContext);
        captured = value?.quickActions?.view as string[] | undefined;
        return null;
      }

      mockEmbeddableComponent.mockImplementationOnce(() => <ContextSnoop />);

      render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} {...props} />
        </EuiThemeProvider>
      );

      return captured;
    }

    it('falls back to [Explore, openInspector] when quickActionIds is not provided', () => {
      const view = renderAndCaptureViewList({});

      expect(view).toEqual([ACTION_EXPLORE_IN_DISCOVER_TAB, ACTION_INSPECT_PANEL]);
    });

    it('uses caller-provided quickActionIds verbatim', () => {
      const ids: QuickActionIds = [
        ACTION_EXPLORE_IN_DISCOVER_TAB,
        ACTION_VIEW_DETAILS,
        ACTION_COPY_TO_DASHBOARD,
        ACTION_INSPECT_PANEL,
      ];

      const view = renderAndCaptureViewList({ quickActionIds: ids });

      expect(view).toEqual(ids);
    });

    it('does not auto-promote actions to the visible row just because a handler is wired', () => {
      const view = renderAndCaptureViewList({
        onViewDetails: jest.fn(),
      });

      expect(view).toEqual([ACTION_EXPLORE_IN_DISCOVER_TAB, ACTION_INSPECT_PANEL]);
    });
  });

  describe('onChartLoaded', () => {
    const tablesWithRows = { tables: { tables: { layer1: { rows: [{ a: 1 }] } } } };
    const tablesWithoutRows = { tables: { tables: { layer1: { rows: [] } } } };

    const renderWithOnChartLoaded = (onChartLoaded?: () => void) => {
      render(
        <EuiThemeProvider>
          <ChartLoadedContextProvider onChartLoaded={onChartLoaded}>
            <LensWrapper {...defaultProps} />
          </ChartLoadedContextProvider>
        </EuiThemeProvider>
      );

      return mockEmbeddableComponent.mock.calls[0][0].onLoad;
    };

    it('reports a chart which finished loading with data', () => {
      const onChartLoaded = jest.fn();
      const onLoad = renderWithOnChartLoaded(onChartLoaded);

      onLoad(true, tablesWithRows);
      expect(onChartLoaded).not.toHaveBeenCalled();

      onLoad(false, tablesWithRows);
      expect(onChartLoaded).toHaveBeenCalledTimes(1);
    });

    it('reports a chart when only one of several layers has data', () => {
      const onChartLoaded = jest.fn();
      const onLoad = renderWithOnChartLoaded(onChartLoaded);

      onLoad(false, {
        tables: { tables: { layer1: { rows: [] }, layer2: { rows: [{ a: 1 }] } } },
      });
      expect(onChartLoaded).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['tables without rows', tablesWithoutRows],
      ['no adapters', undefined],
    ])('does not report a chart which finished loading with %s', (_, adapters) => {
      const onChartLoaded = jest.fn();
      const onLoad = renderWithOnChartLoaded(onChartLoaded);

      onLoad(false, adapters);
      expect(onChartLoaded).not.toHaveBeenCalled();
    });

    it('uses the latest callback for a load of a later search', () => {
      const first = jest.fn();
      const second = jest.fn();
      const renderWrapper = (onChartLoaded: () => void) => (
        <EuiThemeProvider>
          <ChartLoadedContextProvider onChartLoaded={onChartLoaded}>
            <LensWrapper {...defaultProps} />
          </ChartLoadedContextProvider>
        </EuiThemeProvider>
      );
      const { rerender } = render(renderWrapper(first));
      const onLoad = mockEmbeddableComponent.mock.calls[0][0].onLoad;

      rerender(renderWrapper(second));
      onLoad(false, tablesWithRows);

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });

    it('does not fail without a callback', () => {
      const onLoad = renderWithOnChartLoaded();

      expect(() => onLoad(false, tablesWithRows)).not.toThrow();
    });
  });

  describe('handleExploreInDiscoverTab', () => {
    function captureExploreHandler(): { handler: (() => void) | undefined } {
      const captured: { handler: (() => void) | undefined } = { handler: undefined };
      useLensExtraActionsMock.mockImplementation((actions) => {
        captured.handler = actions.exploreInDiscoverTab?.onClick;
        return [];
      });
      return captured;
    }

    it('resolves esqlVariables from lensProps before calling onExploreInDiscoverTab', () => {
      const captured = captureExploreHandler();
      const onExploreInDiscoverTab = jest.fn();

      render(
        <EuiThemeProvider>
          <LensWrapper
            {...defaultProps}
            lensProps={{
              ...mockLensProps,
              esqlVariables: [{ key: 'event_type', value: 'Bad', type: ESQLVariableType.VALUES }],
              isApproximate: true,
              attributes: {
                ...mockLensProps.attributes,
                state: {
                  ...mockLensProps.attributes.state,
                  datasourceStates: {
                    textBased: {
                      layers: {
                        layer1: {
                          query: { esql: 'FROM traces-apm* | WHERE ?event_type == "Bad"' },
                          columns: [],
                        },
                      },
                    },
                  },
                },
              },
            }}
            onExploreInDiscoverTab={onExploreInDiscoverTab}
          />
        </EuiThemeProvider>
      );

      act(() => {
        captured.handler?.();
      });

      expect(onExploreInDiscoverTab).toHaveBeenCalledWith(
        expect.objectContaining({
          query: { esql: 'FROM traces-apm* | WHERE "Bad" == "Bad"' },
          tabLabel: mockLensProps.attributes.title,
          timeRange: mockLensProps.timeRange,
          isApproximate: true,
        })
      );
    });

    it('passes non-esql queries through unchanged', () => {
      const captured = captureExploreHandler();
      const onExploreInDiscoverTab = jest.fn();

      render(
        <EuiThemeProvider>
          <LensWrapper {...defaultProps} onExploreInDiscoverTab={onExploreInDiscoverTab} />
        </EuiThemeProvider>
      );

      act(() => {
        captured.handler?.();
      });

      expect(onExploreInDiscoverTab).toHaveBeenCalledWith(
        expect.objectContaining({
          query: mockLensProps.attributes.state.query,
        })
      );
    });
  });
});
