/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel, EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import { Panel, useStore, ViewportPortal } from '@xyflow/react';
import React, { useMemo } from 'react';
import { WORLD_SIZE } from '../../constants';
import { getBlobShapeOptions, getShapeInnerRadiusRatio } from '../shapes/shape_path';
import { useDiscoveryGraphSettings } from '../../settings/settings_context';
import type { DebugSettings } from '../../settings/types';
import type { DiscoveryNode, RenderedNode } from '../../types';
import { useDebugFps } from './use_debug_fps';

const NODE_INFO_FONT_MIN = 6;
const NODE_INFO_FONT_MAX = 48;
const NODE_INFO_FONT_RATIO = 0.06;
const WORLD_LABEL_FONT_SIZE = 24;
const NODE_INFO_LABEL_GAP_RATIO = 0.15;

const worldBoundsLabel = (size: number): string =>
  i18n.translate('xpack.contextEngine.discoveryGraph.debug.worldBoundsLabel', {
    defaultMessage: 'world {size}x{size}',
    values: { size },
  });

const overlayRootCss = css({
  pointerEvents: 'none',
});

const worldSvgCss = css({
  overflow: 'visible',
  pointerEvents: 'none',
});

const statsPanelCss = css({
  pointerEvents: 'none',
});

const isAnyDebugEnabled = (debug: DebugSettings): boolean =>
  debug.outlines || debug.innerCircles || debug.worldBounds || debug.nodeInfo || debug.stats;

const getNodeInfoFontSize = (radius: number): number =>
  Math.min(NODE_INFO_FONT_MAX, Math.max(NODE_INFO_FONT_MIN, radius * NODE_INFO_FONT_RATIO));

const formatNodeInfo = (node: DiscoveryNode): string =>
  `${node.level}:${node.key} r=${node.r.toFixed(1)}`;

interface LevelCounts {
  group: number;
  type: number;
  ki: number;
  total: number;
}

const countRenderedByLevel = (renderedNodes: readonly RenderedNode[]): LevelCounts => {
  let group = 0;
  let type = 0;
  let ki = 0;
  for (const { node } of renderedNodes) {
    if (node.level === 'group') {
      group += 1;
    } else if (node.level === 'type') {
      type += 1;
    } else {
      ki += 1;
    }
  }
  return { group, type, ki, total: renderedNodes.length };
};

interface DebugWorldLayerProps {
  renderedNodes: readonly RenderedNode[];
  debug: DebugSettings;
}

const DebugWorldLayer = ({ renderedNodes, debug }: DebugWorldLayerProps): React.ReactElement => {
  const {
    settings: { geometry },
  } = useDiscoveryGraphSettings();
  const { euiTheme } = useEuiTheme();
  const outlineStroke = euiTheme.colors.borderStrongDanger;
  const innerCircleStroke = euiTheme.colors.borderStrongPrimary;
  const boundsStroke = euiTheme.colors.danger;
  const labelFill = euiTheme.colors.text;
  const worldLabel = worldBoundsLabel(WORLD_SIZE);

  const innerCircles = useMemo(
    () =>
      renderedNodes
        .filter(({ node }) => node.level === 'group' || node.level === 'type')
        .map(({ node }) => {
          const shape = geometry.shapes[node.level];
          const innerRadiusRatio = getShapeInnerRadiusRatio(
            shape,
            getBlobShapeOptions(geometry, node.key)
          );
          return { node, innerR: node.r * innerRadiusRatio };
        }),
    [geometry, renderedNodes]
  );

  return (
    <ViewportPortal>
      <svg
        width={WORLD_SIZE}
        height={WORLD_SIZE}
        viewBox={`0 0 ${WORLD_SIZE} ${WORLD_SIZE}`}
        css={worldSvgCss}
        aria-hidden
      >
        {debug.worldBounds ? (
          <g data-test-subj="contextDiscoveryGraphDebugWorldBounds">
            <rect
              x={0}
              y={0}
              width={WORLD_SIZE}
              height={WORLD_SIZE}
              fill="none"
              stroke={boundsStroke}
              strokeWidth={1}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={12}
              y={WORLD_LABEL_FONT_SIZE}
              fill={labelFill}
              fontSize={WORLD_LABEL_FONT_SIZE}
            >
              {worldLabel}
            </text>
          </g>
        ) : null}
        {debug.outlines ? (
          <g data-test-subj="contextDiscoveryGraphDebugOutlines">
            {renderedNodes.map(({ node }) => (
              <circle
                key={`outline-${node.id}`}
                cx={node.cx}
                cy={node.cy}
                r={node.r}
                fill="none"
                stroke={outlineStroke}
                strokeWidth={1}
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        ) : null}
        {debug.innerCircles ? (
          <g data-test-subj="contextDiscoveryGraphDebugInnerCircles">
            {innerCircles.map(({ node, innerR }) => (
              <circle
                key={`inner-${node.id}`}
                cx={node.cx}
                cy={node.cy}
                r={innerR}
                fill="none"
                stroke={innerCircleStroke}
                strokeWidth={1}
                strokeDasharray="2 4"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        ) : null}
        {debug.nodeInfo ? (
          <g data-test-subj="contextDiscoveryGraphDebugNodeInfo">
            {renderedNodes.map(({ node }) => {
              const fontSize = getNodeInfoFontSize(node.r);
              const y = node.cy - node.r - fontSize * NODE_INFO_LABEL_GAP_RATIO;
              return (
                <text
                  key={`info-${node.id}`}
                  x={node.cx}
                  y={y}
                  fill={labelFill}
                  fontSize={fontSize}
                  textAnchor="middle"
                >
                  {formatNodeInfo(node)}
                </text>
              );
            })}
          </g>
        ) : null}
      </svg>
    </ViewportPortal>
  );
};

interface DebugStatsPanelProps {
  renderedNodes: readonly RenderedNode[];
}

const DebugStatsPanel = ({ renderedNodes }: DebugStatsPanelProps): React.ReactElement => {
  const fps = useDebugFps();
  const zoom = useStore((state) => state.transform[2]);
  const counts = useMemo(() => countRenderedByLevel(renderedNodes), [renderedNodes]);
  const zoomText = zoom.toFixed(3);

  return (
    <Panel position="top-left">
      <EuiPanel
        paddingSize="s"
        hasShadow={false}
        data-test-subj="contextDiscoveryGraphDebugStats"
        css={statsPanelCss}
      >
        <EuiText size="xs">
          <p>
            {i18n.translate('xpack.contextEngine.discoveryGraph.debug.statsFps', {
              defaultMessage: 'FPS: {fps}',
              values: { fps },
            })}
          </p>
          <p>
            {i18n.translate('xpack.contextEngine.discoveryGraph.debug.statsZoom', {
              defaultMessage: 'Zoom: {zoom}',
              values: { zoom: zoomText },
            })}
          </p>
          <p>
            {i18n.translate('xpack.contextEngine.discoveryGraph.debug.statsNodes', {
              defaultMessage:
                'Nodes: {total} ({group, number} group / {type, number} type / {ki, number} ki)',
              values: {
                total: counts.total,
                group: counts.group,
                type: counts.type,
                ki: counts.ki,
              },
            })}
          </p>
        </EuiText>
      </EuiPanel>
    </Panel>
  );
};

export interface DiscoveryGraphDebugOverlayProps {
  renderedNodes: readonly RenderedNode[];
}

export const DiscoveryGraphDebugOverlay = ({
  renderedNodes,
}: DiscoveryGraphDebugOverlayProps): React.ReactElement | null => {
  const {
    settings: { debug },
  } = useDiscoveryGraphSettings();

  if (!isAnyDebugEnabled(debug)) {
    return null;
  }

  const showWorldLayer =
    debug.outlines || debug.innerCircles || debug.worldBounds || debug.nodeInfo;

  return (
    <div css={overlayRootCss}>
      {showWorldLayer ? <DebugWorldLayer renderedNodes={renderedNodes} debug={debug} /> : null}
      {debug.stats ? <DebugStatsPanel renderedNodes={renderedNodes} /> : null}
    </div>
  );
};
