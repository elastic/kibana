/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiIcon, EuiIconTip, EuiPanel, EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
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

/** Below this width the percentages and tile labels give way, so every number stays whole. */
export const STATS_COMPACT_BELOW = 900;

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

const LevelDot = ({ level }: { level: ConfidenceLevel }) => (
  <span
    aria-hidden
    className={css`
      display: inline-block;
      inline-size: 8px;
      block-size: 8px;
      border-radius: 50%;
      background: ${useConfidenceColor(level)};
      flex: none;
    `}
  />
);

/**
 * The confidence of the current results: one stacked bar and a legend, both buttons that add or
 * remove that level from the Confidence filter.
 */
export const ConfidenceBreakdown = ({
  levels,
  selected,
  compact,
  onToggle,
}: {
  levels: Record<ConfidenceLevel, number>;
  selected: ConfidenceLevel[];
  compact: boolean;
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
        flex: 1 1 0;
        min-inline-size: 0;
        display: flex;
        align-items: center;
        gap: ${euiTheme.size.m};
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
          flex: 1 1 0;
          min-inline-size: 0;
          display: flex;
          flex-direction: column;
          justify-content: center;
          gap: 5px;
        `}
      >
        <span
          className={css`
            display: flex;
            gap: 2px;
            block-size: 10px;
          `}
        >
          {CONFIDENCE_LEVELS.map((level) => {
            const count = levels[level];
            const isSelected = selected.includes(level);
            return (
              <EuiToolTip
                key={level}
                content={getConfidenceMeaning(level)}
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
        <span
          className={css`
            display: flex;
            gap: ${euiTheme.size.m};
            white-space: nowrap;
            overflow: hidden;
          `}
        >
          {CONFIDENCE_LEVELS.map((level) => (
            <EuiToolTip key={level} content={getConfidenceMeaning(level)}>
              <button
                type="button"
                aria-pressed={selected.includes(level)}
                onClick={() => onToggle(level)}
                data-test-subj={`nightshiftKnowledgeConfidenceLegend-${level}`}
                className={css`
                  display: inline-flex;
                  align-items: center;
                  gap: 4px;
                  font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
                  color: ${euiTheme.colors.textSubdued};
                  font-weight: ${
                    selected.includes(level)
                      ? euiTheme.font.weight.bold
                      : euiTheme.font.weight.regular
                  };
                  &:focus-visible {
                    outline: 2px solid ${euiTheme.colors.primary};
                  }
                `}
              >
                <LevelDot level={level} />
                {compact ? null : <span>{getConfidenceLabel(level)}</span>}
                <strong>{levels[level].toLocaleString()}</strong>
                {compact ? null : <span>({percentages[level]}%)</span>}
              </button>
            </EuiToolTip>
          ))}
        </span>
      </span>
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
}: {
  stats: WikiStats;
  selectedLevels?: ConfidenceLevel[];
  onToggleLevel?: (level: ConfidenceLevel) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const width = useElementWidth(element);
  const compact = width !== undefined && width < STATS_COMPACT_BELOW;
  const label = i18n.translate('xpack.nightshift.knowledge.stats.entries', {
    defaultMessage: 'Entries',
  });
  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="none"
      data-test-subj="nightshiftKnowledgeStats"
      panelRef={setElement}
      className={css`
        display: flex;
        overflow-x: auto;
      `}
    >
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
      <ConfidenceBreakdown
        levels={stats.levels}
        selected={selectedLevels}
        compact={compact}
        onToggle={onToggleLevel ?? (() => undefined)}
      />
    </EuiPanel>
  );
};
