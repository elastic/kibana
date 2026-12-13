/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import type { DataTableRecord } from '@kbn/discover-utils';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import { Provider } from 'react-redux-v7';
import { createStore } from 'redux-v4';
import {
  VISUALIZATION_SECTION_TEST_ID,
  VISUALIZATION_TAB_TEST_ID,
  VisualizationsSection,
} from './visualizations_section';
import { VISUALIZATION_SECTION_TITLE } from '../../../shared/constants/flyout_titles';
import { useExpandSection } from '../../../shared/hooks/use_expand_section';
import { EXPANDABLE_PANEL_CONTENT_TEST_ID } from '../../../shared/components/test_ids';
import { ANALYZER_PREVIEW_TEST_ID } from './test_ids';
import { useKibana } from '../../../../common/lib/kibana';
import { useIsInSecurityApp } from '../../../../common/hooks/is_in_security_app';
import { useIsAnalyzerEnabled } from '../../../../detections/hooks/use_is_analyzer_enabled';
import { DOC_VIEWER_FLYOUT_HISTORY_KEY } from '@kbn/unified-doc-viewer';
import { documentFlyoutHistoryKey } from '../../../shared/constants/flyout_history';
import { useGraphPreview } from '../hooks/use_graph_preview';
import { useSessionViewConfig } from '../../tools/session_view/hooks/use_session_view_config';
import { useLicense } from '../../../../common/hooks/use_license';

jest.mock('../../../shared/hooks/use_expand_section', () => ({
  useExpandSection: jest.fn(),
}));
jest.mock('../../../../common/lib/kibana');
jest.mock('../../../../common/hooks/is_in_security_app', () => ({
  useIsInSecurityApp: jest.fn(),
}));
jest.mock('../../../shared/components/flyout_provider', () => ({
  flyoutProviders: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../../../detections/hooks/use_is_analyzer_enabled', () => ({
  useIsAnalyzerEnabled: jest.fn(),
}));
jest.mock('../../../../data_view_manager/hooks/use_data_view', () => ({
  useDataView: jest.fn(() => ({
    status: 'ready',
    dataView: {
      hasMatchedIndices: () => true,
    },
  })),
}));

jest.mock('./analyzer_preview', () => ({
  AnalyzerPreview: () => <div data-test-subj="analyzerPreviewMock" />,
}));

jest.mock('./session_preview_container', () => ({
  SessionPreviewContainer: ({ onShowSessionView }: { onShowSessionView: () => void }) => (
    <button type="button" data-test-subj="sessionPreviewContainerMock" onClick={onShowSessionView}>
      {'SessionPreview'}
    </button>
  ),
}));

jest.mock('./graph_preview_container', () => ({
  GraphPreviewContainer: ({ onShowGraph }: { onShowGraph: () => void }) => (
    <button type="button" data-test-subj="graphPreviewContainerMock" onClick={onShowGraph}>
      {'GraphPreview'}
    </button>
  ),
}));

jest.mock('../../tools/graph', () => ({
  GraphDetails: () => <div data-test-subj="graphDetailsMock" />,
}));

jest.mock('../hooks/use_graph_preview', () => ({
  useGraphPreview: jest.fn(),
}));

jest.mock('../../tools/session_view/hooks/use_session_view_config', () => ({
  useSessionViewConfig: jest.fn(),
}));

jest.mock('../../../../common/hooks/use_license', () => ({
  useLicense: jest.fn(),
}));

const createMockHit = (flattened: DataTableRecord['flattened']): DataTableRecord =>
  ({
    id: '1',
    raw: {},
    flattened,
    isAnchor: false,
  }) as DataTableRecord;

const mockHit = createMockHit({
  'event.kind': 'signal',
});

describe('VisualizationsSection', () => {
  const mockUseExpandSection = jest.mocked(useExpandSection);
  const mockUseKibana = jest.mocked(useKibana);
  const mockUseIsInSecurityApp = jest.mocked(useIsInSecurityApp);
  const mockIsAnalyzerEnabled = jest.mocked(useIsAnalyzerEnabled);
  const mockUseGraphPreview = jest.mocked(useGraphPreview);
  const mockUseSessionViewConfig = jest.mocked(useSessionViewConfig);
  const mockUseLicense = jest.mocked(useLicense);

  const openSystemFlyout = jest.fn();
  const renderCellActions = jest.fn();
  const onAlertUpdated = jest.fn();
  const store = createStore(() => ({}));
  const history = createMemoryHistory();

  const renderVisualizationsSection = () =>
    render(
      <IntlProvider locale="en">
        <Provider store={store}>
          <Router history={history}>
            <VisualizationsSection
              hit={mockHit}
              renderCellActions={renderCellActions}
              onAlertUpdated={onAlertUpdated}
            />
          </Router>
        </Provider>
      </IntlProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    openSystemFlyout.mockReturnValue({ onClose: Promise.resolve(), close: jest.fn() });
    mockUseKibana.mockReturnValue({
      services: {
        overlays: {
          openSystemFlyout,
        },
        uiSettings: {
          get: jest.fn().mockReturnValue(true),
        },
        serverless: undefined,
        storage: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
        telemetry: { reportEvent: jest.fn() },
      },
    } as unknown as ReturnType<typeof useKibana>);
    mockUseIsInSecurityApp.mockReturnValue(true);
    mockIsAnalyzerEnabled.mockReturnValue(true);
    mockUseGraphPreview.mockReturnValue({ hasGraphData: true } as ReturnType<
      typeof useGraphPreview
    >);
    mockUseSessionViewConfig.mockReturnValue({
      jumpToEntityId: 'entity-id',
    } as ReturnType<typeof useSessionViewConfig>);
    mockUseLicense.mockReturnValue({ isEnterprise: () => true } as ReturnType<typeof useLicense>);
  });

  it('renders the Visualizations expandable section', () => {
    mockUseExpandSection.mockReturnValue(true);

    const { getByTestId } = renderVisualizationsSection();

    expect(getByTestId(`${VISUALIZATION_SECTION_TEST_ID}Header`)).toHaveTextContent(
      VISUALIZATION_SECTION_TITLE
    );
  });

  it('is collapsed by default when nothing is stored', () => {
    renderVisualizationsSection();

    expect(mockUseExpandSection).toHaveBeenCalledWith(
      expect.objectContaining({ defaultValue: false })
    );
  });

  it('renders the component collapsed if value is false in local storage', async () => {
    mockUseExpandSection.mockReturnValue(false);

    const { getByTestId } = renderVisualizationsSection();

    await act(async () => {
      expect(getByTestId(`${VISUALIZATION_SECTION_TEST_ID}Content`)).not.toBeVisible();
    });
  });

  it('renders the component expanded if value is true in local storage', async () => {
    mockUseExpandSection.mockReturnValue(true);

    const { getByTestId } = renderVisualizationsSection();

    await act(async () => {
      expect(getByTestId(`${VISUALIZATION_SECTION_TEST_ID}Content`)).toBeVisible();
    });

    expect(
      getByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(ANALYZER_PREVIEW_TEST_ID))
    ).toBeInTheDocument();
  });

  describe('tabs', () => {
    beforeEach(() => {
      mockUseExpandSection.mockReturnValue(true);
    });

    it('selects the analyzer tab by default and shows only its preview', () => {
      const { getByTestId, queryByTestId } = renderVisualizationsSection();

      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('analyzer'))).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(
        getByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(ANALYZER_PREVIEW_TEST_ID))
      ).toBeInTheDocument();
      expect(queryByTestId('graphPreviewContainerMock')).not.toBeInTheDocument();
      expect(queryByTestId('sessionPreviewContainerMock')).not.toBeInTheDocument();
    });

    it('shows the preview of the selected tab only', () => {
      const { getByTestId, queryByTestId } = renderVisualizationsSection();

      act(() => getByTestId(VISUALIZATION_TAB_TEST_ID('graph')).click());
      expect(getByTestId('graphPreviewContainerMock')).toBeInTheDocument();
      expect(
        queryByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(ANALYZER_PREVIEW_TEST_ID))
      ).not.toBeInTheDocument();

      act(() => getByTestId(VISUALIZATION_TAB_TEST_ID('session')).click());
      expect(getByTestId('sessionPreviewContainerMock')).toBeInTheDocument();
      expect(queryByTestId('graphPreviewContainerMock')).not.toBeInTheDocument();
    });

    it('enables every tab when all visualizations have data', () => {
      const { getByTestId } = renderVisualizationsSection();

      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('analyzer'))).toBeEnabled();
      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('graph'))).toBeEnabled();
      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('session'))).toBeEnabled();
    });

    it('disables the analyzer tab when the analyzer is not available', () => {
      mockIsAnalyzerEnabled.mockReturnValue(false);

      const { getByTestId } = renderVisualizationsSection();

      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('analyzer'))).toBeDisabled();
      // Falls back to the first tab that can be used.
      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('graph'))).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(getByTestId('graphPreviewContainerMock')).toBeInTheDocument();
    });

    it('disables the graph tab when there is no graph data', () => {
      mockUseGraphPreview.mockReturnValue({ hasGraphData: false } as ReturnType<
        typeof useGraphPreview
      >);

      const { getByTestId } = renderVisualizationsSection();

      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('graph'))).toBeDisabled();
    });

    it('disables the session viewer tab when session view is not configured for the document', () => {
      mockUseSessionViewConfig.mockReturnValue(null);

      const { getByTestId } = renderVisualizationsSection();

      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('session'))).toBeDisabled();
    });

    it('disables the session viewer tab without an Enterprise license', () => {
      mockUseLicense.mockReturnValue({ isEnterprise: () => false } as ReturnType<
        typeof useLicense
      >);

      const { getByTestId } = renderVisualizationsSection();

      expect(getByTestId(VISUALIZATION_TAB_TEST_ID('session'))).toBeDisabled();
    });
  });

  it('uses Security history key when opening session flyout in Security app', () => {
    mockUseExpandSection.mockReturnValue(true);
    mockUseIsInSecurityApp.mockReturnValue(true);

    const { getByTestId } = renderVisualizationsSection();
    act(() => getByTestId(VISUALIZATION_TAB_TEST_ID('session')).click());
    act(() => getByTestId('sessionPreviewContainerMock').click());

    expect(openSystemFlyout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        historyKey: documentFlyoutHistoryKey,
        session: 'start',
      })
    );
  });

  it('uses Discover history key when opening session flyout outside Security app', () => {
    mockUseExpandSection.mockReturnValue(true);
    mockUseIsInSecurityApp.mockReturnValue(false);

    const { getByTestId } = renderVisualizationsSection();
    act(() => getByTestId(VISUALIZATION_TAB_TEST_ID('session')).click());
    act(() => getByTestId('sessionPreviewContainerMock').click());

    expect(openSystemFlyout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        historyKey: DOC_VIEWER_FLYOUT_HISTORY_KEY,
        session: 'start',
      })
    );
  });

  it('uses Security history key when opening graph flyout in Security app', () => {
    mockUseExpandSection.mockReturnValue(true);
    mockUseIsInSecurityApp.mockReturnValue(true);

    const { getByTestId } = renderVisualizationsSection();
    act(() => getByTestId(VISUALIZATION_TAB_TEST_ID('graph')).click());
    act(() => getByTestId('graphPreviewContainerMock').click());

    expect(openSystemFlyout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        historyKey: documentFlyoutHistoryKey,
        session: 'start',
      })
    );
  });

  it('uses Discover history key when opening graph flyout outside Security app', () => {
    mockUseExpandSection.mockReturnValue(true);
    mockUseIsInSecurityApp.mockReturnValue(false);

    const { getByTestId } = renderVisualizationsSection();
    act(() => getByTestId(VISUALIZATION_TAB_TEST_ID('graph')).click());
    act(() => getByTestId('graphPreviewContainerMock').click());

    expect(openSystemFlyout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        historyKey: DOC_VIEWER_FLYOUT_HISTORY_KEY,
        session: 'start',
      })
    );
  });
});
