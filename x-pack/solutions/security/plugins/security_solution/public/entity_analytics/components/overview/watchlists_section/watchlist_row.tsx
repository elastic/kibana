/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiLink,
  EuiSkeletonLoading,
  EuiSkeletonRectangle,
  EuiText,
  EuiTextColor,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { LinkProps } from '@kbn/security-solution-navigation/links';
import { aboveStretchedLinkCss, stretchedLinkCss } from '../overview_row_styles';
import { RiskDistributionBar } from './risk_distribution_bar';

export const COUNTS_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.watchlists.countsUnavailable',
  { defaultMessage: 'Members could not be counted' }
);
const WATCHLIST_SKELETON_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.watchlists.watchlistSkeletonAriaLabel',
  { defaultMessage: 'watchlist' }
);

export interface WatchlistRowData {
  id: string;
  name: string;
  total: number;
  byLevel: Record<string, number>;
  /** Members at critical or high risk. */
  severeCount: number;
}

interface WatchlistRowProps {
  watchlist: WatchlistRowData;
  hasCountsError: boolean;
  linkProps: LinkProps;
  onRiskClick: (level: string) => void;
}

export const WatchlistRow: React.FC<WatchlistRowProps> = ({
  watchlist: { name, total, byLevel },
  hasCountsError,
  linkProps,
  onRiskClick,
}) => (
  <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
    <EuiFlexItem>
      <EuiText size="s">
        <EuiLink {...linkProps} css={stretchedLinkCss}>
          {name}
        </EuiLink>{' '}
        {hasCountsError ? null : <EuiTextColor color="subdued">{`(${total})`}</EuiTextColor>}
      </EuiText>
    </EuiFlexItem>
    {hasCountsError ? (
      <EuiFlexItem grow={false} css={aboveStretchedLinkCss}>
        <EuiIconTip
          type="warning"
          color="warning"
          size="s"
          aria-label={COUNTS_UNAVAILABLE}
          content={COUNTS_UNAVAILABLE}
        />
      </EuiFlexItem>
    ) : (
      total > 0 && (
        <EuiFlexItem grow={false} css={aboveStretchedLinkCss}>
          <RiskDistributionBar byLevel={byLevel} onPartClick={onRiskClick} />
        </EuiFlexItem>
      )
    )}
  </EuiFlexGroup>
);

export const WatchlistRowSkeleton: React.FC = () => (
  <EuiSkeletonLoading
    isLoading
    contentAriaLabel={WATCHLIST_SKELETON_LABEL}
    loadedContent=""
    loadingContent={
      <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} aria-hidden="true">
        <EuiFlexItem>
          <EuiSkeletonRectangle width={160} height={18} borderRadius="m" />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSkeletonRectangle width={144} height={5} borderRadius="m" />
        </EuiFlexItem>
      </EuiFlexGroup>
    }
  />
);
