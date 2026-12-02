/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useContext, useMemo } from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiToolTip,
  euiCanAnimate,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiBadgeProps, EuiThemeComputed } from '@elastic/eui';
import type { TrailNode, TrailNodeStatus } from '@kbn/alertzero-common';
import {
  GRAPH_NODE_STATUS_LABELS,
  GRAPH_PANEL_CUE_TOOLTIP,
  PIN_MARK_LABEL,
  getGraphPanelCueLabel,
  getGraphUnavailableReason,
  labelOrRaw,
} from '../translations';
import { TrailOriginContext } from './trail_origin_context';
import { TrailPanelContext, hasTrailPanel } from './trail_panel_context';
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

/** Marks the details button of a card that opens its panel, so the graph can return the focus to it. */
export const TRAIL_PANEL_TRIGGER_ATTRIBUTE = 'data-trail-panel-trigger';

/** What a click inside the card leaves to its own control: a link or a button of the card. */
const OWN_CONTROL_SELECTOR = 'a, button, input, select, textarea, [role="button"], [role="link"]';

const PANEL_CARD_CSS = css`
  cursor: pointer;
`;

/** The entity graph's hover and keyboard focus look: the border turns primary and dashed, same width. */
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

  ${euiCanAnimate} {
    transition:
      border-color 0.2s ease,
      border-style 0.2s ease;
  }

  &:hover {
    border-color: ${euiTheme.colors.primary};
    border-style: dashed;
  }

  /* The React Flow node is focusable: the keyboard focus on it, as in the entity graph. */
  .react-flow__node:focus-visible & {
    border-color: ${euiTheme.colors.primary};
    border-style: dashed;
  }

  /* The keyboard focus on a control of the card, the details button or the title link. A rule of
     its own: an engine that does not know :has() would otherwise drop the rules above with it. */
  &:has(:focus-visible) {
    border-color: ${euiTheme.colors.primary};
    border-style: dashed;
  }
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
  /** Shows the pin mark in the header: the card holds the pinned alert alone. */
  isPinned?: boolean;
  /** A note card: the status badge shows only when the node is unavailable. */
  compact?: boolean;
  children?: React.ReactNode;
}

/**
 * The entity-card chrome every trail card shares: a header with the icon box, title, subtitle and
 * status badge, the details grid, and around the card the origin, pending and stacked decorations.
 * A `compact` card is a note: the same chrome, with the badge only when the node is unavailable.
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
  isPinned = false,
  compact = false,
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
  const panel = useContext(TrailPanelContext);
  const opensPanel = panel !== undefined && hasTrailPanel(node);
  const cardCss = useMemo(() => getCardCss(euiTheme), [euiTheme]);
  const sectionCss = useMemo(() => getSectionCss(euiTheme), [euiTheme]);

  // A click anywhere on the card opens its panel, except where it lands on a control of the card (the
  // title link, the details button), which keeps its own behaviour: the button opens the panel itself,
  // so the panel is not asked for twice. The keyboard goes through the details button.
  const handleCardClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const { currentTarget, target } = event;
    const control = target instanceof Element ? target.closest(OWN_CONTROL_SELECTOR) : null;
    if (control && currentTarget.contains(control)) return;
    panel?.openPanel(node.id);
  };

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
      <div
        data-test-subj={`trailNode-${node.type}`}
        // The card is a pointer convenience: the keyboard and assistive technology use the details button.
        role="presentation"
        css={opensPanel ? [cardCss, PANEL_CARD_CSS] : cardCss}
        onClick={opensPanel ? handleCardClick : undefined}
      >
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
          {isPinned ? (
            <span
              role="img"
              aria-label={PIN_MARK_LABEL}
              data-test-subj="trailNodePinMark"
              css={css`
                display: inline-flex;
                flex-shrink: 0;
              `}
            >
              <EuiIcon type="pinFill" size="m" color="primary" aria-hidden={true} />
            </span>
          ) : null}
          {compact && !isUnavailable ? null : (
            <div
              css={css`
                flex-shrink: 0;
              `}
            >
              <TrailNodeStatusBadge status={status} />
            </div>
          )}
          {opensPanel ? (
            <div
              css={css`
                flex-shrink: 0;
              `}
            >
              <EuiToolTip content={GRAPH_PANEL_CUE_TOOLTIP} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="inspect"
                  size="xs"
                  color="text"
                  data-test-subj="trailNodePanelCue"
                  aria-label={getGraphPanelCueLabel(title)}
                  aria-haspopup="dialog"
                  aria-expanded={panel?.openNodeId === node.id}
                  onClick={() => panel?.openPanel(node.id)}
                  {...{ [TRAIL_PANEL_TRIGGER_ATTRIBUTE]: node.id }}
                />
              </EuiToolTip>
            </div>
          ) : null}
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
