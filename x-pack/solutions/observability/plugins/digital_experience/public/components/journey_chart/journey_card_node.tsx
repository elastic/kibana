/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiPanel,
  EuiScreenReaderOnly,
  EuiText,
  EuiTextBlockTruncate,
  useEuiShadow,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { Node, NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  DIGITAL_EXPERIENCE_EBT_ELEMENTS,
} from '../../ebt_constants';
import { ShareBar, ShareValue } from '../bar_list';
import { getJourneyKind, getJourneyKindColor } from './journey_colors';
import type { JourneyNodeLayout } from './journey_layout';

/** Where a link meets a card: a port as thick as the link, on the edge of the card. */
export const HANDLE_WIDTH = 4;

export interface JourneyCardData extends Record<string, unknown> {
  layout: JourneyNodeLayout;
  /** The sessions of the column of the node, which its share is a share of. */
  columnValue: number;
  /** The share of the sessions of its column that went through the node, formatted. */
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

/** The step the journey is about is tinted, and the nodes that were left out are muted. */
const getPanelColor = (isAnchor: boolean, kind: ReturnType<typeof getJourneyKind>) => {
  if (isAnchor) {
    return 'primary' as const;
  }
  return kind === 'other' ? ('subdued' as const) : ('plain' as const);
};

/**
 * A place that sessions went through: what kind it is, its name, and its share of the sessions of its
 * column as a meter, a count and a percentage. A color on its edge, which the links that leave it
 * share, tells a page from a click and an action. The links meet it in ports on its sides. It is a
 * button when the chart has something to do with a click.
 */
export const JourneyCardNode = memo(({ data }: NodeProps<JourneyCardNodeType>) => {
  const {
    layout,
    columnValue,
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
  const kind = getJourneyKind(node);
  const kindColor = getJourneyKindColor(kind, euiThemeContext);
  // The column and the row tell the cards apart: the id of the node is the caller's, and is not made
  // an attribute of the page, as clicks are reported with all the attributes of what was clicked.
  const labelId = useGeneratedHtmlId({
    prefix: 'journeyCard',
    suffix: `${layout.columnIndex}-${Math.round(layout.rect.y)}`,
  });

  // What EUI does not give: the color of the kind on the edge of the card. The step the journey is
  // about and the nodes that were left out are told apart by the color of the panel.
  const panelCss = [
    css({
      width: '100%',
      height: '100%',
      paddingInline: euiTheme.size.m,
      borderInlineStart: `${euiTheme.size.xs} solid ${kindColor}`,
      opacity: isDimmed ? JOURNEY_DIMMED_OPACITY : 1,
    }),
    isHighlighted ? shadow : undefined,
  ];

  const ariaLabel = i18n.translate('xpack.digitalExperience.journeyChart.cardAriaLabel', {
    defaultMessage:
      '{kind}: {label}, {count, plural, one {{value} session} other {{value} sessions}}, {share} of the column',
    values: { kind: node.kind, label: node.label, count: node.value, value, share },
  });

  const content = (
    <EuiFlexGroup
      direction="column"
      justifyContent="spaceBetween"
      gutterSize="xs"
      responsive={false}
      css={{ height: '100%' }}
    >
      <EuiFlexItem grow={false}>
        <EuiHealth color={kindColor} textSize="xs">
          {node.kind}
        </EuiHealth>
        <EuiTextBlockTruncate lines={2} cloneElement>
          <EuiText
            size="s"
            title={node.label}
            data-test-subj={`journeyChartLabel-${node.id}`}
            css={{
              fontWeight: euiTheme.font.weight.semiBold,
              color: node.isOther ? euiTheme.colors.textPrimary : euiTheme.colors.textHeading,
              overflowWrap: 'anywhere',
            }}
          >
            {node.label}
          </EuiText>
        </EuiTextBlockTruncate>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem>
            <ShareBar
              value={node.value}
              total={columnValue}
              // Not the name of the card, which the card has: what the meter is of.
              label={i18n.translate('xpack.digitalExperience.journeyChart.shareBarAriaLabel', {
                defaultMessage: 'Share of the column',
              })}
              color={kindColor}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false} data-test-subj={`journeyChartShare-${node.id}`}>
            <ShareValue value={node.value} total={columnValue} wholePercent />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  const panelProps = {
    color: getPanelColor(isAnchor, kind),
    hasBorder: true,
    paddingSize: 's' as const,
    borderRadius: 'm' as const,
    css: panelCss,
    'data-test-subj': `journeyChartNode-${node.id}`,
    'data-kind': kind,
    onMouseEnter: () => onHighlight(nodeKey),
    onMouseLeave: () => onHighlight(null),
    onFocus: () => onHighlight(nodeKey),
    onBlur: () => onHighlight(null),
  };

  return (
    <>
      {isInteractive ? (
        <EuiPanel
          {...panelProps}
          // The name is the text of a node that the card points at, and not an attribute: a card is
          // named after a page, and clicks are reported with the attributes of what was clicked.
          aria-labelledby={labelId}
          onClick={() => onNodeClick(nodeKey)}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_JOURNEY_NODE,
            element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.JOURNEY_NODE,
          })}
        >
          <EuiScreenReaderOnly>
            <span id={labelId}>{ariaLabel}</span>
          </EuiScreenReaderOnly>
          {content}
        </EuiPanel>
      ) : (
        <EuiPanel {...panelProps}>{content}</EuiPanel>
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
