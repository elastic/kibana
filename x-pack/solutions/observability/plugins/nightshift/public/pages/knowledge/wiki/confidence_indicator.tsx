/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { HeaderBadge } from '../../ownership/header_badges';
import React from 'react';
import { EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { confidenceOf, getConfidenceLabel, type ConfidenceLevel } from './confidence';
import type { KnowledgeNode } from './knowledge_graph';

const BARS: Record<ConfidenceLevel, number> = { high: 3, medium: 2, low: 1 };

/**
 * High is green and Medium amber; Low is a neutral grey, not red: a low confidence is not a
 * problem, it just means nobody has confirmed it yet.
 */
/**
 * High is green and Medium amber; Low is a neutral grey, not red: a low confidence is not a
 * problem, it just means nobody has confirmed it yet.
 */
export const useConfidenceColor = (level: ConfidenceLevel): string => {
  const { euiTheme } = useEuiTheme();
  return level === 'high'
    ? euiTheme.colors.success
    : level === 'medium'
      ? euiTheme.colors.warning
      : euiTheme.colors.mediumShade;
};

/** The colour of each confidence level, for the map's Colour by and the chips that explain it. */
export const useConfidenceColors = (): Record<ConfidenceLevel, string> => ({
  high: useConfidenceColor('high'),
  medium: useConfidenceColor('medium'),
  low: useConfidenceColor('low'),
});

/** Three bars, filled up to the level, like a signal meter. */
export const ConfidenceMeter = ({ level }: { level: ConfidenceLevel }) => {
  const { euiTheme } = useEuiTheme();
  const color = useConfidenceColor(level);
  return (
    <span
      aria-hidden
      className={css`
        display: inline-flex;
        align-items: flex-end;
        gap: 2px;
        block-size: 12px;
      `}
    >
      {[1, 2, 3].map((bar) => (
        <span
          key={bar}
          className={css`
            inline-size: 4px;
            block-size: ${4 + bar * 2.5}px;
            border-radius: 1px;
            background: ${bar <= BARS[level] ? color : euiTheme.colors.borderBaseSubdued};
          `}
        />
      ))}
    </span>
  );
};

/** "High ▮▮▮" with the reason on hover. The same everywhere an entry's confidence shows. */
export const ConfidenceIndicator = ({
  node,
  variant = 'inline',
}: {
  node: KnowledgeNode;
  /** `badge`: a flyout header's hollow badge, "▮▯ Low confidence". */
  variant?: 'inline' | 'badge';
}) => {
  const confidence = confidenceOf(node);
  const label = getConfidenceLabel(confidence.level);
  const title = i18n.translate('xpack.nightshift.knowledge.confidence.tooltipTitle', {
    defaultMessage: '{level} confidence',
    values: { level: label },
  });
  if (variant === 'badge') {
    return (
      <HeaderBadge
        icon={<ConfidenceMeter level={confidence.level} />}
        label={title}
        tooltip={confidence.reason}
        testSubject="nightshiftKnowledgeConfidence"
        data-confidence={confidence.level}
      />
    );
  }
  return (
    <EuiToolTip content={confidence.reason} title={title}>
      <span
        tabIndex={0}
        data-test-subj="nightshiftKnowledgeConfidence"
        data-confidence={confidence.level}
        className={css`
          display: inline-flex;
          align-items: center;
          gap: 6px;
          cursor: help;
          white-space: nowrap;
        `}
      >
        <ConfidenceMeter level={confidence.level} />
        <EuiText size="s" component="span">
          {label}
        </EuiText>
      </span>
    </EuiToolTip>
  );
};
