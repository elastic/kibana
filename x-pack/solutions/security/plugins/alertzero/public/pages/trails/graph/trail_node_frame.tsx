/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useContext, useMemo } from 'react';
import { css } from '@emotion/react';
import { EuiBadge, EuiIcon, EuiLink, EuiText, useEuiTheme } from '@elastic/eui';
import type { EuiBadgeProps, EuiThemeComputed } from '@elastic/eui';
import type { TrailNode, TrailNodeStatus } from '@kbn/alertzero-common';
import { GRAPH_NODE_STATUS_LABELS, getGraphUnavailableReason, labelOrRaw } from '../translations';
import { TrailOriginContext } from './trail_origin_context';
import type { TrailDetailCell } from './trail_node_content';
import { isPendingStatus } from '../trail_status';
import { TrailNodeRings, TrailStackedGhost } from './trail_node_decorations';
import { TrailDetailsGrid } from './trail_node_details';
import {
  NODE_BORDER_RADIUS,
  NODE_HEADER_HEIGHT,
  NODE_ICON_BOX_SIZE,
  NODE_REASON_HEIGHT,
} from './trail_node_layout';
import { getNodeColorTokens, getNodeStyle } from './trail_node_style';
import { getTrailNodeDataSize } from './trail_view_model';

const STATUS_COLORS: Record<TrailNodeStatus, EuiBadgeProps['color']> = {
  completed: 'success',
  in_progress: 'primary',
  failed: 'danger',
  skipped: 'hollow',
  pending_creation: 'warning',
  unavailable: 'default',
};

const TrailNodeStatusBadge: React.FC<{ status: string }> = ({ status }) => (
  <EuiBadge
    data-test-subj="trailNodeStatus"
    color={
      Object.prototype.hasOwnProperty.call(STATUS_COLORS, status)
        ? STATUS_COLORS[status as TrailNodeStatus]
        : 'hollow'
    }
  >
    {labelOrRaw(GRAPH_NODE_STATUS_LABELS, status)}
  </EuiBadge>
);

const getCardCss = (euiTheme: EuiThemeComputed) => css`
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  background-color: ${euiTheme.colors.backgroundBasePlain};
  border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
  border-radius: ${NODE_BORDER_RADIUS}px;
  overflow: hidden;
`;

const getSectionCss = (euiTheme: EuiThemeComputed) => css`
  border-top: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
`;

interface TrailNodeFrameProps {
  node: TrailNode;
  title: string;
  /** The line under the title. */
  subtitle?: string;
  subtitleTestSubj?: string;
  /** The full text behind the subtitle, shown as its tooltip; the subtitle itself when unset. */
  subtitleTitle?: string;
  /** The title becomes a link when set; an unavailable node never gets one. */
  href?: string;
  /** The cells of the details grid, two per row. */
  details?: readonly TrailDetailCell[];
  /** Full-width lines under the grid. */
  notes?: readonly string[];
  /** Draws the ghost of a second card behind this one: the card stands for a group. */
  isStacked?: boolean;
  children?: React.ReactNode;
}

/**
 * The entity-card chrome every trail card shares: a header with the icon box, title, subtitle and
 * status badge, the details grid, and around the card the origin, pending and stacked decorations.
 */
export const TrailNodeFrame: React.FC<TrailNodeFrameProps> = ({
  node,
  title,
  subtitle,
  subtitleTestSubj = 'trailNodeSubtitle',
  subtitleTitle,
  href,
  details = [],
  notes = [],
  isStacked = false,
  children,
}) => {
  const { euiTheme } = useEuiTheme();
  const { width, height } = getTrailNodeDataSize(node);
  const { status, unavailableReason, unavailableDetail } = node;
  const isUnavailable = status === 'unavailable';
  const linkHref = isUnavailable ? undefined : href;
  const reasonText =
    isUnavailable && unavailableReason
      ? getGraphUnavailableReason(unavailableReason, unavailableDetail)
      : undefined;
  const nodeStyle = getNodeStyle(node);
  const tokens = getNodeColorTokens(euiTheme, nodeStyle.color);
  const isOrigin = useContext(TrailOriginContext).has(node.id);
  const isPending = node.type !== 'connector' && isPendingStatus(status);
  const cardCss = useMemo(() => getCardCss(euiTheme), [euiTheme]);
  const sectionCss = useMemo(() => getSectionCss(euiTheme), [euiTheme]);

  return (
    <div
      css={css`
        position: relative;
        isolation: isolate;
        width: ${width}px;
        height: ${height}px;
      `}
    >
      {isStacked ? <TrailStackedGhost /> : null}
      <div data-test-subj={`trailNode-${node.type}`} css={cardCss}>
        <div
          data-test-subj="trailNodeHeader"
          css={css`
            display: flex;
            align-items: center;
            flex-shrink: 0;
            height: ${NODE_HEADER_HEIGHT}px;
            padding: 0 12px;
            gap: 8px;
          `}
        >
          <div
            data-test-subj="trailNodeIconBox"
            css={css`
              display: flex;
              align-items: center;
              justify-content: center;
              flex-shrink: 0;
              width: ${NODE_ICON_BOX_SIZE}px;
              min-width: ${NODE_ICON_BOX_SIZE}px;
              height: ${NODE_ICON_BOX_SIZE}px;
              background-color: ${tokens.background};
              border-radius: ${NODE_BORDER_RADIUS}px;
            `}
          >
            <EuiIcon type={nodeStyle.icon} size="m" color={tokens.icon} aria-hidden={true} />
          </div>
          <div
            css={css`
              display: flex;
              flex-direction: column;
              justify-content: center;
              flex: 1;
              min-width: 0;
            `}
          >
            <EuiText
              size="xs"
              css={css`
                font-weight: ${euiTheme.font.weight.bold};
                line-height: ${euiTheme.size.l};
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
              `}
            >
              {linkHref ? (
                <EuiLink href={linkHref} target="_blank" external>
                  <span data-test-subj="trailNodeTitle">{title}</span>
                </EuiLink>
              ) : (
                <span data-test-subj="trailNodeTitle" title={title}>
                  {title}
                </span>
              )}
            </EuiText>
            {subtitle ? (
              <EuiText
                size="xs"
                color="subdued"
                data-test-subj={subtitleTestSubj}
                title={subtitleTitle ?? subtitle}
                css={css`
                  overflow: hidden;
                  text-overflow: ellipsis;
                  white-space: nowrap;
                `}
              >
                {subtitle}
              </EuiText>
            ) : null}
          </div>
          <div
            css={css`
              flex-shrink: 0;
            `}
          >
            <TrailNodeStatusBadge status={status} />
          </div>
        </div>
        {reasonText ? (
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="trailNodeUnavailableReason"
            title={reasonText}
            css={css`
              ${sectionCss}
              box-sizing: border-box;
              flex-shrink: 0;
              height: ${NODE_REASON_HEIGHT}px;
              padding: ${euiTheme.size.s} 12px;
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
            `}
          >
            {reasonText}
          </EuiText>
        ) : null}
        <TrailDetailsGrid details={details} notes={notes} />
        {children}
      </div>
      <TrailNodeRings isOrigin={isOrigin} isPending={isPending} />
    </div>
  );
};
