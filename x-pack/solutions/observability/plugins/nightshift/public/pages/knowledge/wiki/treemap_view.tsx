/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { Breakdown, Dimension } from './facets';
import { ConfidenceBar } from './filter_list';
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

/** Tiles shown before the rest fold into one "other" tile that opens on click. */
export const TILE_LIMIT = 12;
/** Smaller than about this and a tile cannot be read, so it folds into "other". */
const MIN_TILE_AREA = 3200;
const GAP = 4;

export const TREEMAP_DIMENSIONS: Array<{ id: Dimension; label: string }> = [
  {
    id: 'type',
    label: i18n.translate('xpack.nightshift.knowledge.treemap.type', { defaultMessage: 'Type' }),
  },
  {
    id: 'team',
    label: i18n.translate('xpack.nightshift.knowledge.treemap.team', { defaultMessage: 'Team' }),
  },
  {
    id: 'service',
    label: i18n.translate('xpack.nightshift.knowledge.treemap.service', {
      defaultMessage: 'Service',
    }),
  },
  {
    id: 'confidence',
    label: i18n.translate('xpack.nightshift.knowledge.treemap.confidence', {
      defaultMessage: 'Confidence',
    }),
  },
  {
    id: 'source',
    label: i18n.translate('xpack.nightshift.knowledge.treemap.source', {
      defaultMessage: 'Source',
    }),
  },
  {
    id: 'investigation',
    label: i18n.translate('xpack.nightshift.knowledge.treemap.investigation', {
      defaultMessage: 'Investigation',
    }),
  },
];

export interface TreemapTile {
  value: string;
  label: string;
  icon?: IconType;
  /** A colour that means something (a kind of entry); otherwise one is picked per key. */
  color?: string;
  breakdown: Breakdown;
  /** The first few entries, for the tooltip. */
  top: string[];
}

/**
 * The matches as a treemap: one tile per type (or team, service, confidence level or source),
 * as big as its share of the results. A tile is also the filter: clicking it adds or removes it.
 */
export const TreemapView = ({
  dimension,
  tiles,
  selected,
  total,
  height,
  onDimensionChange,
  onToggle,
  onViewEntries,
}: {
  dimension: Dimension;
  tiles: TreemapTile[];
  selected: string[];
  total: number;
  height: number;
  onDimensionChange: (dimension: Dimension) => void;
  onToggle: (value: string) => void;
  /** Applies the tile's filter and switches to the list. */
  onViewEntries: (value: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const width = useElementWidth(container) ?? 900;
  const [expanded, setExpanded] = useState(false);
  const palette = Object.values(euiTheme.colors.vis).filter(
    (value): value is string => typeof value === 'string' && value.startsWith('#')
  );

  const byValue = useMemo(() => new Map(tiles.map((tile) => [tile.value, tile])), [tiles]);
  const areaHeight = Math.max(200, height);
  const { tiles: shown, hidden } = useMemo(
    () =>
      expanded
        ? {
            tiles: tiles
              .filter((tile) => tile.breakdown.count > 0)
              .map((tile) => ({ key: tile.value, value: tile.breakdown.count })),
            hidden: 0,
          }
        : withOtherTile(
            tiles.map((tile) => ({ key: tile.value, value: tile.breakdown.count })),
            width,
            areaHeight,
            { limit: TILE_LIMIT, minArea: MIN_TILE_AREA }
          ),
    [tiles, expanded, width, areaHeight]
  );
  const rects = useMemo(() => squarify(shown, width, areaHeight), [shown, width, areaHeight]);
  const otherBreakdown = useMemo(() => {
    const keys = new Set(shown.map((item) => item.key));
    return tiles
      .filter((tile) => !keys.has(tile.value) && tile.breakdown.count > 0)
      .reduce<Breakdown>(
        (sum, tile) => ({
          count: sum.count + tile.breakdown.count,
          high: sum.high + tile.breakdown.high,
          medium: sum.medium + tile.breakdown.medium,
          low: sum.low + tile.breakdown.low,
        }),
        { count: 0, high: 0, medium: 0, low: 0 }
      );
  }, [tiles, shown]);
  const anySelected = selected.length > 0;

  return (
    <div
      data-test-subj="nightshiftKnowledgeTreemap"
      className={css`
        display: flex;
        flex-direction: column;
        block-size: 100%;
      `}
    >
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        wrap
        className={css`
          flex: none;
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.nightshift.knowledge.treemap.groupBy', {
              defaultMessage: 'Group tiles by',
            })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            buttonSize="compressed"
            legend={i18n.translate('xpack.nightshift.knowledge.treemap.groupByLegend', {
              defaultMessage: 'Group tiles by',
            })}
            options={TREEMAP_DIMENSIONS.map((option) => ({
              ...option,
              'data-test-subj': `nightshiftKnowledgeTreemapBy-${option.id}`,
            }))}
            idSelected={dimension}
            onChange={(id) => onDimensionChange(id as Dimension)}
          />
        </EuiFlexItem>
        <EuiFlexItem />
        {hidden > 0 || expanded ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              onClick={() => setExpanded((value) => !value)}
              data-test-subj="nightshiftKnowledgeTreemapMore"
            >
              {expanded
                ? i18n.translate('xpack.nightshift.knowledge.treemap.fewer', {
                    defaultMessage: 'Show fewer',
                  })
                : i18n.translate('xpack.nightshift.knowledge.treemap.more', {
                    defaultMessage: 'Show {count} more',
                    values: { count: hidden },
                  })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      <div
        ref={setContainer}
        role="group"
        aria-label={i18n.translate('xpack.nightshift.knowledge.treemap.label', {
          defaultMessage: 'Entries by {group}',
          values: { group: dimension },
        })}
        className={css`
          position: relative;
          flex: none;
          margin-block-start: 8px;
          block-size: ${areaHeight}px;
        `}
      >
        {rects.length === 0 ? (
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.nightshift.knowledge.treemap.empty', {
              defaultMessage: 'Nothing matches these filters',
            })}
          </EuiText>
        ) : null}
        {rects.map((rect) => {
          const isOther = rect.key === OTHER_KEY;
          const tile = isOther ? undefined : byValue.get(rect.key);
          const breakdown = isOther ? otherBreakdown : (tile?.breakdown as Breakdown);
          const label = isOther
            ? i18n.translate('xpack.nightshift.knowledge.treemap.other', {
                defaultMessage: 'Other ({count})',
                values: { count: hidden },
              })
            : (tile?.label ?? rect.key);
          const box = inset(rect, GAP);
          const detail = detailFor(box.width, box.height);
          const isSelected = !isOther && selected.includes(rect.key);
          const background = isOther
            ? euiTheme.colors.lightShade
            : (tile?.color ??
              palette[colorIndexFor(rect.key, Math.max(palette.length, 1))] ??
              euiTheme.colors.primary);
          const text = readableTextColor(background);
          const percent = total === 0 ? 0 : Math.round((rect.value / total) * 100);
          const tooltip = (
            <div data-test-subj="nightshiftKnowledgeTreemapTooltip">
              <strong>{label}</strong>
              <div>
                {i18n.translate('xpack.nightshift.knowledge.treemap.tooltipCount', {
                  defaultMessage: '{count, plural, one {# entry} other {# entries}} · {percent}%',
                  values: { count: rect.value, percent },
                })}
              </div>
              {tile && tile.top.length > 0 ? (
                <ul
                  className={css`
                    margin-block-start: 4px;
                  `}
                >
                  {tile.top.slice(0, 3).map((title) => (
                    <li key={title}>{title}</li>
                  ))}
                </ul>
              ) : null}
            </div>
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
              <EuiToolTip
                content={tooltip}
                position="top"
                display="block"
                anchorProps={{
                  className: css`
                    display: block;
                    block-size: 100%;
                  `,
                }}
              >
                <button
                  type="button"
                  aria-pressed={isOther ? undefined : isSelected}
                  aria-label={`${label}: ${rect.value}`}
                  onClick={() => (isOther ? setExpanded(true) : onToggle(rect.key))}
                  data-test-subj={`nightshiftKnowledgeTreemapTile-${rect.key}`}
                  className={css`
                    display: flex;
                    flex-direction: column;
                    justify-content: space-between;
                    inline-size: 100%;
                    block-size: 100%;
                    padding: ${detail === 'count' ? '2px 4px' : '8px 10px 12px'};
                    border-radius: ${euiTheme.border.radius.medium};
                    text-align: start;
                    overflow: hidden;
                    color: ${text};
                    background: ${background};
                    opacity: ${anySelected && !isSelected ? 0.55 : 1};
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
                          font-size: ${Math.min(40, Math.max(22, box.width / 6))}px;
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
                        font-size: 13px;
                      `}
                    >
                      {label} <strong>{rect.value.toLocaleString()}</strong>
                    </span>
                  ) : (
                    <strong>{rect.value.toLocaleString()}</strong>
                  )}
                  {detail === 'full' ? (
                    <span
                      className={css`
                        position: absolute;
                        inset-inline: 0;
                        inset-block-end: 0;
                      `}
                    >
                      <ConfidenceBar breakdown={breakdown} height={4} />
                    </span>
                  ) : null}
                </button>
              </EuiToolTip>
              {detail === 'full' && !isOther ? (
                <span
                  className={css`
                    position: absolute;
                    inset-block-start: 4px;
                    inset-inline-end: 4px;
                  `}
                >
                  <EuiButtonIcon
                    iconType="list"
                    size="xs"
                    color="text"
                    display="fill"
                    aria-label={i18n.translate('xpack.nightshift.knowledge.treemap.viewEntries', {
                      defaultMessage: 'View entries for {label}',
                      values: { label },
                    })}
                    onClick={() => onViewEntries(rect.key)}
                    data-test-subj={`nightshiftKnowledgeTreemapView-${rect.key}`}
                  />
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
};
