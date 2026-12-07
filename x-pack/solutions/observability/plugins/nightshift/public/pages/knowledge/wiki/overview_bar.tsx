/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPopover,
  EuiSwitch,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { Breakdown, Dimension } from './facets';
import { useConfidenceColor } from './confidence_indicator';

/** A stacked High / Medium / Low bar. */
export const ConfidenceBar = ({
  breakdown,
  height = 6,
  testSubj,
}: {
  breakdown: Pick<Breakdown, 'high' | 'medium' | 'low'>;
  height?: number;
  testSubj?: string;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = {
    high: useConfidenceColor('high'),
    medium: useConfidenceColor('medium'),
    low: useConfidenceColor('low'),
  };
  const total = breakdown.high + breakdown.medium + breakdown.low;
  return (
    <span
      aria-hidden
      data-test-subj={testSubj}
      className={css`
        display: flex;
        inline-size: 100%;
        block-size: ${height}px;
        border-radius: ${height / 2}px;
        overflow: hidden;
        background: ${euiTheme.colors.borderBaseSubdued};
      `}
    >
      {(['high', 'medium', 'low'] as const).map((level) =>
        breakdown[level] > 0 ? (
          <span
            key={level}
            className={css`
              inline-size: ${(breakdown[level] / Math.max(total, 1)) * 100}%;
              background: ${colors[level]};
            `}
          />
        ) : null
      )}
    </span>
  );
};

const percent = (part: number, total: number) =>
  total === 0 ? '0%' : `${Math.round((part / total) * 100)}%`;

/** One line about the current results: how much, how sure, and where the gaps are. */
export const SummaryLine = ({
  services,
  entries,
  breakdown,
  runbookGaps,
  isGapActive,
  showEmpty,
  onShowGaps,
  onShowEmptyChange,
}: {
  services: number;
  entries: number;
  breakdown: Pick<Breakdown, 'high' | 'medium' | 'low'>;
  runbookGaps: number;
  isGapActive: boolean;
  showEmpty: boolean;
  onShowGaps: () => void;
  onShowEmptyChange: (show: boolean) => void;
}) => {
  const total = breakdown.high + breakdown.medium + breakdown.low;
  return (
    <EuiFlexGroup
      gutterSize="m"
      alignItems="center"
      responsive={false}
      wrap
      data-test-subj="nightshiftKnowledgeSummary"
    >
      <EuiFlexItem grow={false}>
        <EuiText size="s">
          <FormattedMessage
            id="xpack.nightshift.knowledge.summary.counts"
            defaultMessage="{services, plural, one {# service} other {# services}} · {entries, plural, one {# entry} other {# entries}}"
            values={{ services, entries }}
          />
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem
        grow={false}
        className={css`
          inline-size: 140px;
        `}
      >
        <EuiToolTip
          content={i18n.translate('xpack.nightshift.knowledge.summary.confidence', {
            defaultMessage:
              'High {high} ({highPct}) · Medium {medium} ({mediumPct}) · Low {low} ({lowPct})',
            values: {
              high: breakdown.high,
              medium: breakdown.medium,
              low: breakdown.low,
              highPct: percent(breakdown.high, total),
              mediumPct: percent(breakdown.medium, total),
              lowPct: percent(breakdown.low, total),
            },
          })}
        >
          <span
            tabIndex={0}
            className={css`
              display: block;
            `}
            aria-label={i18n.translate('xpack.nightshift.knowledge.summary.confidenceLabel', {
              defaultMessage: 'Confidence: {high} high, {medium} medium, {low} low',
              values: breakdown,
            })}
          >
            <ConfidenceBar breakdown={breakdown} testSubj="nightshiftKnowledgeSummaryBar" />
          </span>
        </EuiToolTip>
      </EuiFlexItem>
      {runbookGaps > 0 || isGapActive ? (
        <EuiFlexItem grow={false}>
          <EuiLink onClick={onShowGaps} data-test-subj="nightshiftKnowledgeSummaryGaps">
            <EuiIcon type="alert" size="s" color="warning" aria-hidden />{' '}
            {isGapActive
              ? i18n.translate('xpack.nightshift.knowledge.summary.gapsActive', {
                  defaultMessage: 'Showing services with no runbook · clear',
                })
              : i18n.translate('xpack.nightshift.knowledge.summary.gaps', {
                  defaultMessage:
                    '{count, plural, one {# service has} other {# services have}} no runbook',
                  values: { count: runbookGaps },
                })}
          </EuiLink>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem />
      <EuiFlexItem grow={false}>
        <EuiSwitch
          compressed
          label={i18n.translate('xpack.nightshift.knowledge.summary.showEmpty', {
            defaultMessage: 'Show services without knowledge',
          })}
          checked={showEmpty}
          onChange={(event) => onShowEmptyChange(event.target.checked)}
          data-test-subj="nightshiftKnowledgeShowEmpty"
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export interface Tile {
  value: string;
  label: string;
  icon?: IconType;
  iconColor?: string;
  breakdown: Breakdown;
}

const DIMENSION_OPTIONS: Array<{ id: Dimension; label: string }> = [
  {
    id: 'type',
    label: i18n.translate('xpack.nightshift.knowledge.strip.type', { defaultMessage: 'Type' }),
  },
  {
    id: 'team',
    label: i18n.translate('xpack.nightshift.knowledge.strip.team', { defaultMessage: 'Team' }),
  },
  {
    id: 'service',
    label: i18n.translate('xpack.nightshift.knowledge.strip.service', {
      defaultMessage: 'Service',
    }),
  },
  {
    id: 'confidence',
    label: i18n.translate('xpack.nightshift.knowledge.strip.confidence', {
      defaultMessage: 'Confidence',
    }),
  },
  {
    id: 'source',
    label: i18n.translate('xpack.nightshift.knowledge.strip.source', {
      defaultMessage: 'Source',
    }),
  },
];

/** Tiles beyond this go behind "+N more", so each stays wide enough to read. */
const MAX_TILES = 12;

/** Tiles below this width would not fit an icon, a label and a count. */
const MIN_TILE = 104;

/**
 * What matches, at a glance, and the quickest way to narrow it: one tile per type (or team,
 * confidence level or source), as wide as its share of the results. Clicking a tile filters on it.
 */
export const CompositionStrip = ({
  dimension,
  tiles,
  selected,
  total,
  onToggle,
  onDimensionChange,
}: {
  dimension: Dimension;
  tiles: Tile[];
  selected: string[];
  total: number;
  onToggle: (value: string) => void;
  onDimensionChange: (dimension: Dimension) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [isEmptyOpen, setIsEmptyOpen] = useState(false);
  // The biggest get tiles; the long tail and the empty ones wait behind one chip.
  const ranked = [...tiles].sort((a, b) => b.breakdown.count - a.breakdown.count);
  const shown = ranked
    .filter((tile) => tile.breakdown.count > 0 || selected.includes(tile.value))
    .slice(0, MAX_TILES);
  const empty = ranked.filter((tile) => !shown.includes(tile));
  const restHasResults = empty.some((tile) => tile.breakdown.count > 0);
  const anySelected = selected.length > 0;

  return (
    <div data-test-subj="nightshiftKnowledgeStrip">
      <EuiFlexGroup gutterSize="s" alignItems="center" justifyContent="flexEnd" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.nightshift.knowledge.strip.groupByLabel', {
              defaultMessage: 'Group by',
            })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            buttonSize="compressed"
            legend={i18n.translate('xpack.nightshift.knowledge.strip.groupBy', {
              defaultMessage: 'Group by',
            })}
            options={DIMENSION_OPTIONS.map((option) => ({
              ...option,
              'data-test-subj': `nightshiftKnowledgeStripBy-${option.id}`,
            }))}
            idSelected={dimension}
            onChange={(id) => onDimensionChange(id as Dimension)}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <div
        className={css`
          margin-block-start: ${euiTheme.size.xs};
        `}
      >
        <div
          role="group"
          aria-label={i18n.translate('xpack.nightshift.knowledge.strip.label', {
            defaultMessage: 'What matches',
          })}
          className={css`
            display: flex;
            gap: ${euiTheme.size.xs};
            block-size: 92px;
            overflow-x: auto;
          `}
        >
          {shown.map((tile) => {
            const isSelected = selected.includes(tile.value);
            return (
              <EuiToolTip
                key={tile.value}
                content={i18n.translate('xpack.nightshift.knowledge.strip.tooltip', {
                  defaultMessage:
                    '{label}: {count} ({percent}) · High {high}, Medium {medium}, Low {low}',
                  values: {
                    label: tile.label,
                    count: tile.breakdown.count,
                    percent: percent(tile.breakdown.count, total),
                    high: tile.breakdown.high,
                    medium: tile.breakdown.medium,
                    low: tile.breakdown.low,
                  },
                })}
                anchorProps={{
                  className: css`
                    display: flex;
                    flex: ${tile.breakdown.count} 1 0;
                    min-inline-size: ${MIN_TILE}px;
                  `,
                }}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onToggle(tile.value)}
                  data-test-subj={`nightshiftKnowledgeTile-${tile.value}`}
                  className={css`
                    position: relative;
                    display: flex;
                    flex-direction: column;
                    justify-content: space-between;
                    inline-size: 100%;
                    padding: ${euiTheme.size.s} ${euiTheme.size.s} ${euiTheme.size.m};
                    text-align: start;
                    border-radius: ${euiTheme.border.radius.medium};
                    border: ${euiTheme.border.width.thin} solid
                      ${isSelected ? euiTheme.colors.primary : euiTheme.colors.borderBaseSubdued};
                    background: ${
                      isSelected
                        ? euiTheme.colors.backgroundBaseInteractiveSelect
                        : euiTheme.colors.backgroundBasePlain
                    };
                    opacity: ${anySelected && !isSelected ? 0.55 : 1};
                    overflow: hidden;
                    &:hover {
                      border-color: ${euiTheme.colors.primary};
                    }
                    &:focus-visible {
                      outline: 2px solid ${euiTheme.colors.primary};
                      outline-offset: 1px;
                    }
                  `}
                >
                  <span
                    className={css`
                      display: flex;
                      align-items: center;
                      gap: ${euiTheme.size.xs};
                      min-inline-size: 0;
                      font-size: ${euiTheme.font.scale.s * euiTheme.base}px;
                      color: ${euiTheme.colors.textSubdued};
                      white-space: nowrap;
                      overflow: hidden;
                      text-overflow: ellipsis;
                    `}
                  >
                    {tile.icon ? (
                      <EuiIcon type={tile.icon} color={tile.iconColor} size="s" aria-hidden />
                    ) : null}
                    {tile.label}
                  </span>
                  <span
                    className={css`
                      font-size: ${euiTheme.base * 1.5}px;
                      font-weight: ${euiTheme.font.weight.bold};
                      line-height: 1.1;
                      color: ${euiTheme.colors.textHeading};
                    `}
                  >
                    {tile.breakdown.count.toLocaleString()}
                  </span>
                  <span
                    className={css`
                      position: absolute;
                      inset-inline: 0;
                      inset-block-end: 0;
                    `}
                  >
                    <ConfidenceBar breakdown={tile.breakdown} height={4} />
                  </span>
                </button>
              </EuiToolTip>
            );
          })}
          {empty.length > 0 ? (
            <EuiPopover
              isOpen={isEmptyOpen}
              closePopover={() => setIsEmptyOpen(false)}
              panelPaddingSize="s"
              button={
                <EuiButtonEmpty
                  size="s"
                  color="text"
                  onClick={() => setIsEmptyOpen((open) => !open)}
                  data-test-subj="nightshiftKnowledgeStripEmpty"
                  className={css`
                    block-size: 100%;
                  `}
                >
                  {restHasResults
                    ? i18n.translate('xpack.nightshift.knowledge.strip.more', {
                        defaultMessage: '+{count} more',
                        values: { count: empty.length },
                      })
                    : i18n.translate('xpack.nightshift.knowledge.strip.empty', {
                        defaultMessage: '+{count} empty',
                        values: { count: empty.length },
                      })}
                </EuiButtonEmpty>
              }
            >
              <EuiFlexGroup direction="column" gutterSize="xs">
                {empty.map((tile) => (
                  <EuiFlexItem key={tile.value}>
                    <EuiButtonEmpty
                      size="xs"
                      flush="left"
                      color="text"
                      iconType={tile.icon}
                      aria-pressed={selected.includes(tile.value)}
                      onClick={() => onToggle(tile.value)}
                    >
                      {tile.label} · {tile.breakdown.count}
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                ))}
              </EuiFlexGroup>
            </EuiPopover>
          ) : null}
        </div>
      </div>
    </div>
  );
};
