/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euiCanAnimate, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { toLabelLength, toScreenLength } from '../../../helpers';
import { GROUP_COLORS, LEVELS } from '../../levels';
import { EdgeAnchor } from '../edges/edge_anchor';
import { useHoverCardFocusHandlers } from '../hover_card/hover_card_context';
import type { DiscoveryFlowNode } from '../to_flow_node';
import { useIsLargeOnScreen } from '../use_is_large_on_screen';
import { ShapeLabel, type ShapeLabelFontScale } from './shape_label';
import { ShapeFigure, type FigureShape, isFigureShape } from './shape_figure';

const LABEL_FONT_SCALE: Record<FigureShape, ShapeLabelFontScale> = {
  circle: 's',
  diamond: 'xs',
};

const ShapeNodeComponent = ({
  id,
  data,
  selected,
  type: shape,
}: NodeProps<DiscoveryFlowNode>): React.ReactElement | null => {
  const { euiTheme } = useEuiTheme();
  const { level, groupId, label, count, r, isContainer, isDimmed, isLabelVisible } = data;
  const { isFocusable, isLabelCapitalized, dimmedOpacity, labelMinRadiusPx } = LEVELS[level];
  const color = GROUP_COLORS[groupId](euiTheme);
  const interactive = isFocusable && !isContainer;
  const isLargeEnough = useIsLargeOnScreen(r, labelMinRadiusPx);
  const showLabel = isLabelVisible && isLargeEnough;
  const focusHandlers = useHoverCardFocusHandlers(id, data);

  if (!isFigureShape(shape)) {
    // Dot nodes are rendered by DotNode.
    return null;
  }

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

  return (
    <div css={wrapperCss} data-test-subj="contextDiscoveryGraphShapeNode">
      <ShapeFigure
        shape={shape}
        color={color}
        borderWidth={toScreenLength(borderWidth)}
        borderAlpha={selected ? 1 : undefined}
        isInteractive={interactive}
        aria-label={interactive ? accessibleName : undefined}
        aria-hidden={isContainer ? true : undefined}
        data-test-subj="contextDiscoveryGraphShapeFigure"
        css={{
          // Clicks on the focused shape must not reach the pane (it zooms out).
          pointerEvents: isContainer && !selected ? 'none' : 'auto',
        }}
        {...focusHandlers}
      />
      {showLabel ? (
        <ShapeLabel
          label={label}
          count={count}
          fontScale={LABEL_FONT_SCALE[shape]}
          maxWidth={`max(${toLabelLength(2 * r)}, 16em)`}
          isCapitalized={isLabelCapitalized}
          isAriaHidden={interactive}
        />
      ) : null}
      <EdgeAnchor />
    </div>
  );
};

export const ShapeNode = memo(ShapeNodeComponent);

ShapeNode.displayName = 'ShapeNode';
