/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { keys, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { type Node, type NodeProps } from '@xyflow/react';
import React, { memo } from 'react';
import { getKindColors } from './discovery_colors';
import {
  KI_LABEL_CHAR_WIDTH_EM,
  KI_LABEL_FONT_RATIO,
  KI_LABEL_GAP_BELOW_RATIO,
  KI_LABEL_WIDTH_RATIO,
} from './discovery_constants';
import { truncateLabel } from './discovery_labels';
import type { DiscoveryNode, DiscoveryVisibility } from './discovery_types';

export interface DiscoveryKiLeafNodeData extends Record<string, unknown> {
  node: Extract<DiscoveryNode, { kind: 'ki' }>;
  visibility: DiscoveryVisibility;
  onKiClick: (kiId: string) => void;
}

export type DiscoveryKiLeafFlowNode = Node<DiscoveryKiLeafNodeData, 'discoveryKiLeaf'>;

const shellCss = (width: number, height: number) =>
  css({
    width,
    height,
    position: 'relative',
    boxSizing: 'border-box',
    overflow: 'visible',
  });

const circleCss = (
  diameter: number,
  fill: string,
  interactive: boolean
) =>
  css({
    width: diameter,
    height: diameter,
    borderRadius: '50%',
    backgroundColor: fill,
    boxSizing: 'border-box',
    cursor: interactive ? 'pointer' : 'default',
    pointerEvents: interactive ? 'auto' : 'none',
  });

const labelCss = (fontSize: number, top: number, width: number) =>
  css({
    position: 'absolute',
    left: '50%',
    top,
    transform: 'translateX(-50%)',
    width,
    fontSize,
    lineHeight: 1.2,
    textAlign: 'center',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    pointerEvents: 'none',
  });

const shapeOpacity = (visibility: DiscoveryVisibility): number => {
  if (visibility === 'visible' || visibility === 'container') {
    return 1;
  }
  if (visibility === 'dimmed') {
    return 0.15;
  }
  return 0;
};

export const DiscoveryKiLeafNode = memo(
  ({ data }: NodeProps<DiscoveryKiLeafFlowNode>): React.ReactElement => {
    const { euiTheme } = useEuiTheme();
    const { node, visibility, onKiClick } = data;
    const { r, label } = node;
    const diameter = r * 2;
    const colors = getKindColors(node, euiTheme, visibility);
    const interactive = visibility === 'visible';
    const fontSize = r * KI_LABEL_FONT_RATIO;
    const labelWidth = r * KI_LABEL_WIDTH_RATIO;
    const maxChars = Math.max(
      1,
      Math.floor(labelWidth / (fontSize * KI_LABEL_CHAR_WIDTH_EM))
    );
    const labelTop = diameter + r * KI_LABEL_GAP_BELOW_RATIO;
    const shellHeight = labelTop + fontSize * 1.2;
    const opacity = shapeOpacity(visibility);

    const activate = (): void => {
      if (!interactive) {
        return;
      }
      onKiClick(node.id);
    };

    return (
      <div
        css={shellCss(diameter, shellHeight)}
        data-test-subj="contextDiscoveryNode-ki"
        style={{ opacity }}
      >
        <div
          role={interactive ? 'button' : undefined}
          tabIndex={interactive ? 0 : undefined}
          aria-label={label}
          css={circleCss(diameter, colors.fill, interactive)}
          onClick={(event) => {
            event.stopPropagation();
            activate();
          }}
          onKeyDown={(event) => {
            if (event.key === keys.ENTER || event.key === keys.SPACE) {
              event.preventDefault();
              event.stopPropagation();
              activate();
            }
          }}
        />
        <div css={labelCss(fontSize, labelTop, labelWidth)}>
          {truncateLabel(label, maxChars)}
        </div>
      </div>
    );
  }
);

DiscoveryKiLeafNode.displayName = 'DiscoveryKiLeafNode';

export const discoveryKiLeafNodeTypes = {
  discoveryKiLeaf: DiscoveryKiLeafNode,
} as const;