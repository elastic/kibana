/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonIcon, EuiPanel, EuiToolTip, transparentize, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import {
  MiniMap,
  Panel,
  useInternalNode,
  useStore,
  type MiniMapNodeProps,
  type Viewport,
} from '@xyflow/react';
import React, {  useState } from 'react';
import { GROUP_COLORS, LEVELS } from '../levels';
import { isFigureShape } from './shapes/shape_figure';
import { SvgFigure } from './shapes/svg_figure';
import type { DiscoveryFlowNode } from './to_flow_node';
import { useCanvasColors } from './use_canvas_colors';
import { useFloatingShadow } from './use_floating_shadow';

const MINIMAP_MAX_WIDTH_PX = 128;
const MINIMAP_MAX_HEIGHT_PX = 96;
const MASK_ALPHA = 0.7;
const FADED_GROUP_ALPHA = 0.3;

const minimapAriaLabel = i18n.translate('xpack.contextEngine.discoveryGraph.minimapAriaLabel', {
  defaultMessage: 'Graph overview',
});
const hideLabel = i18n.translate('xpack.contextEngine.discoveryGraph.minimapHideLabel', {
  defaultMessage: 'Hide graph overview',
});
const showLabel = i18n.translate('xpack.contextEngine.discoveryGraph.minimapShowLabel', {
  defaultMessage: 'Show graph overview',
});

/** Largest box with the canvas aspect ratio that fits the maximum size. */
const getMinimapSize = (canvasWidth: number, canvasHeight: number) => {
  // The canvas is 0x0 until React Flow measures it.
  if (canvasWidth <= 0 || canvasHeight <= 0) {
    return { width: MINIMAP_MAX_WIDTH_PX, height: MINIMAP_MAX_HEIGHT_PX };
  }
  const scale = Math.min(MINIMAP_MAX_WIDTH_PX / canvasWidth, MINIMAP_MAX_HEIGHT_PX / canvasHeight);
  return { width: Math.round(canvasWidth * scale), height: Math.round(canvasHeight * scale) };
};

export const DiscoveryGraphMinimapNode = ({
  id,
  x,
  y,
  width,
  selected,
}: MiniMapNodeProps): React.ReactElement | null => {
  const { euiTheme } = useEuiTheme();
  const internalNode = useInternalNode<DiscoveryFlowNode>(id);
  const isTypeFocused = useStore((state) =>
    state.nodes.some(({ selected: isFocused, type }) => isFocused && type === LEVELS.type.shape)
  );

  if (internalNode === undefined) {
    return null;
  }

  const { level, groupId } = internalNode.data;
  const { shape } = LEVELS[level];

  // Types only show while focused, KI dots never.
  if (!isFigureShape(shape) || (level === 'type' && !selected)) {
    return null;
  }

  const groupColor = GROUP_COLORS[groupId](euiTheme);
  // The focused type has the same color as its group, so circles fade behind it.
  const isFaded = level === 'group' && isTypeFocused;

  return (
    <SvgFigure
      shape={shape}
      color={isFaded ? transparentize(groupColor, FADED_GROUP_ALPHA) : groupColor}
      x={x}
      y={y}
      size={width}
    />
  );
};

export interface DiscoveryGraphMinimapProps {
  /** Called with the new viewport once a click on the minimap has centered it. */
  onUserMove: (viewport: Viewport) => void;
}

export const DiscoveryGraphMinimap = ({
  onUserMove,
}: DiscoveryGraphMinimapProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const floatingShadow = useFloatingShadow();
  const { background } = useCanvasColors();
  const [isExpanded, setIsExpanded] = useState(true);
  const canvasWidth = useStore((state) => state.width);
  const canvasHeight = useStore((state) => state.height);

  const cardCss = css({
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: isExpanded ? background : undefined,
  });
  const toggleCss = css({
    position: 'absolute',
    top: euiTheme.size.xxs,
    right: euiTheme.size.xxs,
  });
  const toggleLabel = isExpanded ? hideLabel : showLabel;

  return (
    <Panel position="bottom-right">
      <EuiPanel
        hasBorder
        paddingSize={isExpanded ? 'none' : 'xs'}
        borderRadius="m"
        grow={false}
        css={[floatingShadow, cardCss]}
      >
        {isExpanded ? (
          <MiniMap
            maskColor={transparentize(background, MASK_ALPHA)}
            maskStrokeColor={euiTheme.colors.primary}
            maskStrokeWidth={1}
            bgColor={background}
            // Undoes the floating panel placement, the card around it is the panel.
            style={{
              ...getMinimapSize(canvasWidth, canvasHeight),
              position: 'relative',
              margin: 0,
              // React Flow's panel z-index would paint the minimap over the hide button.
              zIndex: 'auto',
            }}
            ariaLabel={minimapAriaLabel}
            nodeComponent={DiscoveryGraphMinimapNode}
          />
        ) : null}
        {/* The same button in both states, so it keeps keyboard focus. */}
        <div css={isExpanded ? toggleCss : undefined}>
          <EuiToolTip content={toggleLabel} position="left" disableScreenReaderOutput>
            <EuiButtonIcon
              display="empty"
              color="text"
              size={isExpanded ? 'xs' : 's'}
              iconType={isExpanded ? 'minus' : 'map'}
              aria-label={toggleLabel}
              onClick={() => setIsExpanded((expanded) => !expanded)}
              data-test-subj="contextDiscoveryGraphMinimapToggle"
            />
          </EuiToolTip>
        </div>
      </EuiPanel>
    </Panel>
  );
};
