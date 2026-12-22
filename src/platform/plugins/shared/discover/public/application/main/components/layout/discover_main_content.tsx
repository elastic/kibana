/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiFlexGroup, EuiFlexItem, EuiHorizontalRule } from '@elastic/eui';
import { css } from '@emotion/react';
import { type DropType, DropOverlayWrapper, Droppable } from '@kbn/dom-drag-drop';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { DataView } from '@kbn/data-views-plugin/common';
import { METRIC_TYPE } from '@kbn/analytics';
import { i18n } from '@kbn/i18n';
import type { DocViewFilterFn } from '@kbn/unified-doc-viewer/types';
import { VIEW_MODE } from '../../../../../common/constants';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import {
  DocumentViewModeToggle,
  type RenderViewModeToggle,
} from '../../../../components/view_mode_toggle';
import { FieldStatisticsTab } from '../field_stats_table';
import { DiscoverDocuments } from './discover_documents';
import { DOCUMENTS_VIEW_CLICK, FIELD_STATISTICS_VIEW_CLICK } from '../field_stats_table/constants';
import { useAppStateSelector } from '../../state_management/redux';
import { StepPreview, useCurrentStepPreview } from '../step_preview';
import { PanelsToggle } from '../../../../components/panels_toggle';
import { PatternAnalysisTab } from '../pattern_analysis/pattern_analysis_tab';
import { PATTERN_ANALYSIS_VIEW_CLICK } from '../pattern_analysis/constants';
import { useIsEsqlMode } from '../../hooks/use_is_esql_mode';
import {
  internalStateActions,
  useCurrentTabAction,
  useCurrentTabSelector,
  useInternalStateDispatch,
  useInternalStateGetState,
  selectTab,
} from '../../state_management/redux';

const stepPreviewCss = css({ minHeight: 0 });

const DROP_PROPS = {
  value: {
    id: 'dscDropZoneTable',
    humanData: {
      label: i18n.translate('discover.dropZoneTableLabel', {
        defaultMessage: 'Drop zone to add field as a column to the table',
      }),
    },
  },
  order: [1, 0, 0, 0],
  types: ['field_add'] as DropType[],
};

export interface DiscoverMainContentProps {
  dataView: DataView;
  viewMode: VIEW_MODE;
  onAddFilter: DocViewFilterFn | undefined;
  onFieldEdited: (options: {
    editedDataView: DataView;
    removedFieldName?: string;
  }) => Promise<void>;
  onDropFieldToTable?: () => void;
  columns: string[];
  isChartAvailable?: boolean; // it will be injected by UnifiedHistogram
}

export const DiscoverMainContent = ({
  dataView,
  viewMode,
  onAddFilter,
  onFieldEdited,
  columns,
  onDropFieldToTable,
  isChartAvailable,
}: DiscoverMainContentProps) => {
  const { trackUiMetric } = useDiscoverServices();
  const dispatch = useInternalStateDispatch();
  const getState = useInternalStateGetState();
  const currentTabId = useCurrentTabSelector((tab) => tab.id);
  const updateAppState = useCurrentTabAction(internalStateActions.updateAppState);
  const updateAppStateAndReplaceUrl = useCurrentTabAction(
    internalStateActions.updateAppStateAndReplaceUrl
  );

  const setDiscoverViewMode = useCallback(
    (mode: VIEW_MODE, replace?: boolean) => {
      if (trackUiMetric) {
        if (mode === VIEW_MODE.AGGREGATED_LEVEL) {
          trackUiMetric(METRIC_TYPE.CLICK, FIELD_STATISTICS_VIEW_CLICK);
        } else if (mode === VIEW_MODE.PATTERN_LEVEL) {
          trackUiMetric(METRIC_TYPE.CLICK, PATTERN_ANALYSIS_VIEW_CLICK);
        } else {
          trackUiMetric(METRIC_TYPE.CLICK, DOCUMENTS_VIEW_CLICK);
        }
      }

      if (!replace) {
        dispatch(updateAppState({ appState: { viewMode: mode } }));
        return Promise.resolve(mode);
      }

      return new Promise<VIEW_MODE>((resolve, reject) => {
        // return a promise to report when the view mode has been updated
        dispatch(updateAppStateAndReplaceUrl({ appState: { viewMode: mode } })).then(() => {
          const appState = selectTab(getState(), currentTabId).appState;

          if (appState.viewMode === mode) {
            resolve(mode);
          } else {
            reject(mode);
          }
        });
      });
    },
    [dispatch, updateAppStateAndReplaceUrl, getState, currentTabId, trackUiMetric, updateAppState]
  );

  const isEsqlMode = useIsEsqlMode();
  const stepPreview = useCurrentStepPreview();
  const isDropAllowed = Boolean(onDropFieldToTable) && !stepPreview;
  const showChart = useAppStateSelector((state) => !state.hideChart);
  const showPanelsToggle = !isChartAvailable || !showChart;
  const [fieldsCount, setFieldsCount] = useState<number>();
  const viewModeFocusOnMountRef = useRef(false);

  // While the chart is visible, its own toolbar renders the toggle instead
  const panelsToggle = useMemo(
    () =>
      showPanelsToggle ? (
        <PanelsToggle
          omitChartButton={!isChartAvailable}
          omitTableButton={!isChartAvailable}
          dataTestSubjSuffix="InPage"
        />
      ) : undefined,
    [showPanelsToggle, isChartAvailable]
  );

  const renderViewModeToggle = useCallback<RenderViewModeToggle>(
    ({ patternCount, hitsCounterVariant } = {}) => {
      return (
        <DocumentViewModeToggle
          viewMode={viewMode}
          isEsqlMode={isEsqlMode}
          setDiscoverViewMode={setDiscoverViewMode}
          patternCount={patternCount}
          fieldsCount={fieldsCount}
          hitsCounterVariant={hitsCounterVariant}
          dataView={dataView}
          focusOnMountRef={viewModeFocusOnMountRef}
          prepend={panelsToggle}
        />
      );
    },
    [viewMode, isEsqlMode, setDiscoverViewMode, fieldsCount, dataView, panelsToggle]
  );

  return (
    <Droppable
      dropTypes={isDropAllowed ? DROP_PROPS.types : undefined}
      value={DROP_PROPS.value}
      order={DROP_PROPS.order}
      onDrop={onDropFieldToTable}
    >
      <DropOverlayWrapper isVisible={isDropAllowed}>
        <EuiFlexGroup
          className="eui-fullHeight"
          direction="column"
          gutterSize="none"
          responsive={false}
          data-test-subj="dscMainContent"
        >
          {showChart && isChartAvailable && <EuiHorizontalRule margin="none" />}
          {stepPreview ? (
            <EuiFlexItem css={stepPreviewCss}>
              <StepPreview preview={stepPreview} />
            </EuiFlexItem>
          ) : null}
          {!stepPreview && viewMode === VIEW_MODE.DOCUMENT_LEVEL ? (
            <DiscoverDocuments
              renderViewModeToggle={renderViewModeToggle}
              panelsToggle={panelsToggle}
              dataView={dataView}
              onAddFilter={onAddFilter}
              onFieldEdited={!isEsqlMode ? onFieldEdited : undefined}
            />
          ) : null}
          {!stepPreview && viewMode === VIEW_MODE.AGGREGATED_LEVEL ? (
            <>
              <EuiFlexItem grow={false}>{renderViewModeToggle()}</EuiFlexItem>
              <FieldStatisticsTab
                dataView={dataView}
                columns={columns}
                onAddFilter={!isEsqlMode ? onAddFilter : undefined}
                trackUiMetric={trackUiMetric}
                isEsqlMode={isEsqlMode}
                onFieldsCountChange={setFieldsCount}
              />
            </>
          ) : null}
          {!stepPreview && viewMode === VIEW_MODE.PATTERN_LEVEL ? (
            <PatternAnalysisTab
              dataView={dataView}
              switchToDocumentView={() => setDiscoverViewMode(VIEW_MODE.DOCUMENT_LEVEL, true)}
              trackUiMetric={trackUiMetric}
              renderViewModeToggle={(patternCount) => renderViewModeToggle({ patternCount })}
            />
          ) : null}
        </EuiFlexGroup>
      </DropOverlayWrapper>
    </Droppable>
  );
};
