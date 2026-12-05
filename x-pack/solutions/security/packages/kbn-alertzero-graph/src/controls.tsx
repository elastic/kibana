/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import type { CommonProps } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useReactFlow, useStore } from '@xyflow/react';
import type { FitViewOptions, ReactFlowState } from '@xyflow/react';

const zoomLimitsSelector = ({ transform, minZoom, maxZoom }: ReactFlowState) => ({
  minZoomReached: transform[2] <= minZoom,
  maxZoomReached: transform[2] >= maxZoom,
});

const ZOOM_IN_LABEL = i18n.translate('xpack.alertzero.trails.graph.controls.zoomIn', {
  defaultMessage: 'Zoom in',
});
const ZOOM_OUT_LABEL = i18n.translate('xpack.alertzero.trails.graph.controls.zoomOut', {
  defaultMessage: 'Zoom out',
});
const FIT_VIEW_LABEL = i18n.translate('xpack.alertzero.trails.graph.controls.fitView', {
  defaultMessage: 'Fit view',
});
const CENTER_LABEL = i18n.translate('xpack.alertzero.trails.graph.controls.center', {
  defaultMessage: 'Center on highlighted nodes',
});
const FOCUS_NEXT_LABEL = i18n.translate('xpack.alertzero.trails.graph.focus.next', {
  defaultMessage: 'Focus on next',
});

export interface ControlsProps extends CommonProps {
  fitViewOptions?: FitViewOptions;
  /** When non-empty, a button centers the view on these nodes. */
  nodeIdsToCenterOn?: string[];
  /** When set, a button calls it to jump to the next focus target; `focusNextTooltip` says which. */
  onFocusNext?: () => void;
  focusNextTooltip?: string;
}

export const Controls = ({
  fitViewOptions,
  nodeIdsToCenterOn = [],
  onFocusNext,
  focusNextTooltip,
  ...rest
}: ControlsProps) => {
  const { euiTheme } = useEuiTheme();
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const { minZoomReached, maxZoomReached } = useStore(zoomLimitsSelector);
  const { duration } = fitViewOptions ?? {};

  const onZoomIn = useCallback(() => zoomIn({ duration }), [zoomIn, duration]);
  const onZoomOut = useCallback(() => zoomOut({ duration }), [zoomOut, duration]);
  const onFitView = useCallback(() => fitView(fitViewOptions), [fitView, fitViewOptions]);
  const onCenter = useCallback(
    () => fitView({ ...fitViewOptions, nodes: nodeIdsToCenterOn.map((id) => ({ id })) }),
    [fitView, fitViewOptions, nodeIdsToCenterOn]
  );

  const buttonCss = css`
    border-radius: 0;
  `;

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      css={css`
        border: ${euiTheme.border.thin};
        border-radius: ${euiTheme.border.radius.medium};
        background-color: ${euiTheme.colors.backgroundBasePlain};
      `}
      {...rest}
    >
      <EuiFlexItem grow={false}>
        <EuiToolTip content={ZOOM_IN_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="plusCircle"
            aria-label={ZOOM_IN_LABEL}
            color="text"
            data-test-subj="alertzeroGraphControlsZoomIn"
            disabled={maxZoomReached}
            css={buttonCss}
            onClick={onZoomIn}
          />
        </EuiToolTip>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiToolTip content={ZOOM_OUT_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="minusCircle"
            aria-label={ZOOM_OUT_LABEL}
            color="text"
            data-test-subj="alertzeroGraphControlsZoomOut"
            disabled={minZoomReached}
            css={buttonCss}
            onClick={onZoomOut}
          />
        </EuiToolTip>
      </EuiFlexItem>
      {nodeIdsToCenterOn.length > 0 ? (
        <EuiFlexItem grow={false}>
          <EuiHorizontalRule size="full" margin="none" />
          <EuiToolTip content={CENTER_LABEL} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="bullseye"
              aria-label={CENTER_LABEL}
              color="text"
              data-test-subj="alertzeroGraphControlsCenter"
              css={buttonCss}
              onClick={onCenter}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
      {onFocusNext ? (
        <EuiFlexItem grow={false}>
          <EuiHorizontalRule size="full" margin="none" />
          <EuiToolTip content={focusNextTooltip ?? FOCUS_NEXT_LABEL} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="flag"
              aria-label={FOCUS_NEXT_LABEL}
              color="text"
              data-test-subj="alertzeroGraphControlsFocusNext"
              css={buttonCss}
              onClick={onFocusNext}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem grow={false}>
        <EuiHorizontalRule size="full" margin="none" />
        <EuiToolTip content={FIT_VIEW_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="maximize"
            aria-label={FIT_VIEW_LABEL}
            color="text"
            data-test-subj="alertzeroGraphControlsFitView"
            css={buttonCss}
            onClick={onFitView}
          />
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
