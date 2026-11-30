/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useContext, useMemo } from 'react';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import type { EuiThemeComputed } from '@elastic/eui';
import { EuiIcon, EuiText, EuiTextTruncate, euiCanAnimate, useEuiTheme } from '@elastic/eui';
import type { TrailConnectorKind, TrailNode } from '@kbn/alertzero-common';
import { createPulseKeyframes } from '../trail_shared';
import { isPendingStatus } from '../trail_status';
import { getConnectorLabel } from './trail_connector_label';
import { TrailNodesContext } from './trail_nodes_context';
import { TRAIL_CONNECTOR_BOX_HEIGHT, TRAIL_CONNECTOR_WIDTH } from './trail_view_model';
import type { TrailCanvasData } from './trail_view_model';

type ConnectorNode = Extract<TrailNode, { type: 'connector' }>;

// The geometry of the entity graph's event and relationship pills.
const PILL_HEIGHT = 26;
const PILL_BORDER_RADIUS = 9999;
const PILL_PADDING = '6px 8px';
const PILL_BORDER_WIDTH = 1;

/** Not in this EUI version: `securitySignal` became `shield` and `checkInCircleFilled` `checkCircleFill`. */
const CONNECTOR_ICONS: Record<TrailConnectorKind, string> = {
  execution: 'play',
  verdict: 'shield',
  record: 'folderOpen',
  outcome: 'checkCircleFill',
  detection: 'bell',
};

/** The pill pulses down to 0.4; the node ring, a larger target, to 0.3. */
const pulse = createPulseKeyframes(0.4);

/**
 * The border of a pending pill is drawn by an overlay so its opacity can pulse without fading the
 * label; under reduced motion the overlay is a static border.
 */
const getPendingRingCss = (borderColor: string) => css`
  &::after {
    content: '';
    position: absolute;
    inset: -${PILL_BORDER_WIDTH}px;
    border-radius: inherit;
    border: ${PILL_BORDER_WIDTH}px solid ${borderColor};
    pointer-events: none;

    ${euiCanAnimate} {
      animation: ${pulse} 1.2s ease-in-out infinite;
    }
  }
`;

const getPillCss = (euiTheme: EuiThemeComputed, status: string) => {
  const isPending = isPendingStatus(status);
  const borderColor = euiTheme.colors.borderBasePlain;

  return css`
    position: relative;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    height: ${PILL_HEIGHT}px;
    padding: ${PILL_PADDING};
    border-radius: ${PILL_BORDER_RADIUS}px;
    background-color: ${euiTheme.colors.backgroundLightPrimary};
    border-width: ${PILL_BORDER_WIDTH}px;
    border-style: ${status === 'skipped' ? 'dashed' : 'solid'};
    border-color: ${isPending ? 'transparent' : borderColor};
    ${isPending ? getPendingRingCss(borderColor) : ''}
  `;
};

/** Layout box of the connector: the pill is centered in it, so edges meet the middle of the pill. */
const BOX_CSS = css`
  box-sizing: border-box;
  display: flex;
  align-items: center;
  width: ${TRAIL_CONNECTOR_WIDTH}px;
  height: ${TRAIL_CONNECTOR_BOX_HEIGHT}px;
  text-wrap: nowrap;
`;

const getBadgeCss = (euiTheme: EuiThemeComputed) => css`
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  min-width: 20px;
  padding: ${euiTheme.size.xxs} ${euiTheme.size.xs};
  background-color: ${euiTheme.colors.backgroundBasePlain};
  border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
  border-radius: ${PILL_BORDER_RADIUS}px;
`;

interface TrailConnectorPillProps {
  label: string;
  connectorKind: string;
  status: string;
}

/** The pill itself: a badge with the connector kind icon and the label, truncated in the middle. */
const TrailConnectorPill: React.FC<TrailConnectorPillProps> = ({
  label,
  connectorKind,
  status,
}) => {
  const { euiTheme } = useEuiTheme();
  const pillCss = useMemo(() => getPillCss(euiTheme, status), [euiTheme, status]);
  const badgeCss = useMemo(() => getBadgeCss(euiTheme), [euiTheme]);
  const icon = Object.prototype.hasOwnProperty.call(CONNECTOR_ICONS, connectorKind)
    ? CONNECTOR_ICONS[connectorKind as TrailConnectorKind]
    : 'link';

  return (
    <div
      data-test-subj="trailConnectorPill"
      data-status={status}
      data-connector-kind={connectorKind}
      css={pillCss}
    >
      <span css={badgeCss}>
        <EuiIcon type={icon} size="s" aria-hidden={true} />
      </span>
      <EuiText
        color={euiTheme.colors.textHeading}
        css={css`
          flex: 1;
          min-width: 0;
          text-overflow: ellipsis;
          font-weight: ${euiTheme.font.weight.semiBold};
          font-size: ${euiTheme.font.scale.xs * 10.5}px;
        `}
      >
        <EuiTextTruncate truncation="middle" text={label} />
      </EuiText>
    </div>
  );
};

/**
 * Node component of a trail link: a non-interactive pill like the entity graph's event pills. The
 * canvas adds the left (target) and right (source) handles every node gets.
 */
export const TrailConnectorNode = memo<NodeProps>(({ data }) => {
  // The canvas passes the trail node as data, and only connector nodes are registered here.
  const connector = data as TrailCanvasData as ConnectorNode;
  const nodesById = useContext(TrailNodesContext);
  const label = useMemo(() => getConnectorLabel(connector, nodesById), [connector, nodesById]);

  return (
    <div data-test-subj="trailNode-connector" role="group" aria-label={label} css={BOX_CSS}>
      <TrailConnectorPill
        label={label}
        connectorKind={connector.details.connectorKind}
        status={connector.status}
      />
    </div>
  );
});

TrailConnectorNode.displayName = 'TrailConnectorNode';
