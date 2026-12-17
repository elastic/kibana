/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { css } from '@emotion/react';
import { useEuiFontSize, useEuiShadow, useEuiTheme } from '@elastic/eui';
import type { Node, NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  DIGITAL_EXPERIENCE_EBT_ELEMENTS,
} from '../../ebt_constants';
import { getJourneyKind, getJourneyKindColor } from './journey_colors';
import type { JourneyNodeLayout } from './journey_layout';

/** Where a link meets a card: a port as thick as the link, on the edge of the card. */
export const HANDLE_WIDTH = 4;

export interface JourneyCardData extends Record<string, unknown> {
  layout: JourneyNodeLayout;
  /** The share of the sessions of its column that went through the node, from 0 to 1. */
  shareRatio: number;
  /** The same, formatted. */
  share: string;
  /** How many sessions went through the node, formatted. */
  value: string;
  /** In the column of the step the journey is about. */
  isAnchor: boolean;
  isInteractive: boolean;
  /** On what the pointer is on, or next to it. */
  isHighlighted: boolean;
  /** Faded, because the pointer is on something it has nothing to do with. */
  isDimmed: boolean;
  /** The color of each link that meets the card, by the id of the link. */
  linkColors: Record<string, string>;
  onHighlight: (nodeKey: string | null) => void;
  onNodeClick: (nodeKey: string) => void;
}

export type JourneyCardNodeType = Node<JourneyCardData, 'journeyCard'>;

/** How much of a card or a link that has nothing to do with what the pointer is on is left visible. */
export const JOURNEY_DIMMED_OPACITY = 0.35;

const handleCss = (background: string, top: number, height: number) =>
  css({
    top,
    height,
    minHeight: height,
    width: HANDLE_WIDTH,
    minWidth: HANDLE_WIDTH,
    transform: 'none',
    border: 'none',
    borderRadius: HANDLE_WIDTH / 2,
    background,
    pointerEvents: 'none',
  });

/**
 * A place that sessions went through: what kind it is, its name, and its share of the sessions of its
 * column as a meter, a percentage and their count. A color on its edge, which the links that leave it
 * share, tells a page from a click and an action. The links meet it in ports on its sides. It is a
 * button when the chart has something to do with a click.
 */
export const JourneyCardNode = memo(({ data }: NodeProps<JourneyCardNodeType>) => {
  const {
    layout,
    shareRatio,
    share,
    value,
    isAnchor,
    isInteractive,
    isHighlighted,
    isDimmed,
    linkColors,
    onHighlight,
    onNodeClick,
  } = data;
  const { key: nodeKey, node, outgoing, incoming } = layout;
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;
  const shadow = useEuiShadow('m');
  const textFontSize = useEuiFontSize('s');
  const smallFontSize = useEuiFontSize('xs');
  const kind = getJourneyKind(node);
  const kindColor = getJourneyKindColor(kind, euiThemeContext);

  const cardCss = [
    css({
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      width: '100%',
      height: '100%',
      padding: `${euiTheme.size.s} ${euiTheme.size.m} ${euiTheme.size.s} ${euiTheme.size.m}`,
      background: isAnchor ? euiTheme.colors.backgroundBasePrimary : euiTheme.colors.emptyShade,
      border: isAnchor
        ? `2px solid ${euiTheme.colors.borderStrongPrimary}`
        : `1px ${kind === 'other' ? 'dashed' : 'solid'} ${euiTheme.colors.borderBasePlain}`,
      borderInlineStart: `4px solid ${kindColor}`,
      borderRadius: euiTheme.border.radius.medium,
      color: euiTheme.colors.textHeading,
      textAlign: 'start',
      cursor: isInteractive ? 'pointer' : 'default',
      opacity: isDimmed ? JOURNEY_DIMMED_OPACITY : 1,
      '&:focus-visible': {
        outline: `${euiTheme.focus.width} solid ${euiTheme.focus.color}`,
        outlineOffset: euiTheme.size.xxs,
      },
    }),
    isHighlighted ? shadow : undefined,
  ];

  const content = (
    <>
      <span css={{ display: 'flex', flexDirection: 'column', gap: euiTheme.size.xxs }}>
        <span
          css={{
            display: 'flex',
            alignItems: 'center',
            gap: euiTheme.size.xs,
            fontSize: smallFontSize.fontSize,
            lineHeight: smallFontSize.lineHeight,
            color: euiTheme.colors.textSubdued,
          }}
        >
          <span
            aria-hidden="true"
            css={{
              width: euiTheme.size.s,
              height: euiTheme.size.s,
              borderRadius: '50%',
              background: kindColor,
            }}
          />
          {node.kind}
        </span>
        <span
          title={node.label}
          data-test-subj={`journeyChartLabel-${node.id}`}
          css={{
            fontSize: textFontSize.fontSize,
            lineHeight: textFontSize.lineHeight,
            fontWeight: euiTheme.font.weight.semiBold,
            color: node.isOther ? euiTheme.colors.textPrimary : euiTheme.colors.textHeading,
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            overflowWrap: 'anywhere',
          }}
        >
          {node.label}
        </span>
      </span>
      <span
        css={{
          display: 'flex',
          alignItems: 'center',
          gap: euiTheme.size.s,
          fontSize: smallFontSize.fontSize,
          lineHeight: smallFontSize.lineHeight,
        }}
      >
        {/* Its share of the column, as long as the share is, so that the big ones are seen before they are read. */}
        <span
          aria-hidden="true"
          css={{
            flex: 1,
            height: euiTheme.size.xs,
            borderRadius: euiTheme.size.xxs,
            background: euiTheme.colors.backgroundBaseSubdued,
            overflow: 'hidden',
          }}
        >
          <span
            data-test-subj={`journeyChartMeter-${node.id}`}
            css={{
              display: 'block',
              width: `${Math.round(Math.min(1, Math.max(0, shareRatio)) * 100)}%`,
              height: '100%',
              background: kindColor,
            }}
          />
        </span>
        <span data-test-subj={`journeyChartShare-${node.id}`} css={{ whiteSpace: 'nowrap' }}>
          <strong>{share}</strong>
          {` · ${value}`}
        </span>
      </span>
    </>
  );

  const ariaLabel = i18n.translate('xpack.digitalExperience.journeyChart.cardAriaLabel', {
    defaultMessage:
      '{kind}: {label}, {count, plural, one {{value} session} other {{value} sessions}}, {share} of the column',
    values: { kind: node.kind, label: node.label, count: node.value, value, share },
  });
  const hover = {
    onMouseEnter: () => onHighlight(nodeKey),
    onMouseLeave: () => onHighlight(null),
    onFocus: () => onHighlight(nodeKey),
    onBlur: () => onHighlight(null),
  };

  return (
    <>
      {isInteractive ? (
        <button
          type="button"
          aria-label={ariaLabel}
          css={cardCss}
          data-test-subj={`journeyChartNode-${node.id}`}
          data-kind={kind}
          onClick={() => onNodeClick(nodeKey)}
          {...hover}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_JOURNEY_NODE,
            element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.JOURNEY_NODE,
          })}
        >
          {content}
        </button>
      ) : (
        <div
          css={cardCss}
          data-test-subj={`journeyChartNode-${node.id}`}
          data-kind={kind}
          {...hover}
        >
          {content}
        </div>
      )}

      {/* One port for each link, as thick as it and in its color, where the link meets the card. */}
      {outgoing.map(({ linkId, y, height }) => (
        <Handle
          key={`out-${linkId}`}
          id={linkId}
          type="source"
          position={Position.Right}
          isConnectable={false}
          css={handleCss(linkColors[linkId] ?? kindColor, y, height)}
          style={{ right: -HANDLE_WIDTH }}
        />
      ))}
      {incoming.map(({ linkId, y, height }) => (
        <Handle
          key={`in-${linkId}`}
          id={linkId}
          type="target"
          position={Position.Left}
          isConnectable={false}
          css={handleCss(linkColors[linkId] ?? kindColor, y, height)}
          style={{ left: -HANDLE_WIDTH }}
        />
      ))}
    </>
  );
});

JourneyCardNode.displayName = 'JourneyCardNode';
