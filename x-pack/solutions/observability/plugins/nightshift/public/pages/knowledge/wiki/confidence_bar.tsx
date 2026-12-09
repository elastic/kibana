/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { Breakdown } from './facets';
import { useConfidenceColor } from './confidence_indicator';

/** A thin High / Medium / Low bar. */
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
      role="img"
      aria-label={i18n.translate('xpack.nightshift.knowledge.filters.confidenceBar', {
        defaultMessage: 'Confidence: {high} high, {medium} medium, {low} low',
        values: breakdown,
      })}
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
