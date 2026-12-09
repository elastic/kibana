/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiPopover,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { Breakdown } from './facets';
import { ConfidenceBar } from './confidence_bar';
import { GroupHoverCard } from './node_hover_card';
import {
  OTHER_KEY,
  colorIndexFor,
  detailFor,
  inset,
  readableTextColor,
  squarify,
  withOtherTile,
} from './treemap_layout';
import { useElementWidth } from './use_element_width';

/** Tiles shown before the rest fold into one "+N more" tile. */
export const TILE_LIMIT = 12;
/** Smaller than about this and a tile cannot be read, so it folds into "+N more". */
const MIN_TILE_AREA = 2400;
const GAP = 4;
/** The strip's body is this tall however much there is to show. */
export const STRIP_HEIGHT = 190;
export const COLLAPSED_KEY = 'nightshift.knowledge.overviewCollapsed';

export const readStripCollapsed = (): boolean => {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
};

const writeStripCollapsed = (collapsed: boolean) => {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // Not remembered; the strip still works.
  }
};

export interface StripTile {
  value: string;
  label: string;
  icon?: IconType;
  /** A colour that means something (a kind of entry); otherwise one is picked per key. */
  color?: string;
  breakdown: Breakdown;
  /** The first few entries, for the hover card. */
  top: string[];
}

/**
 * A compact overview above the list: one tile per group (the same grouping as the list, type when
 * the list is flat), as big as its share of the results. A tile is also the filter: clicking it
 * adds or removes it. A fixed height, so it never pushes the list down more as the data grows.
 */
export const OverviewStrip = ({
  dimension,
  dimensionLabel,
  tiles,
  selected,
  total,
  onToggle,
}: {
  dimension: string;
  dimensionLabel: string;
  tiles: StripTile[];
  selected: string[];
  total: number;
  onToggle: (value: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [collapsed, setCollapsed] = useState(readStripCollapsed);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const width = useElementWidth(container) ?? 900;
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const palette = Object.values(euiTheme.colors.vis).filter(
    (value): value is string => typeof value === 'string' && value.startsWith('#')
  );
  const colorOf = (tile?: StripTile, key?: string) =>
    tile?.color ??
    palette[colorIndexFor(key ?? '', Math.max(palette.length, 1))] ??
    euiTheme.colors.primary;

  const byValue = useMemo(() => new Map(tiles.map((tile) => [tile.value, tile])), [tiles]);
  const visible = useMemo(() => tiles.filter((tile) => tile.breakdown.count > 0), [tiles]);
  const { tiles: shown, hidden } = useMemo(
    () =>
      withOtherTile(
        tiles.map((tile) => ({ key: tile.value, value: tile.breakdown.count })),
        width,
        STRIP_HEIGHT,
        { limit: TILE_LIMIT, minArea: MIN_TILE_AREA }
      ),
    [tiles, width]
  );
  const rects = useMemo(() => squarify(shown, width, STRIP_HEIGHT), [shown, width]);
  const shownKeys = new Set(shown.map((item) => item.key));
  const rest = visible.filter((tile) => !shownKeys.has(tile.value));
  const otherBreakdown = rest.reduce<Breakdown>(
    (sum, tile) => ({
      count: sum.count + tile.breakdown.count,
      high: sum.high + tile.breakdown.high,
      medium: sum.medium + tile.breakdown.medium,
      low: sum.low + tile.breakdown.low,
    }),
    { count: 0, high: 0, medium: 0, low: 0 }
  );
  const anySelected = selected.length > 0;
  const percentOf = (count: number) => (total === 0 ? 0 : Math.round((count / total) * 100));
  const toggleCollapsed = () => {
    writeStripCollapsed(!collapsed);
    setCollapsed(!collapsed);
  };

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="s"
      data-test-subj="nightshiftKnowledgeOverview"
      className={css`
        margin-block-end: ${euiTheme.size.s};
        border-radius: ${euiTheme.border.radius.medium};
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType={collapsed ? 'chevronSingleRight' : 'chevronSingleDown'}
            size="xs"
            color="text"
            aria-expanded={!collapsed}
            aria-label={
              collapsed
                ? i18n.translate('xpack.nightshift.knowledge.overview.expand', {
                    defaultMessage: 'Show overview',
                  })
                : i18n.translate('xpack.nightshift.knowledge.overview.collapse', {
                    defaultMessage: 'Hide overview',
                  })
            }
            onClick={toggleCollapsed}
            data-test-subj="nightshiftKnowledgeOverviewToggle"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>
              {i18n.translate('xpack.nightshift.knowledge.overview.title', {
                defaultMessage: 'Overview',
              })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.nightshift.knowledge.overview.by', {
              defaultMessage: 'Entries by {group}',
              values: { group: dimensionLabel.toLowerCase() },
            })}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      {collapsed ? null : (
        <div
          ref={setContainer}
          role="group"
          data-dimension={dimension}
          data-test-subj="nightshiftKnowledgeOverviewBody"
          aria-label={i18n.translate('xpack.nightshift.knowledge.overview.label', {
            defaultMessage: 'Entries by {group}',
            values: { group: dimensionLabel.toLowerCase() },
          })}
          className={css`
            position: relative;
            overflow: hidden;
            height: ${STRIP_HEIGHT}px;
            margin-block-start: ${euiTheme.size.s};
          `}
        >
          {rects.length === 0 ? (
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.nightshift.knowledge.overview.empty', {
                defaultMessage: 'Nothing matches these filters',
              })}
            </EuiText>
          ) : null}
          {rects.map((rect) => {
            const isOther = rect.key === OTHER_KEY;
            const tile = isOther ? undefined : byValue.get(rect.key);
            const breakdown = isOther ? otherBreakdown : (tile?.breakdown as Breakdown);
            const label = isOther
              ? i18n.translate('xpack.nightshift.knowledge.overview.more', {
                  defaultMessage: '+{count} more',
                  values: { count: hidden },
                })
              : (tile?.label ?? rect.key);
            const box = inset(rect, GAP);
            const detail = detailFor(box.width, box.height);
            const isSelected = !isOther && selected.includes(rect.key);
            const background = isOther ? euiTheme.colors.lightShade : colorOf(tile, rect.key);
            const text = isOther ? euiTheme.colors.text : readableTextColor(background);
            const button = (
              <button
                type="button"
                aria-pressed={isOther ? undefined : isSelected}
                aria-label={`${label}: ${rect.value}`}
                onClick={() => (isOther ? setIsMoreOpen(true) : onToggle(rect.key))}
                data-test-subj={`nightshiftKnowledgeOverviewTile-${rect.key}`}
                className={css`
                  position: relative;
                  display: flex;
                  flex-direction: column;
                  justify-content: space-between;
                  inline-size: 100%;
                  block-size: 100%;
                  padding: ${detail === 'count' ? '2px 4px' : '6px 8px 10px'};
                  border-radius: ${euiTheme.border.radius.medium};
                  text-align: start;
                  overflow: hidden;
                  color: ${text};
                  background: ${background};
                  opacity: ${anySelected && !isSelected && !isOther ? 0.5 : 1};
                  outline: ${isSelected ? `3px solid ${euiTheme.colors.fullShade}` : 'none'};
                  outline-offset: -3px;
                  &:hover {
                    filter: brightness(0.93);
                  }
                  &:focus-visible {
                    outline: 3px solid ${euiTheme.colors.primary};
                    outline-offset: 1px;
                  }
                `}
              >
                {detail === 'full' ? (
                  <>
                    <span
                      className={css`
                        display: flex;
                        align-items: center;
                        gap: 6px;
                        font-weight: ${euiTheme.font.weight.semiBold};
                        overflow: hidden;
                        text-overflow: ellipsis;
                        white-space: nowrap;
                      `}
                    >
                      {tile?.icon ? (
                        <EuiIcon type={tile.icon} color={text} size="s" aria-hidden />
                      ) : null}
                      {label}
                    </span>
                    <span
                      className={css`
                        font-size: ${Math.min(32, Math.max(20, box.width / 6))}px;
                        font-weight: ${euiTheme.font.weight.bold};
                        line-height: 1;
                      `}
                    >
                      {rect.value.toLocaleString()}
                    </span>
                  </>
                ) : detail === 'line' ? (
                  <span
                    className={css`
                      overflow: hidden;
                      text-overflow: ellipsis;
                      white-space: nowrap;
                      font-size: 12px;
                    `}
                  >
                    {label} <strong>{rect.value.toLocaleString()}</strong>
                  </span>
                ) : (
                  <strong>{rect.value.toLocaleString()}</strong>
                )}
                {detail !== 'count' ? (
                  <span
                    className={css`
                      position: absolute;
                      inset-inline: 0;
                      inset-block-end: 0;
                    `}
                  >
                    <ConfidenceBar breakdown={breakdown} height={3} />
                  </span>
                ) : null}
              </button>
            );
            const card = (
              <GroupHoverCard
                data={{
                  label: isOther ? label : (tile?.label ?? rect.key),
                  dimensionLabel,
                  icon: tile?.icon,
                  color: tile?.color,
                  count: rect.value,
                  percent: percentOf(rect.value),
                  breakdown,
                  top: tile?.top ?? rest.slice(0, 3).map((item) => item.label),
                }}
              />
            );

            return (
              <div
                key={rect.key}
                className={css`
                  position: absolute;
                  left: ${box.left}px;
                  top: ${box.top}px;
                  inline-size: ${box.width}px;
                  block-size: ${box.height}px;
                `}
              >
                {isOther ? (
                  <EuiPopover
                    isOpen={isMoreOpen}
                    closePopover={() => setIsMoreOpen(false)}
                    anchorPosition="downCenter"
                    display="block"
                    panelPaddingSize="s"
                    // The popover's own wrappers must fill the tile, or the button's 100% height
                    // resolves to its content and the "+N more" tile leaves empty space below it.
                    className={css`
                      block-size: 100%;
                      .euiPopover__anchor {
                        block-size: 100%;
                      }
                    `}
                    button={button}
                    panelProps={{ 'data-test-subj': 'nightshiftKnowledgeOverviewMorePanel' }}
                    panelStyle={{ maxBlockSize: 320, overflowY: 'auto', inlineSize: 280 }}
                    repositionOnScroll
                  >
                    {rest.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        aria-pressed={selected.includes(item.value)}
                        onClick={() => onToggle(item.value)}
                        data-test-subj={`nightshiftKnowledgeOverviewMore-${item.value}`}
                        className={css`
                          display: block;
                          inline-size: 100%;
                          padding: 4px 6px;
                          text-align: start;
                          border-radius: ${euiTheme.border.radius.small};
                          background: ${
                            selected.includes(item.value)
                              ? euiTheme.colors.backgroundBaseInteractiveSelect
                              : 'transparent'
                          };
                          &:hover {
                            background: ${euiTheme.colors.backgroundBaseInteractiveHover};
                          }
                        `}
                      >
                        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                          <EuiFlexItem
                            className={css`
                              min-width: 0;
                              overflow: hidden;
                              text-overflow: ellipsis;
                              white-space: nowrap;
                            `}
                          >
                            <EuiText size="s">{item.label}</EuiText>
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiText size="s">
                              <strong>{item.breakdown.count.toLocaleString()}</strong>
                            </EuiText>
                          </EuiFlexItem>
                        </EuiFlexGroup>
                        <ConfidenceBar breakdown={item.breakdown} height={3} />
                      </button>
                    ))}
                  </EuiPopover>
                ) : (
                  <EuiToolTip
                    content={card}
                    position="top"
                    display="block"
                    anchorProps={{
                      className: css`
                        display: block;
                        block-size: 100%;
                      `,
                    }}
                  >
                    {button}
                  </EuiToolTip>
                )}
              </div>
            );
          })}
        </div>
      )}
    </EuiPanel>
  );
};
