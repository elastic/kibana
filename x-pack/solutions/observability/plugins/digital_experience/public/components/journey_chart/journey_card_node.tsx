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
  EuiIcon,
  EuiPanel,
  EuiScreenReaderOnly,
  EuiText,
  EuiTextBlockTruncate,
  euiCanAnimate,
  useEuiShadow,
  useEuiTheme,
  useGeneratedHtmlId,
  type UseEuiTheme,
} from '@elastic/eui';
import type { Node, NodeProps } from '@xyflow/react';
import { Handle, Position, useViewportStore } from '@xyflow/react';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  DIGITAL_EXPERIENCE_EBT_ELEMENTS,
} from '../../ebt_constants';
import { ShareBar, ShareValue } from '../bar_list';
import { getJourneyKind, getJourneyKindColor, type JourneyKind } from './journey_colors';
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
  /** The card the pointer is on itself. */
  isFocused: boolean;
  /** Faded, because the pointer is on something it has nothing to do with. */
  isDimmed: boolean;
  /** The color of each link that meets the card, by the id of the link. */
  linkColors: Record<string, string>;
  onHighlight: (nodeKey: string | null) => void;
  onNodeClick: (nodeKey: string) => void;
}

export type JourneyCardNodeType = Node<JourneyCardData, 'journeyCard'>;

/**
 * The kind of a card in a word, so its badges have room: `Page` for `Viewed page`. The whole kind is
 * its hint and in its label.
 */
const SHORT_KINDS: Record<JourneyKind, string> = {
  page: i18n.translate('xpack.digitalExperience.journeyChart.kind.page', {
    defaultMessage: 'Page',
  }),
  click: i18n.translate('xpack.digitalExperience.journeyChart.kind.click', {
    defaultMessage: 'Click',
  }),
  action: i18n.translate('xpack.digitalExperience.journeyChart.kind.action', {
    defaultMessage: 'Action',
  }),
  other: i18n.translate('xpack.digitalExperience.journeyChart.kind.other', {
    defaultMessage: 'Other',
  }),
  exit: i18n.translate('xpack.digitalExperience.journeyChart.kind.exit', {
    defaultMessage: 'Exit',
  }),
  entry: i18n.translate('xpack.digitalExperience.journeyChart.kind.entry', {
    defaultMessage: 'Entry',
  }),
  continues: i18n.translate('xpack.digitalExperience.journeyChart.kind.continues', {
    defaultMessage: 'Continues',
  }),
  cutOff: i18n.translate('xpack.digitalExperience.journeyChart.kind.cutOff', {
    defaultMessage: 'Cut off',
  }),
};

/** How much of a card or a link that has nothing to do with what the pointer is on is left visible. */
export const JOURNEY_DIMMED_OPACITY = 0.35;

/**
 * The most the card the pointer is on grows: a little, toward the size its text reads at full size
 * at, so a chart zoomed out still reads where the pointer is without the card covering the cards
 * around it. The cards it lights up with it keep their size, as a path can light up many.
 */
const MAX_FOCUSED_SCALE = 1.25;

/** How much a card grows: only the one the pointer is on, up to what reads at full size at `zoom`. */
export const highlightScale = (
  zoom: number,
  { isFocused }: { isFocused: boolean; isHighlighted: boolean }
): number => {
  if (!isFocused || zoom <= 0) {
    return 1;
  }
  return Math.min(Math.max(1 / zoom, 1), MAX_FOCUSED_SCALE);
};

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

/** Kinds of nodes that stand for steps the chart does not show on their own. */
const MUTED_KINDS: ReadonlySet<JourneyKind> = new Set(['other', 'continues', 'cutOff']);

/**
 * The step the journey is about is tinted, and the nodes that were left out, or that the chart
 * stops showing, are muted.
 */
const getPanelColor = (isAnchor: boolean, kind: JourneyKind) => {
  if (isAnchor) {
    return 'primary' as const;
  }
  return MUTED_KINDS.has(kind) ? ('subdued' as const) : ('plain' as const);
};

/**
 * The color of a card's name: a link's for a card of steps that are not shown on their own, muted
 * for steps that were not read.
 */
const getLabelColor = (kind: JourneyKind, { colors }: UseEuiTheme['euiTheme']): string => {
  switch (kind) {
    case 'other':
    case 'continues':
      return colors.textPrimary;
    case 'cutOff':
      return colors.textSubdued;
    default:
      return colors.textHeading;
  }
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
    isFocused,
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
  // A card that would do nothing when clicked is no button, whatever the chart's cards are.
  const isButton = isInteractive && !node.isStatic;
  // Only a highlighted card follows the zoom, so zooming doesn't draw every card again.
  const scale = useViewportStore((state) =>
    highlightScale(isHighlighted ? state.transform[2] : 1, { isFocused, isHighlighted })
  );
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
      [euiCanAnimate]: {
        transition: `transform ${euiTheme.animation.fast} ${euiTheme.animation.resistance}`,
      },
    }),
    isHighlighted ? shadow : undefined,
  ];

  const badges = node.badges ?? [];
  const ariaLabel = [
    i18n.translate('xpack.digitalExperience.journeyChart.cardAriaLabel', {
      defaultMessage:
        '{kind}: {label}, {count, plural, one {{value} session} other {{value} sessions}}, {share} of the column',
      values: { kind: node.kind, label: node.label, count: node.value, value, share },
    }),
    ...badges.map(({ tooltip }) => tooltip),
    ...(node.change ? [`${node.change.label}: ${node.change.tooltip}`] : []),
  ].join('. ');

  const content = (
    <EuiFlexGroup
      direction="column"
      justifyContent="spaceBetween"
      gutterSize="xs"
      responsive={false}
      css={{ height: '100%' }}
    >
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem css={{ minInlineSize: 0 }}>
            <EuiHealth
              color={kindColor}
              textSize="xs"
              className="eui-textTruncate"
              title={node.kind}
              data-test-subj={`journeyChartKind-${node.id}`}
            >
              {SHORT_KINDS[kind]}
            </EuiHealth>
          </EuiFlexItem>
          {/*
            A hint on hover, not a tooltip: the card is the button, so a badge can't take the focus a
            tooltip needs, and the card's label already says it to screen readers.
          */}
          {badges.map(({ id, iconType, label, tooltip }) => (
            <EuiFlexItem grow={false} key={id}>
              <EuiText
                size="xs"
                color="danger"
                title={tooltip}
                aria-hidden={true}
                data-test-subj={`journeyChartBadge-${node.id}-${id}`}
              >
                <EuiIcon type={iconType} size="s" aria-hidden={true} /> {label}
              </EuiText>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
        <EuiTextBlockTruncate lines={2} cloneElement>
          <EuiText
            size="s"
            title={node.label}
            data-test-subj={`journeyChartLabel-${node.id}`}
            css={{
              fontWeight: euiTheme.font.weight.semiBold,
              color: getLabelColor(kind, euiTheme),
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
          {node.change && (
            <EuiFlexItem grow={false}>
              {/* A hint on hover, as a badge's: the card is the button, and its label says it. */}
              <EuiText
                size="xs"
                color={node.change.color}
                title={node.change.tooltip}
                aria-hidden={true}
                data-test-subj={`journeyChartChange-${node.id}`}
              >
                {node.change.label}
              </EuiText>
            </EuiFlexItem>
          )}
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
    // Runtime-computed: the zoom of the chart sets it. A card that grew covers the ports of its
    // links, which stay where the links meet the card at its own size.
    style:
      scale === 1
        ? undefined
        : { transform: `scale(${scale})`, position: 'relative' as const, zIndex: 1 },
    'data-test-subj': `journeyChartNode-${node.id}`,
    'data-kind': kind,
    onMouseEnter: () => onHighlight(nodeKey),
    onMouseLeave: () => onHighlight(null),
    onFocus: () => onHighlight(nodeKey),
    onBlur: () => onHighlight(null),
  };

  return (
    <>
      {isButton ? (
        <EuiPanel
          {...panelProps}
          // The name is the text of a node that the card points at, and not an attribute: a card is
          // named after a page, and clicks are reported with the attributes of what was clicked.
          aria-labelledby={labelId}
          onClick={() => onNodeClick(nodeKey)}
          {...getEbtProps(
            kind === 'continues'
              ? {
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CONFIGURE_JOURNEY,
                  element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.JOURNEY_CONTINUES,
                }
              : {
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_JOURNEY_NODE,
                  element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.JOURNEY_NODE,
                }
          )}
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
