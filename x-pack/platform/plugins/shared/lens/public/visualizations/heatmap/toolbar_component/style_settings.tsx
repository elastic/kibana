/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';

import type { VisualizationToolbarProps } from '@kbn/lens-common';
import { EuiAccordion, EuiHorizontalRule } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { TooltipWrapper } from '@kbn/visualization-utils';
import {
  ValueLabelsSettings,
  ToolbarTitleSettings,
  AxisTicksSettings,
  AxisLabelOrientationSelector,
  allowedOrientations,
} from '../../../shared_components';
import type { Orientation } from '../../../shared_components';
import type { HeatmapVisualizationState } from '../types';
import type { AxisSortOrderProps } from './sort_order';
import { AxisSortOrder } from './sort_order';
import { isTimeSeriesOperation } from '../time_series';

export function HeatmapStyleSettings(props: VisualizationToolbarProps<HeatmapVisualizationState>) {
  // A custom title saved without a vertical dimension still renders, so keep the section
  // editable until it is cleared.
  const hasVerticalAxis = Boolean(props.state?.yAccessor || props.state?.gridConfig?.yTitle);

  return (
    <>
      <EuiAccordion
        id={''}
        buttonContent={i18n.translate('xpack.lens.visualization.toolbar.titlesAndText', {
          defaultMessage: 'Titles and text',
        })}
        paddingSize="s"
        initialIsOpen
      >
        <HeatmapTitlesAndTextSettings {...props} />
      </EuiAccordion>
      <EuiHorizontalRule margin="m" />
      <EuiAccordion
        id="heatmap-vertical-axis"
        data-test-subj="lnsHeatmapVerticalAxisAccordion"
        buttonContent={
          <TooltipWrapper
            tooltipContent={i18n.translate('xpack.lens.heatmap.verticalAxisDisabledHelpText', {
              defaultMessage: 'This setting only applies when a vertical axis is configured.',
            })}
            condition={!hasVerticalAxis}
          >
            <p>
              {i18n.translate('xpack.lens.visualization.toolbar.verticalAxis', {
                defaultMessage: 'Vertical axis',
              })}
            </p>
          </TooltipWrapper>
        }
        paddingSize="s"
        initialIsOpen
        isDisabled={!hasVerticalAxis}
        {...(!hasVerticalAxis && { forceState: 'closed' })}
      >
        <HeatmapVerticalAxisSettings {...props} />
      </EuiAccordion>
      <EuiHorizontalRule margin="m" />
      <EuiAccordion
        id={''}
        buttonContent={i18n.translate('xpack.lens.visualization.toolbar.horizontalAxis', {
          defaultMessage: 'Horizontal axis',
        })}
        paddingSize="s"
        initialIsOpen
      >
        <HeatmapHorizontalAxisSettings {...props} />
      </EuiAccordion>
    </>
  );
}

function HeatmapTitlesAndTextSettings({
  state,
  setState,
}: VisualizationToolbarProps<HeatmapVisualizationState>) {
  return (
    <ValueLabelsSettings
      valueLabels={state?.gridConfig.isCellLabelVisible ? 'show' : 'hide'}
      onValueLabelChange={(newMode) => {
        setState({
          ...state,
          gridConfig: { ...state.gridConfig, isCellLabelVisible: newMode === 'show' },
        });
      }}
    />
  );
}

function HeatmapVerticalAxisSettings({
  state,
  setState,
}: VisualizationToolbarProps<HeatmapVisualizationState>) {
  const onSortingChange = useCallback<AxisSortOrderProps['onSortingChange']>(
    (ySortPredicate) => {
      setState({
        ...state,
        gridConfig: { ...state.gridConfig, ySortPredicate },
      });
    },
    [state, setState]
  );

  return (
    <>
      <ToolbarTitleSettings
        settingId="yLeft"
        title={state?.gridConfig.yTitle}
        updateTitleState={({ title, visible }) => {
          setState({
            ...state,
            gridConfig: {
              ...state.gridConfig,
              yTitle: title,
              isYAxisTitleVisible: visible,
            },
          });
        }}
        isTitleVisible={state?.gridConfig.isYAxisTitleVisible}
      />
      <AxisTicksSettings
        axis="yLeft"
        updateTicksVisibilityState={(visible) => {
          setState({
            ...state,
            gridConfig: {
              ...state.gridConfig,
              isYAxisLabelVisible: visible,
            },
          });
        }}
        isAxisLabelVisible={state?.gridConfig.isYAxisLabelVisible}
      />
      <AxisSortOrder
        onSortingChange={onSortingChange}
        dataTestSubj="lnsHeatmapYAxisSortOrder"
        sortPredicate={state.gridConfig.ySortPredicate}
      />
    </>
  );
}

function HeatmapHorizontalAxisSettings({
  state,
  setState,
  frame,
}: VisualizationToolbarProps<HeatmapVisualizationState>) {
  const isXAxisLabelVisible = state?.gridConfig.isXAxisLabelVisible;
  const xOperation =
    state?.layerId && state?.xAccessor
      ? frame.datasourceLayers[state.layerId]?.getOperationForColumnId(state.xAccessor)
      : undefined;
  const isTimeBasedXAxis = isTimeSeriesOperation(xOperation);

  const onSortingChange = useCallback<AxisSortOrderProps['onSortingChange']>(
    (xSortPredicate) => {
      setState({
        ...state,
        gridConfig: { ...state.gridConfig, xSortPredicate },
      });
    },
    [state, setState]
  );
  return (
    <>
      <ToolbarTitleSettings
        settingId="x"
        title={state?.gridConfig.xTitle}
        updateTitleState={({ title, visible }) =>
          setState({
            ...state,
            gridConfig: {
              ...state.gridConfig,
              xTitle: title,
              isXAxisTitleVisible: visible,
            },
          })
        }
        isTitleVisible={state?.gridConfig.isXAxisTitleVisible}
      />
      <AxisTicksSettings
        axis="x"
        updateTicksVisibilityState={(visible) => {
          setState({
            ...state,
            gridConfig: {
              ...state.gridConfig,
              isXAxisLabelVisible: visible,
            },
          });
        }}
        isAxisLabelVisible={isXAxisLabelVisible}
      />

      {isXAxisLabelVisible && (
        <AxisLabelOrientationSelector
          axis="x"
          selectedLabelOrientation={
            allowedOrientations.includes(state.gridConfig.xAxisLabelRotation as Orientation)
              ? (state.gridConfig.xAxisLabelRotation as Orientation)
              : 0 // Default to 0 if the value is not valid
          }
          setLabelOrientation={(orientation) => {
            setState({
              ...state,
              gridConfig: { ...state.gridConfig, xAxisLabelRotation: orientation },
            });
          }}
        />
      )}
      <AxisSortOrder
        dataTestSubj="lnsHeatmapXAxisSortOrder"
        onSortingChange={onSortingChange}
        sortPredicate={state.gridConfig.xSortPredicate}
        disabled={isTimeBasedXAxis}
        disabledReason={
          isTimeBasedXAxis
            ? i18n.translate('xpack.lens.heatmap.sortOrder.timeBasedXAxisDisabled', {
                defaultMessage: 'Sort order is disabled for a time-based horizontal axis.',
              })
            : undefined
        }
      />
    </>
  );
}
