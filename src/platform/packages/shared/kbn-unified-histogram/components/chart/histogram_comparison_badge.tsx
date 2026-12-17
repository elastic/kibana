/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiLoadingSpinner,
  EuiText,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

export type HistogramComparisonStatus = 'loading' | 'applied' | 'approximate' | 'unavailable';

export interface HistogramComparisonBadgeProps {
  description: string;
  /**
   * Shown in the info tooltip when the counts are approximate.
   */
  explanation?: string;
  status: HistogramComparisonStatus;
  onClear: () => void;
}

const clearLabel = i18n.translate('unifiedHistogram.comparison.clear', {
  defaultMessage: 'Clear comparison',
});

const cappedCountsExplanation = i18n.translate('unifiedHistogram.comparison.cappedCounts', {
  defaultMessage: 'Some counts were higher than the bar totals and were capped to fit.',
});

const unavailableExplanation = i18n.translate(
  'unifiedHistogram.comparison.unavailableExplanation',
  {
    defaultMessage:
      'The comparison couldn’t be loaded. Refresh and try again. If the problem persists, check the histogram and comparison requests in Inspector.',
  }
);

const statusNotes: Partial<Record<HistogramComparisonStatus, string>> = {
  approximate: i18n.translate('unifiedHistogram.comparison.approximate', {
    defaultMessage: 'Approximate counts',
  }),
  unavailable: i18n.translate('unifiedHistogram.comparison.unavailable', {
    defaultMessage: 'Comparison is unavailable.',
  }),
};

const badgeItemCss = css({
  // Leave room for the clear button when the description is truncated.
  minWidth: '6ch',
  maxWidth: '48ch',
});

export const HistogramComparisonBadge = ({
  description,
  explanation,
  status,
  onClear,
}: HistogramComparisonBadgeProps) => {
  const note = statusNotes[status];
  let tooltip: string | undefined;
  if (status === 'approximate') {
    tooltip = explanation || cappedCountsExplanation;
  } else if (status === 'unavailable') {
    tooltip = unavailableExplanation;
  }

  return (
    <EuiFlexGroup
      alignItems="center"
      gutterSize="xs"
      responsive={false}
      data-test-subj="unifiedHistogramComparison"
    >
      <EuiFlexItem css={badgeItemCss}>
        <EuiBadge
          color="hollow"
          iconType="cross"
          iconSide="right"
          iconOnClick={onClear}
          iconOnClickAriaLabel={clearLabel}
          data-test-subj="unifiedHistogramComparisonBadge"
        >
          {description}
        </EuiBadge>
      </EuiFlexItem>
      {status === 'loading' && (
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner
            size="s"
            aria-label={i18n.translate('unifiedHistogram.comparison.loadingAriaLabel', {
              defaultMessage: 'Loading comparison',
            })}
          />
        </EuiFlexItem>
      )}
      {note && (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj="unifiedHistogramComparisonNote">
            {note}
          </EuiText>
        </EuiFlexItem>
      )}
      {tooltip && (
        <EuiFlexItem grow={false}>
          <EuiIconTip
            type="info"
            size="s"
            color="subdued"
            content={tooltip}
            iconProps={{ 'data-test-subj': 'unifiedHistogramComparisonInfo' }}
          />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
