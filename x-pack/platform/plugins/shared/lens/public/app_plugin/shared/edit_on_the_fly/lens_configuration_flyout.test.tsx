/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

import type { Query, AggregateQuery } from '@kbn/es-query';
import { coreMock } from '@kbn/core/public/mocks';
import { MockChromeContextProvider } from '@kbn/core-chrome-browser-context-mocks';

import { renderWithReduxStore } from '../../../mocks';
import { mockVisualizationMap, mockDatasourceMap, mockDataPlugin } from '../../../mocks';
import type { LensPluginStartDependencies } from '../../../plugin';
import { createMockStartDependencies } from '../../../editor_frame_service/mocks';
import { EditorFrameServiceProvider } from '../../../editor_frame_service/editor_frame_service_context';
import { LensEditConfigurationFlyout } from './lens_configuration_flyout';
import type { EditConfigPanelProps } from './types';
import type { TypedLensSerializedState } from '@kbn/lens-common';
import { LENS_LAYER_TYPES } from '@kbn/lens-common';
import * as getApplicationUserMessagesModule from '../../get_application_user_messages';
import { coreContextMock } from '@kbn/core-base-browser/mocks';
import { CoreEnvContextProvider } from '@kbn/react-kibana-context-env';
import { trackCreateUiCounterEvents } from '../../../lens_ui_telemetry';
import { LENS_ESQL_CONVERSION_EVENT_TYPE } from '../../../lens_ui_telemetry/esql_conversion_events';
import { getLensFeatureFlags } from '../../../get_feature_flags';
import { useEsqlConversionCheck } from './use_esql_conversion_check';

jest.mock('../../../lens_ui_telemetry', () => ({
  ...jest.requireActual('../../../lens_ui_telemetry'),
  trackCreateUiCounterEvents: jest.fn(),
}));

jest.mock('../../../get_feature_flags', () => ({
  getLensFeatureFlags: jest.fn(() => ({ enableEsqlConversion: false })),
}));

jest.mock('./use_esql_conversion_check', () => {
  const actual = jest.requireActual('./use_esql_conversion_check');
  return { ...actual, useEsqlConversionCheck: jest.fn(actual.useEsqlConversionCheck) };
});

const createAddContextMock = () => {
  return jest.fn().mockImplementation((element) => (
    <MockChromeContextProvider>
      <CoreEnvContextProvider value={coreContextMock.create().env}>
        {element}
      </CoreEnvContextProvider>
    </MockChromeContextProvider>
  ));
};

jest.mock('../../../data_views_service/create_esql_ad_hoc_data_view', () => ({
  createEsqlAdHocDataView: jest.fn().mockResolvedValue({}),
}));

jest.mock('@kbn/esql-utils', () => {
  return {
    getIndexPatternFromESQLQuery: jest.fn().mockReturnValue('index1'),
    formatESQLColumns: jest.fn().mockReturnValue([
      {
        name: '@timestamp',
        id: '@timestamp',
        meta: {
          type: 'date',
        },
      },
      {
        name: 'bytes',
        id: 'bytes',
        meta: {
          type: 'number',
        },
      },
      {
        name: 'memory',
        id: 'memory',
        meta: {
          type: 'number',
        },
      },
    ]),
  };
});

// Shared state object for reference equality in isEqual comparisons
const mockFormBasedState = { layers: {} };
// Different state to simulate changes detected
const mockFormBasedStateChanged = { layers: { layer1: {} } };

const lensAttributes = {
  title: 'test',
  visualizationType: 'testVis',
  state: {
    datasourceStates: {
      formBased: mockFormBasedStateChanged,
    },
    visualization: {},
    filters: [],
    query: {
      esql: 'from index1 | limit 10',
    },
  },
  filters: [],
  query: {
    esql: 'from index1 | limit 10',
  },
  references: [],
} as unknown as TypedLensSerializedState['attributes'];
// Structurally text-based variant: the ES|QL query lives on the text-based
// datasource layer, the top-level slot stays empty (see `isTextBasedAttributes`)
const mockTextBasedState = {
  layers: {
    layer1: { query: { esql: 'from index1 | limit 10' }, columns: [] },
  },
};
// Different layer query so the flyout detects pending changes (mirrors
// `mockFormBasedStateChanged` for the form-based fixture)
const mockTextBasedStateChanged = {
  layers: {
    layer1: { query: { esql: 'from index1' }, columns: [] },
  },
};
const esqlLensAttributes = {
  ...lensAttributes,
  state: {
    ...lensAttributes.state,
    query: undefined,
    datasourceStates: {
      textBased: mockTextBasedStateChanged,
    },
  },
} as unknown as TypedLensSerializedState['attributes'];

const mockStartDependencies =
  createMockStartDependencies() as unknown as LensPluginStartDependencies;

jest.spyOn(getApplicationUserMessagesModule, 'useApplicationUserMessages');

const data = {
  ...mockDataPlugin(),
  search: {
    ...mockDataPlugin().search,
    esql: jest.fn().mockResolvedValue({
      rawResponse: {
        columns: [
          {
            name: '@timestamp',
            id: '@timestamp',
            meta: {
              type: 'date',
            },
          },
          {
            name: 'bytes',
            id: 'bytes',
            meta: {
              type: 'number',
            },
          },
          {
            name: 'memory',
            id: 'memory',
            meta: {
              type: 'number',
            },
          },
        ],
        values: [],
      },
    }),
  },
  query: {
    ...mockDataPlugin().query,
    timefilter: {
      ...mockDataPlugin().query.timefilter,
      timefilter: {
        ...mockDataPlugin().query.timefilter.timefilter,
        getTime: jest.fn(() => ({
          from: 'now-2m',
          to: 'now',
        })),
        getAbsoluteTime: jest.fn(() => ({
          from: '2021-01-10T04:00:00.000Z',
          to: '2021-01-10T04:00:00.000Z',
        })),
      },
    },
  },
};
const startDependencies = {
  ...mockStartDependencies,
  data,
};
const datasourceMap = mockDatasourceMap();
const visualizationMap = mockVisualizationMap();

const expectToBeEUIAriaDisabledButton = (element: HTMLElement) => {
  expect(element).toHaveClass('euiButton');
  expect(element).toHaveAttribute('type', 'button');
  expect(element).toHaveAttribute('aria-disabled', 'true');
};

jest.setTimeout(60_000);

describe('LensEditConfigurationFlyout', () => {
  async function renderConfigFlyout(
    propsOverrides: Partial<EditConfigPanelProps> = {},
    query?: Query | AggregateQuery,
    stateOverrides: {
      hideTextBasedEditor?: boolean;
      datasourceStates?: Record<string, { isLoading: boolean; state: unknown }>;
      activeDatasourceId?: string;
    } = {}
  ) {
    const mockCoreStart = coreMock.createStart();
    mockCoreStart.rendering.addContext = createAddContextMock();
    const { container, ...rest } = renderWithReduxStore(
      <EditorFrameServiceProvider visualizationMap={visualizationMap} datasourceMap={datasourceMap}>
        {mockCoreStart.rendering.addContext(
          <LensEditConfigurationFlyout
            attributes={lensAttributes}
            updatePanelState={jest.fn()}
            coreStart={mockCoreStart}
            startDependencies={startDependencies}
            closeFlyout={jest.fn()}
            onApply={jest.fn()}
            onCancel={jest.fn()}
            {...propsOverrides}
          />
        )}
      </EditorFrameServiceProvider>,
      {},
      {
        preloadedState: {
          datasourceStates: {
            formBased: {
              isLoading: false,
              state: mockFormBasedState,
            },
            textBased: {
              isLoading: false,
              state: mockTextBasedState,
            },
          },
          activeDatasourceId: 'formBased',
          query: query as Query,
          visualization: {
            state: {},
            activeId: 'testVis',
            selectedLayerId: 'layer1',
          },
          ...stateOverrides,
        },
      }
    );
    await waitFor(() => container.querySelector('lnsEditFlyoutBody'));
    return { container, ...rest };
  }

  describe.each([false, true])('helper layers with ES|QL=%s', (isEsql) => {
    it.each([LENS_LAYER_TYPES.REFERENCELINE, LENS_LAYER_TYPES.ANNOTATIONS])(
      'renders %s configuration without the visualization parameters accordion',
      async (layerType) => {
        const getLayerTypeMock = jest.mocked(visualizationMap.testVis.getLayerType);
        const originalImplementation = getLayerTypeMock.getMockImplementation();
        getLayerTypeMock.mockReturnValue(layerType);
        try {
          await renderConfigFlyout(
            { attributes: isEsql ? esqlLensAttributes : lensAttributes },
            isEsql ? { esql: 'from index1 | limit 10' } : undefined,
            { activeDatasourceId: isEsql ? 'textBased' : 'formBased' }
          );
          expect(screen.queryByText('Visualization parameters')).not.toBeInTheDocument();
          expect(screen.getByTestId('lns-layerPanel-0')).toBeInTheDocument();
          expect(screen.queryByTestId('InlineEditingSuggestions')).not.toBeInTheDocument();
        } finally {
          getLayerTypeMock.mockImplementation(originalImplementation!);
        }
      }
    );
  });

  it('retains the visualization parameters accordion for data layers', async () => {
    await renderConfigFlyout();
    expect(screen.getByText('Visualization parameters')).toBeInTheDocument();
    expect(screen.getByTestId('InlineEditingSuggestions')).toBeInTheDocument();
  });

  it('should display the header and the link to editor if necessary props are given', async () => {
    const navigateToLensEditorSpy = jest.fn();
    await renderConfigFlyout({
      displayFlyoutHeader: true,
      navigateToLensEditor: navigateToLensEditorSpy,
    });
    expect(screen.getByTestId('editFlyoutHeader')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('navigateToLensEditorLink'));
    expect(navigateToLensEditorSpy).toHaveBeenCalled();
  });

  it('should display the header title correctly for a newly created panel', async () => {
    await renderConfigFlyout({
      displayFlyoutHeader: true,
      isNewPanel: true,
    });
    expect(screen.getByTestId('inlineEditingFlyoutLabel').textContent).toBe('Configuration');
  });

  it('should call the closeFlyout callback if cancel button is clicked', async () => {
    const closeFlyoutSpy = jest.fn();

    await renderConfigFlyout({
      closeFlyout: closeFlyoutSpy,
    });
    expect(screen.getByTestId('lns-layerPanel-0')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('cancelFlyoutButton'));
    expect(closeFlyoutSpy).toHaveBeenCalled();
  });

  it('should cancel editing when the header close button is clicked', async () => {
    const closeFlyoutSpy = jest.fn();
    const onCancelSpy = jest.fn();

    await renderConfigFlyout({
      closeFlyout: closeFlyoutSpy,
      onCancel: onCancelSpy,
      displayFlyoutHeader: true,
    });
    await userEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

    expect(onCancelSpy).toHaveBeenCalledTimes(1);
    expect(closeFlyoutSpy).toHaveBeenCalledTimes(1);
  });

  it('should cancel editing when Escape is pressed', async () => {
    const closeFlyoutSpy = jest.fn();
    const onCancelSpy = jest.fn();

    await renderConfigFlyout({
      closeFlyout: closeFlyoutSpy,
      onCancel: onCancelSpy,
    });
    await userEvent.keyboard('{Escape}');

    expect(onCancelSpy).toHaveBeenCalledTimes(1);
    expect(closeFlyoutSpy).toHaveBeenCalledTimes(1);
  });

  it('should call the updatePanelState callback if cancel button is clicked', async () => {
    const updatePanelStateSpy = jest.fn();
    await renderConfigFlyout({
      updatePanelState: updatePanelStateSpy,
    });
    expect(screen.getByTestId('lns-layerPanel-0')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('cancelFlyoutButton'));
    expect(updatePanelStateSpy).toHaveBeenCalled();
  });

  it('should restore all previous datasource states on cancel, not only the active one', async () => {
    const updatePanelStateSpy = jest.fn();
    const multiDatasourceAttributes = {
      ...lensAttributes,
      state: {
        ...lensAttributes.state,
        datasourceStates: {
          formBased: mockFormBasedState,
          textBased: mockTextBasedStateChanged,
        },
      },
    } as unknown as TypedLensSerializedState['attributes'];

    await renderConfigFlyout({
      attributes: multiDatasourceAttributes,
      updatePanelState: updatePanelStateSpy,
    });
    await userEvent.click(screen.getByTestId('cancelFlyoutButton'));

    expect(updatePanelStateSpy).toHaveBeenCalledWith(
      mockTextBasedStateChanged,
      expect.anything(),
      undefined,
      'textBased',
      {
        formBased: { isLoading: false, state: mockFormBasedState },
        textBased: { isLoading: false, state: mockTextBasedStateChanged },
      }
    );
  });

  it('should call the updateByRefInput callback with savedObjectId and previous attributes if cancel button is clicked and savedObjectId exists', async () => {
    const updateByRefInputSpy = jest.fn();

    await renderConfigFlyout({
      closeFlyout: jest.fn(),
      updateByRefInput: updateByRefInputSpy,
      savedObjectId: 'id',
    });
    await userEvent.click(screen.getByTestId('cancelFlyoutButton'));
    expect(updateByRefInputSpy).toHaveBeenCalledWith('id', lensAttributes);
  });

  it('should call the saveByRef and updateByRefInput with the current attributes when apply button is clicked and savedObjectId exists', async () => {
    const updateByRefInputSpy = jest.fn();
    const saveByRefSpy = jest.fn();

    await renderConfigFlyout({
      closeFlyout: jest.fn(),
      updateByRefInput: updateByRefInputSpy,
      savedObjectId: 'id',
      saveByRef: saveByRefSpy,
    });
    await userEvent.click(screen.getByTestId('applyFlyoutButton'));
    expect(saveByRefSpy).toHaveBeenCalled();
    expect(updateByRefInputSpy).toHaveBeenCalledWith(
      'id',
      expect.objectContaining({
        title: 'test',
        visualizationType: 'testVis',
      })
    );
  });

  it('should call the onApplyCb callback if apply button is clicked', async () => {
    const onApplyCbSpy = jest.fn();

    await renderConfigFlyout(
      {
        closeFlyout: jest.fn(),
        onApply: onApplyCbSpy,
        attributes: esqlLensAttributes,
      },
      { esql: 'from index1 | limit 10' }
    );
    await userEvent.click(screen.getByTestId('applyFlyoutButton'));
    expect(onApplyCbSpy).toHaveBeenCalledWith({
      title: 'test',
      visualizationType: 'testVis',
      state: {
        adHocDataViews: {},
        internalReferences: [],
        // the empty formBased state is dropped so consumers don't misdetect the
        // chart's datasource from serialized attributes
        datasourceStates: { textBased: mockTextBasedState },
        visualization: {},
        filters: [],
      },
      filters: [],
      query: { esql: 'from index1 | limit 10' },
      // references from non-adhoc data views are kept even in ES|QL mode so that
      // form-based layers (reference lines, query annotations) keep their data view
      references: [
        { type: 'index-pattern', id: 'mockip', name: 'mockip' },
        { type: 'index-pattern', id: 'mockip', name: 'mockip' },
      ],
    });
  });

  describe('create telemetry', () => {
    beforeEach(() => {
      jest.mocked(trackCreateUiCounterEvents).mockClear();
    });

    const dashboardParentApi = { executionContext: { type: 'dashboard' } };

    it('should track an ES|QL creation when a new panel is applied', async () => {
      await renderConfigFlyout(
        { isNewPanel: true, parentApi: dashboardParentApi, attributes: esqlLensAttributes },
        { esql: 'from index1 | limit 10' }
      );
      await userEvent.click(screen.getByTestId('applyFlyoutButton'));
      expect(trackCreateUiCounterEvents).toHaveBeenCalledTimes(1);
      expect(trackCreateUiCounterEvents).toHaveBeenCalledWith('esql', 'dashboards');
    });

    it('should track a DSL creation when a new form-based panel is applied', async () => {
      await renderConfigFlyout({ isNewPanel: true, parentApi: dashboardParentApi }, undefined, {
        datasourceStates: {
          formBased: { isLoading: false, state: mockFormBasedStateChanged },
          textBased: { isLoading: false, state: { layers: {} } },
        },
      });
      await userEvent.click(screen.getByTestId('applyFlyoutButton'));
      expect(trackCreateUiCounterEvents).toHaveBeenCalledTimes(1);
      expect(trackCreateUiCounterEvents).toHaveBeenCalledWith('dsl', 'dashboards');
    });

    it('should not track a creation when an existing panel is applied', async () => {
      await renderConfigFlyout(
        { attributes: esqlLensAttributes },
        { esql: 'from index1 | limit 10' }
      );
      await userEvent.click(screen.getByTestId('applyFlyoutButton'));
      expect(trackCreateUiCounterEvents).not.toHaveBeenCalled();
    });
  });

  describe('ES|QL conversion telemetry', () => {
    const convertibleLayers = [
      {
        id: 'layer1',
        icon: 'layers',
        name: 'Layer layer1',
        type: LENS_LAYER_TYPES.DATA,
        query: 'from index1 | limit 10',
        isConvertibleToEsql: true,
        conversionData: { esAggsIdMap: {}, partialRows: true },
      },
    ];
    const enabledConversion = {
      isConvertToEsqlButtonDisabled: false,
      convertToEsqlButtonTooltip: 'Convert visualization to ES|QL',
      convertibleLayers,
      attributes: esqlLensAttributes,
    };
    const baseEventProps = {
      visualization_type: 'testVis',
      layer_count: 1,
      has_query_annotations: false,
      partial_rows: true,
      is_new_panel: false,
    };
    const renderWithAnalytics = async (propsOverrides: Partial<EditConfigPanelProps> = {}) => {
      const reportEvent = jest.fn();
      const coreStart = coreMock.createStart();
      coreStart.analytics.reportEvent = reportEvent;
      await renderConfigFlyout({ coreStart, displayFlyoutHeader: true, ...propsOverrides });
      return reportEvent;
    };
    const conversionEvents = (reportEvent: jest.Mock) =>
      reportEvent.mock.calls
        .filter(([eventType]) => eventType === LENS_ESQL_CONVERSION_EVENT_TYPE)
        .map(([, params]) => params);

    beforeEach(() => {
      jest.mocked(getLensFeatureFlags).mockReturnValue({ enableEsqlConversion: true } as never);
      jest.mocked(useEsqlConversionCheck).mockReturnValue(enabledConversion);
    });

    afterEach(() => {
      jest.mocked(getLensFeatureFlags).mockReturnValue({ enableEsqlConversion: false } as never);
    });

    const funnelSteps = (reportEvent: jest.Mock) =>
      conversionEvents(reportEvent).map(({ event_name: name }) => name);

    it('reports the funnel steps: opened, initiated, completed and saved', async () => {
      const reportEvent = await renderWithAnalytics({
        onApply: jest.fn().mockResolvedValue(esqlLensAttributes),
      });
      expect(conversionEvents(reportEvent)).toEqual([
        { event_name: 'opened', visualization_type: 'testVis', is_new_panel: false },
      ]);

      await userEvent.click(screen.getByLabelText('Convert to ES|QL'));
      expect(conversionEvents(reportEvent)[1]).toEqual({
        ...baseEventProps,
        event_name: 'initiated',
      });

      await userEvent.click(screen.getByTestId('confirmModalConfirmButton'));
      expect(conversionEvents(reportEvent)[2]).toEqual({
        ...baseEventProps,
        event_name: 'completed',
      });

      await userEvent.click(screen.getByTestId('applyFlyoutButton'));
      await waitFor(() =>
        expect(funnelSteps(reportEvent)).toEqual(['opened', 'initiated', 'completed', 'saved'])
      );
      expect(conversionEvents(reportEvent)[3]).toEqual({ ...baseEventProps, event_name: 'saved' });
    });

    it('reports a cancelled step when the modal is dismissed', async () => {
      const reportEvent = await renderWithAnalytics();

      await userEvent.click(screen.getByLabelText('Convert to ES|QL'));
      await userEvent.click(screen.getByTestId('confirmModalCancelButton'));

      expect(funnelSteps(reportEvent)).toEqual(['opened', 'initiated', 'cancelled']);
    });

    it('reports not_clicked with the button availability when the flyout is applied without a click', async () => {
      const reportEvent = await renderWithAnalytics({ isNewPanel: true });

      await userEvent.click(screen.getByTestId('applyFlyoutButton'));

      expect(conversionEvents(reportEvent)).toEqual([
        { event_name: 'opened', visualization_type: 'testVis', is_new_panel: true },
        {
          event_name: 'not_clicked',
          visualization_type: 'testVis',
          is_new_panel: true,
          is_available: true,
        },
      ]);
    });

    it('reports not_clicked when the flyout is cancelled without a click', async () => {
      const reportEvent = await renderWithAnalytics();

      await userEvent.click(screen.getByTestId('cancelFlyoutButton'));

      expect(funnelSteps(reportEvent)).toEqual(['opened', 'not_clicked']);
    });

    it('reports not_clicked once when the flyout goes away without Apply or Cancel', async () => {
      const reportEvent = jest.fn();
      const coreStart = coreMock.createStart();
      coreStart.analytics.reportEvent = reportEvent;
      const { unmount } = await renderConfigFlyout({ coreStart, displayFlyoutHeader: true });

      unmount();

      expect(funnelSteps(reportEvent)).toEqual(['opened', 'not_clicked']);
    });

    it('reports not_clicked once when the page is hidden, and not again on unmount', async () => {
      const reportEvent = jest.fn();
      const coreStart = coreMock.createStart();
      coreStart.analytics.reportEvent = reportEvent;
      const { unmount } = await renderConfigFlyout({ coreStart, displayFlyoutHeader: true });

      window.dispatchEvent(new Event('pagehide'));
      unmount();

      expect(funnelSteps(reportEvent)).toEqual(['opened', 'not_clicked']);
    });

    it('does not report not_clicked on unmount after the flyout was cancelled', async () => {
      const reportEvent = jest.fn();
      const coreStart = coreMock.createStart();
      coreStart.analytics.reportEvent = reportEvent;
      const { unmount } = await renderConfigFlyout({ coreStart, displayFlyoutHeader: true });

      await userEvent.click(screen.getByTestId('cancelFlyoutButton'));
      unmount();

      expect(funnelSteps(reportEvent)).toEqual(['opened', 'not_clicked']);
    });

    it('does not report not_clicked once the convert button was clicked', async () => {
      const reportEvent = await renderWithAnalytics();

      await userEvent.click(screen.getByLabelText('Convert to ES|QL'));
      await userEvent.click(screen.getByTestId('confirmModalCancelButton'));
      await userEvent.click(screen.getByTestId('cancelFlyoutButton'));

      expect(funnelSteps(reportEvent)).not.toContain('not_clicked');
    });

    it('does not report a saved step for an ES|QL chart that was not converted in this session', async () => {
      const reportEvent = await renderWithAnalytics({
        onApply: jest.fn().mockResolvedValue(esqlLensAttributes),
      });

      await userEvent.click(screen.getByTestId('applyFlyoutButton'));

      expect(funnelSteps(reportEvent)).toEqual(['opened', 'not_clicked']);
    });

    it('does not report a saved step when the converted chart is discarded', async () => {
      const reportEvent = await renderWithAnalytics();

      await userEvent.click(screen.getByLabelText('Convert to ES|QL'));
      await userEvent.click(screen.getByTestId('confirmModalConfirmButton'));
      await userEvent.click(screen.getByTestId('cancelFlyoutButton'));

      expect(funnelSteps(reportEvent)).toEqual(['opened', 'initiated', 'completed']);
    });

    it('reports why the conversion is unavailable once per reason, and again when closing without a click', async () => {
      jest.mocked(useEsqlConversionCheck).mockReturnValue({
        isConvertToEsqlButtonDisabled: true,
        convertToEsqlButtonTooltip: 'Formula operations will be supported in an upcoming update.',
        convertibleLayers: [],
        failureReason: 'formula_not_supported',
      });
      const reportEvent = await renderWithAnalytics();

      await waitFor(() =>
        expect(conversionEvents(reportEvent)).toEqual([
          { event_name: 'opened', visualization_type: 'testVis', is_new_panel: false },
          {
            event_name: 'unavailable',
            visualization_type: 'testVis',
            is_new_panel: false,
            failure_reason: 'formula_not_supported',
          },
        ])
      );

      // re-rendering the flyout must not report the same reason again
      await userEvent.click(screen.getByTestId('applyFlyoutButton'));
      expect(conversionEvents(reportEvent).slice(2)).toEqual([
        {
          event_name: 'not_clicked',
          visualization_type: 'testVis',
          is_new_panel: false,
          is_available: false,
          failure_reason: 'formula_not_supported',
        },
      ]);
    });

    it('does not report anything when the conversion feature is off', async () => {
      jest.mocked(getLensFeatureFlags).mockReturnValue({ enableEsqlConversion: false } as never);
      jest.mocked(useEsqlConversionCheck).mockReturnValue({
        isConvertToEsqlButtonDisabled: true,
        convertToEsqlButtonTooltip: '',
        convertibleLayers: [],
        failureReason: 'unknown',
      });
      const reportEvent = await renderWithAnalytics();
      await userEvent.click(screen.getByTestId('cancelFlyoutButton'));

      expect(conversionEvents(reportEvent)).toEqual([]);
    });
  });

  it('should not display the editor if query is not text based', async () => {
    await renderConfigFlyout({
      attributes: {
        ...lensAttributes,
        state: {
          ...lensAttributes.state,
          query: {
            type: 'kql',
            query: '',
          } as unknown as Query,
        },
      },
    });
    expect(screen.queryByTestId('ESQLEditor')).toBeNull();
  });

  // This test simulates the Discover editing use case where both the ES|QL editor
  // and suggestions should be hidden. The hideTextBasedEditor flag is set by the
  // parent application (e.g., Discover) to control the flyout layout.
  it('should not display the suggestions if hideTextBasedEditor and hidesSuggestions are both true', async () => {
    await renderConfigFlyout(
      {
        hidesSuggestions: true,
        attributes: {
          ...lensAttributes,
          state: {
            ...lensAttributes.state,
            query: {
              type: 'kql',
              query: '',
            } as unknown as Query,
          },
        },
      },
      undefined,
      { hideTextBasedEditor: true }
    );
    expect(screen.queryByTestId('InlineEditingSuggestions')).toBeNull();
  });

  it('should display the suggestions if query is ES|QL', async () => {
    await renderConfigFlyout(
      { attributes: esqlLensAttributes },
      { esql: 'from index1 | limit 10' },
      {
        datasourceStates: {
          formBased: { isLoading: false, state: mockFormBasedState },
          textBased: { isLoading: false, state: { layers: {} } },
        },
        activeDatasourceId: 'textBased',
      }
    );
    expect(screen.getByTestId('InlineEditingESQLEditor')).toBeInTheDocument();
    expect(screen.getByTestId('InlineEditingSuggestions')).toBeInTheDocument();
  });

  // Suggestions are single-layer: applying one drops the other layers
  // (annotations, reference lines), so the panel is hidden for multi-layer
  // ES|QL charts edited via layer tabs.
  it('should not display the suggestions for a multi-layer ES|QL chart', async () => {
    const getLayerIdsMock = jest.mocked(visualizationMap.testVis.getLayerIds);
    getLayerIdsMock.mockReturnValue(['layer1', 'layer2']);
    try {
      await renderConfigFlyout(
        { attributes: esqlLensAttributes },
        { esql: 'from index1 | limit 10' },
        {
          datasourceStates: {
            formBased: { isLoading: false, state: mockFormBasedState },
            textBased: { isLoading: false, state: { layers: {} } },
          },
          activeDatasourceId: 'textBased',
        }
      );
      expect(screen.getByTestId('InlineEditingESQLEditor')).toBeInTheDocument();
      expect(screen.queryByTestId('InlineEditingSuggestions')).toBeNull();
    } finally {
      getLayerIdsMock.mockImplementation(() => ['layer1']);
    }
  });

  // Hidden layers (e.g. the metric trendline) do not render as tabs and must
  // not hide the suggestions panel.
  it('should display the suggestions for an ES|QL chart with an extra hidden layer', async () => {
    const getLayerIdsMock = jest.mocked(visualizationMap.testVis.getLayerIds);
    const getConfigurationMock = jest.mocked(visualizationMap.testVis.getConfiguration);
    const originalGetConfiguration = getConfigurationMock.getMockImplementation();
    getLayerIdsMock.mockReturnValue(['layer1', 'trendline']);
    getConfigurationMock.mockImplementation((props) => ({
      ...originalGetConfiguration!(props),
      hidden: props.layerId === 'trendline',
    }));
    try {
      await renderConfigFlyout(
        { attributes: esqlLensAttributes },
        { esql: 'from index1 | limit 10' },
        {
          datasourceStates: {
            formBased: { isLoading: false, state: mockFormBasedState },
            textBased: { isLoading: false, state: { layers: {} } },
          },
          activeDatasourceId: 'textBased',
        }
      );
      expect(screen.getByTestId('InlineEditingSuggestions')).toBeInTheDocument();
    } finally {
      getLayerIdsMock.mockImplementation(() => ['layer1']);
      getConfigurationMock.mockImplementation(originalGetConfiguration!);
    }
  });

  it('should display the ES|QL results table if hideTextBasedEditor is false and query is ES|QL', async () => {
    await renderConfigFlyout(
      { hideTextBasedEditor: false, attributes: esqlLensAttributes },
      { esql: 'from index1 | limit 10' },
      {
        datasourceStates: {
          formBased: { isLoading: false, state: mockFormBasedState },
          textBased: { isLoading: false, state: { layers: {} } },
        },
        activeDatasourceId: 'textBased',
      }
    );
    await waitFor(() => expect(screen.getByTestId('ESQLQueryResults')).toBeInTheDocument());
  });

  it('save button is disabled if no changes have been made', async () => {
    const updateByRefInputSpy = jest.fn();
    const saveByRefSpy = jest.fn();
    const newProps = {
      closeFlyout: jest.fn(),
      updateByRefInput: updateByRefInputSpy,
      savedObjectId: 'id',
      saveByRef: saveByRefSpy,
      attributes: lensAttributes,
    };
    // Set formBased to match the preloaded Redux state so no changes are detected
    newProps.attributes.state.datasourceStates.formBased = mockFormBasedState;
    await renderConfigFlyout(newProps);
    expectToBeEUIAriaDisabledButton(screen.getByRole('button', { name: /apply and close/i }));
  });

  it('keeps apply disabled when an unchanged secondary datasource uses internal references', async () => {
    const internalReference = {
      type: 'index-pattern',
      id: 'ad-hoc-data-view',
      name: 'indexpattern-datasource-layer-reference-line',
    };
    const multiDatasourceAttributes = {
      ...esqlLensAttributes,
      state: {
        ...esqlLensAttributes.state,
        datasourceStates: {
          textBased: mockTextBasedState,
          formBased: mockFormBasedState,
        },
        internalReferences: [internalReference],
      },
    } as unknown as TypedLensSerializedState['attributes'];
    datasourceMap.formBased.isEqual.mockImplementationOnce(
      (previousState, previousReferences, currentState) =>
        previousState === currentState && previousReferences.includes(internalReference)
    );

    await renderConfigFlyout({ attributes: multiDatasourceAttributes }, undefined, {
      datasourceStates: {
        textBased: { isLoading: false, state: mockTextBasedState },
        formBased: { isLoading: false, state: mockFormBasedState },
      },
      activeDatasourceId: 'textBased',
    });

    expectToBeEUIAriaDisabledButton(screen.getByRole('button', { name: /apply and close/i }));
  });

  it('enables apply when a secondary form-based datasource changes on an ES|QL panel', async () => {
    const multiDatasourceAttributes = {
      ...esqlLensAttributes,
      state: {
        ...esqlLensAttributes.state,
        datasourceStates: {
          textBased: mockTextBasedState,
          formBased: mockFormBasedState,
        },
      },
    } as unknown as TypedLensSerializedState['attributes'];

    await renderConfigFlyout({ attributes: multiDatasourceAttributes }, undefined, {
      datasourceStates: {
        textBased: { isLoading: false, state: mockTextBasedState },
        formBased: { isLoading: false, state: mockFormBasedStateChanged },
      },
      activeDatasourceId: 'textBased',
    });

    expect(screen.getByRole('button', { name: /apply and close/i })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    );
  });

  it('save button should be disabled if expression cannot be generated', async () => {
    const updateByRefInputSpy = jest.fn();
    const saveByRefSpy = jest.fn();
    const newProps = {
      closeFlyout: jest.fn(),
      updateByRefInput: updateByRefInputSpy,
      savedObjectId: 'id',
      saveByRef: saveByRefSpy,
      datasourceMap: {
        ...datasourceMap,
        formBased: {
          ...datasourceMap.formBased,
          toExpression: jest.fn(() => null),
        },
      },
    };

    await renderConfigFlyout(newProps);
    expectToBeEUIAriaDisabledButton(screen.getByRole('button', { name: /apply and close/i }));
  });

  it('should use correct activeVisualization', async () => {
    const visualizationType = 'testVis';

    await renderConfigFlyout({
      attributes: {
        ...lensAttributes,
        visualizationType,
      },
    });

    expect(getApplicationUserMessagesModule.useApplicationUserMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        visualizationType,
      })
    );
  });
});
