/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euiCanAnimate, transparentize, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css, type CSSObject } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React from 'react';
import { toLabelLength, toScreenLength } from '../../../helpers';
import { GROUP_COLORS, LEVELS } from '../../levels';
import type { DiscoveryFlowNode } from '../to_flow_node';
import { useIsLargeOnScreen } from '../use_is_large_on_screen';
import { ShapeLabel } from './shape_label';

export interface ShapeStyle {
  backgroundAlpha: number;
  hoverBackgroundAlpha: number;
  borderAlpha: number;
  labelFontScale: 's' | 'xs';
}

export interface ShapeNodeBaseProps extends NodeProps<DiscoveryFlowNode> {
  shapeStyle: ShapeStyle;
  shapeCss: CSSObject;
}

export const ShapeNodeBase = ({
  data,
  selected,
  shapeStyle,
  shapeCss: shapeGeometryCss,
}: ShapeNodeBaseProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { level, groupId, label, count, r, isContainer, isDimmed, isLabelVisible } = data;
  const { isFocusable, isLabelCapitalized, dimmedOpacity, labelMinRadiusPx } = LEVELS[level];
  const color = GROUP_COLORS[groupId](euiTheme);
  const interactive = isFocusable && !isContainer;
  const isLargeEnough = useIsLargeOnScreen(r, labelMinRadiusPx);
  const showLabel = isLabelVisible && isLargeEnough;

  const accessibleName =
    count !== undefined
      ? i18n.translate('xpack.contextEngine.discoveryGraph.shapeNodeAriaLabel', {
          defaultMessage: '{label}, {count, number}',
          values: { label, count },
        })
      : label;

  const wrapperCss = css({
    width: '100%',
    height: '100%',
    opacity: isDimmed ? dimmedOpacity : 1,
    [euiCanAnimate]: { transition: `opacity ${euiTheme.animation.fast} ease` },
  });

  const borderWidth = selected ? euiTheme.border.width.thick : euiTheme.border.width.thin;

  const shapeCss = css(shapeGeometryCss, {
    boxShadow: `inset 0 0 0 ${toScreenLength(borderWidth)} ${transparentize(color, selected ? 1 : shapeStyle.borderAlpha)}`,
    backgroundColor: transparentize(color, shapeStyle.backgroundAlpha),
    // Clicks on the focused shape must not reach the pane (it zooms out); outer containers stay
    // click-through.
    pointerEvents: isContainer && !selected ? 'none' : 'auto',
    ...(interactive && {
      '&:hover': { backgroundColor: transparentize(color, shapeStyle.hoverBackgroundAlpha) },
    }),
  });

  return (
    <div css={wrapperCss}>
      {interactive ? (
        <button type="button" css={shapeCss} aria-label={accessibleName} />
      ) : (
        <div css={shapeCss} aria-hidden={isContainer ? true : undefined} />
      )}
      {showLabel ? (
        <ShapeLabel
          label={label}
          count={count}
          fontScale={shapeStyle.labelFontScale}
          maxWidth={`max(${toLabelLength(2 * r)}, 16em)`}
          isCapitalized={isLabelCapitalized}
          isAriaHidden={interactive}
        />
      ) : null}
    </div>
  );
};
