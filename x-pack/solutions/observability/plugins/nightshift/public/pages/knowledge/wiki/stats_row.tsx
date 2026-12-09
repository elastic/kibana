/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiIcon,
  EuiIconTip,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import {
  CONFIDENCE_LEVELS,
  getConfidenceLabel,
  getConfidenceMeaning,
  levelPercentages,
  type ConfidenceLevel,
} from './confidence';
import { useConfidenceColor } from './confidence_indicator';
import { useElementWidth } from './use_element_width';

export interface WikiStats {
  entries: number;
  /** How many of the current results are at each confidence level. */
  levels: Record<ConfidenceLevel, number>;
}

const tileClass = (
  euiTheme: ReturnType<typeof useEuiTheme>['euiTheme'],
  active: boolean,
  first: boolean
) => css`
  display: flex;
  align-items: center;
  gap: ${euiTheme.size.s};
  padding: ${euiTheme.size.s} ${euiTheme.size.m};
  block-size: 56px;
  text-align: start;
  white-space: nowrap;
  border-inline-start: ${first ? 'none' : euiTheme.border.thin};
  background: ${active ? euiTheme.colors.backgroundBaseInteractiveSelect : 'transparent'};
  &:hover {
    background: ${euiTheme.colors.backgroundBaseInteractiveHover};
  }
  &:focus-visible {
    outline: 2px solid ${euiTheme.colors.primary};
    outline-offset: -2px;
  }
`;

/**
 * The confidence of the current results: one stacked bar and a legend, both buttons that add or
 * remove that level from the Confidence filter.
 */
export const ConfidenceBreakdown = ({
  levels,
  selected,
  onToggle,
}: {
  levels: Record<ConfidenceLevel, number>;
  selected: ConfidenceLevel[];
  onToggle: (level: ConfidenceLevel) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = {
    high: useConfidenceColor('high'),
    medium: useConfidenceColor('medium'),
    low: useConfidenceColor('low'),
  };
  const total = levels.high + levels.medium + levels.low;
  const percentages = levelPercentages(levels);
  const anySelected = selected.length > 0;
  return (
    <div
      role="group"
      aria-label={i18n.translate('xpack.nightshift.knowledge.stats.confidenceGroup', {
        defaultMessage: 'Confidence of the current results',
      })}
      data-test-subj="nightshiftKnowledgeStat-confidence"
      className={css`
        flex: none;
        display: flex;
        align-items: center;
        gap: ${euiTheme.size.m};
        margin-inline-start: auto;
        padding: ${euiTheme.size.s} ${euiTheme.size.m};
        block-size: 56px;
        border-inline-start: ${euiTheme.border.thin};
      `}
    >
      <span
        data-test-subj="nightshiftKnowledgeConfidenceTitle"
        className={css`
          flex: none;
          display: inline-flex;
          align-items: center;
          gap: 4px;
        `}
      >
        <EuiText size="s">
          <strong>
            {i18n.translate('xpack.nightshift.knowledge.stats.confidence', {
              defaultMessage: 'Confidence',
            })}
          </strong>
        </EuiText>
        <EuiIconTip
          type="info"
          size="s"
          iconProps={{
            'data-test-subj': 'nightshiftKnowledgeConfidenceInfoIcon',
            'aria-label': i18n.translate('xpack.nightshift.knowledge.stats.confidenceInfo', {
              defaultMessage: 'What the confidence levels mean',
            }),
          }}
          content={
            <div data-test-subj="nightshiftKnowledgeConfidenceInfo">
              {CONFIDENCE_LEVELS.map((level) => (
                <p key={level}>{getConfidenceMeaning(level)}</p>
              ))}
            </div>
          }
        />
      </span>
      <span
        className={css`
          flex: none;
          display: flex;
          flex-direction: column;
          justify-content: center;
          gap: 5px;
        `}
      >
        <span
          className={css`
            /* A short bar, not a full-width one. */
            display: flex;
            gap: 2px;
            inline-size: 160px;
            block-size: 8px;
          `}
        >
          {CONFIDENCE_LEVELS.map((level) => {
            const count = levels[level];
            const isSelected = selected.includes(level);
            return (
              <EuiToolTip
                key={level}
                content={`${getConfidenceLabel(level)} ${count.toLocaleString()} (${percentages[level]}%)`}
                anchorProps={{
                  className: css`
                    display: flex;
                    // A level with nothing in it is a thin dim stub, so the bar never breaks.
                    flex: ${count > 0 && total > 0 ? count : 0} 1 ${count > 0 ? '0' : '6px'};
                    min-inline-size: ${count > 0 ? '4px' : '6px'};
                  `,
                }}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={`${getConfidenceLabel(level)}: ${count}`}
                  onClick={() => onToggle(level)}
                  data-test-subj={`nightshiftKnowledgeConfidenceSegment-${level}`}
                  className={css`
                    inline-size: 100%;
                    block-size: 100%;
                    border-radius: 3px;
                    background: ${colors[level]};
                    opacity: ${count === 0 ? 0.25 : anySelected && !isSelected ? 0.4 : 1};
                    outline: ${isSelected ? `2px solid ${euiTheme.colors.fullShade}` : 'none'};
                    outline-offset: 1px;
                    &:focus-visible {
                      outline: 2px solid ${euiTheme.colors.primary};
                    }
                  `}
                />
              </EuiToolTip>
            );
          })}
        </span>
      </span>
    </div>
  );
};

export interface TypeChip {
  value: string;
  label: string;
  count: number;
  icon?: IconType;
  /** The colour of this type's nodes in the map. */
  color?: string;
}

/** Room for one compact icon-and-count chip, for working out how many fit on the row. */
const CHIP_WIDTH = 118;
const PLUS_WIDTH = 52;

/** One type: its colour-coded icon and count, the name in the tooltip and the accessible name. */
const TypeChipButton = ({
  chip,
  total,
  isSelected,
  onToggle,
}: {
  chip: TypeChip;
  /** The entries in all, so a type reads as its share of them. */
  total?: number;
  isSelected: boolean;
  onToggle: (value: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const share =
    total && total > 0
      ? i18n.translate('xpack.nightshift.knowledge.stats.typeShare', {
          defaultMessage: '{label}: {count} of {total} ({percent}%)',
          values: {
            label: chip.label,
            count: chip.count.toLocaleString(),
            total: total.toLocaleString(),
            percent: Math.round((chip.count / total) * 100),
          },
        })
      : chip.label;
  return (
    <EuiToolTip content={share} disableScreenReaderOutput>
      <button
        type="button"
        aria-pressed={isSelected}
        aria-label={`${chip.label}: ${chip.count}`}
        onClick={() => onToggle(chip.value)}
        data-test-subj={`nightshiftKnowledgeTypeChip-${chip.value}`}
        className={css`
          display: inline-flex;
          align-items: center;
          gap: ${euiTheme.size.xs};
          flex: none;
          padding: ${euiTheme.size.xs} ${euiTheme.size.s};
          border-radius: ${euiTheme.border.radius.medium};
          white-space: nowrap;
          color: ${euiTheme.colors.text};
          background: ${isSelected ? euiTheme.colors.backgroundBaseInteractiveSelect : 'transparent'};
          &:hover {
            background: ${euiTheme.colors.backgroundBaseInteractiveHover};
          }
          &:focus-visible {
            outline: 2px solid ${euiTheme.colors.primary};
          }
        `}
      >
        <EuiIcon type={chip.icon ?? 'document'} color={chip.color} size="m" aria-hidden />
        <span
          className={css`
            font-size: ${euiTheme.base}px;
            font-weight: ${euiTheme.font.weight.medium};
            line-height: 1.2;
            color: ${euiTheme.colors.textHeading};
          `}
        >
          {chip.count.toLocaleString()}
        </span>
        <span
          className={css`
            font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
            color: ${euiTheme.colors.textSubdued};
          `}
        >
          {chip.label}
        </span>
      </button>
    </EuiToolTip>
  );
};

/**
 * Every entry type, colour-coded like the map's nodes, on ONE row between a card's other stats: as
 * many as fit, then a "+N" chip that opens the rest in place (and "Less" folds them again). A
 * click filters to that type, like the Type facet; a selected one is highlighted.
 */
export const TypeChips = ({
  types,
  selected,
  onToggle,
  total,
  lead,
}: {
  types: TypeChip[];
  selected: string[];
  onToggle: (value: string) => void;
  /** The entries in all: a type's tooltip says its share of them. */
  total?: number;
  /** The small muted lead-in that says these are a breakdown of the total. */
  lead?: string;
}) => {
  const { euiTheme } = useEuiTheme();
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const width = useElementWidth(element);
  const [expanded, setExpanded] = useState(false);
  // Until measured, show a few; then as many as fit, leaving room for the "+N" chip.
  const fit =
    width === undefined
      ? 6
      : Math.max(
          1,
          Math.floor((width - (types.length * CHIP_WIDTH > width ? PLUS_WIDTH : 0)) / CHIP_WIDTH)
        );
  const overflow = types.length > fit;
  const shown = expanded || !overflow ? types : types.slice(0, fit);
  const hidden = types.length - shown.length;
  return (
    <div
      ref={setElement}
      role="group"
      aria-label={i18n.translate('xpack.nightshift.knowledge.stats.types', {
        defaultMessage: 'Entries by type',
      })}
      data-test-subj="nightshiftKnowledgeTypeChips"
      className={css`
        flex: 1 1 0;
        min-inline-size: 0;
        display: flex;
        flex-wrap: ${expanded ? 'wrap' : 'nowrap'};
        align-items: center;
        gap: 2px;
        padding: 4px 8px;
        margin-inline-start: ${euiTheme.size.s};
        border-inline-start: ${euiTheme.border.thin};
        overflow: hidden;
      `}
    >
      <span
        data-test-subj="nightshiftKnowledgeTypeChipsLead"
        className={css`
          flex: none;
          padding-inline: ${euiTheme.size.s} ${euiTheme.size.xs};
          font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
          color: ${euiTheme.colors.textSubdued};
          white-space: nowrap;
        `}
      >
        {lead ??
          i18n.translate('xpack.nightshift.knowledge.stats.byType', { defaultMessage: 'By type' })}
      </span>
      {shown.map((chip) => (
        <TypeChipButton
          key={chip.value}
          chip={chip}
          total={total}
          isSelected={selected.includes(chip.value)}
          onToggle={onToggle}
        />
      ))}
      {overflow ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          data-test-subj="nightshiftKnowledgeTypeChipsMore"
          className={css`
            flex: none;
            padding: ${euiTheme.size.xs} ${euiTheme.size.s};
            border-radius: ${euiTheme.border.radius.medium};
            font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
            color: ${euiTheme.colors.textPrimary};
            &:hover {
              background: ${euiTheme.colors.backgroundBaseInteractiveHover};
            }
          `}
        >
          {expanded
            ? i18n.translate('xpack.nightshift.knowledge.stats.typesLess', {
                defaultMessage: 'Less',
              })
            : i18n.translate('xpack.nightshift.knowledge.stats.typesMore', {
                defaultMessage: '+{count}',
                values: { count: hidden },
              })}
        </button>
      ) : null}
    </div>
  );
};

/**
 * One compact card about the current results, like the Detections page's engine card: how many
 * entries, and how sure we are about them. The confidence levels add to the Confidence filter;
 * the tabs below carry the other counts.
 */
export const StatsRow = ({
  stats,
  selectedLevels = [],
  onToggleLevel,
  types = [],
  selectedTypes = [],
  onToggleType,
}: {
  stats: WikiStats;
  selectedLevels?: ConfidenceLevel[];
  onToggleLevel?: (level: ConfidenceLevel) => void;
  /** The entry types with how many entries each has, biggest first. */
  types?: TypeChip[];
  selectedTypes?: string[];
  onToggleType?: (value: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const label = i18n.translate('xpack.nightshift.knowledge.stats.entries', {
    defaultMessage: 'Entries',
  });
  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="none"
      data-test-subj="nightshiftKnowledgeStats"
      className={css`
        display: flex;
        align-items: center;
      `}
    >
      <>
        <div
          aria-label={`${stats.entries} ${label}`}
          data-test-subj="nightshiftKnowledgeStat-entries"
          className={`${tileClass(euiTheme, false, true)} ${css`
            flex: none;
            min-inline-size: 110px;
          `}`}
        >
          <EuiIcon type="document" aria-hidden />
          <span>
            <span
              className={css`
                display: block;
                font-size: ${euiTheme.base * 1.25}px;
                font-weight: ${euiTheme.font.weight.bold};
                line-height: 1.2;
                color: ${euiTheme.colors.textHeading};
              `}
            >
              {stats.entries.toLocaleString()}
            </span>
            <EuiText size="xs" color="subdued">
              {label}
            </EuiText>
          </span>
        </div>
        {types.length > 0 ? (
          <TypeChips
            types={types}
            total={stats.entries}
            selected={selectedTypes}
            onToggle={onToggleType ?? (() => undefined)}
          />
        ) : null}
        <ConfidenceBreakdown
          levels={stats.levels}
          selected={selectedLevels}
          onToggle={onToggleLevel ?? (() => undefined)}
        />
      </>
    </EuiPanel>
  );
};
