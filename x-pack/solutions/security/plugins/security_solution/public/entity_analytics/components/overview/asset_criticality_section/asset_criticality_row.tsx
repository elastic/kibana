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
  EuiHealth,
  EuiIconTip,
  EuiLink,
  EuiSkeletonRectangle,
  EuiTextColor,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { LinkProps } from '@kbn/security-solution-navigation/links';
import type { CriticalityLevelWithUnassigned } from '../../../../../common/entity_analytics/asset_criticality/types';
import { getCriticalityLevelColor } from '../../asset_criticality/asset_criticality_badge';
import { CRITICALITY_LEVEL_TITLE } from '../../asset_criticality/translations';
import { aboveStretchedLinkCss, stretchedLinkCss } from '../overview_row_styles';
import { RiskDistributionBar } from '../watchlists_section/risk_distribution_bar';

export const COUNT_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.countUnavailable',
  { defaultMessage: 'Entities could not be counted' }
);
const SHOW_IN_ALL_ENTITIES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.showInAllEntities',
  { defaultMessage: 'Show them in All entities' }
);
const COUNT_SKELETON_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.countSkeletonAriaLabel',
  { defaultMessage: 'entities distribution' }
);

interface AssetCriticalityRowProps {
  level: CriticalityLevelWithUnassigned;
  status: 'loading' | 'unavailable' | 'ready';
  total: number;
  byRiskLevel: Readonly<Record<string, number>>;
  linkProps: LinkProps;
  onRiskClick: (riskLevel: string) => void;
}

export const AssetCriticalityRow: React.FC<AssetCriticalityRowProps> = ({
  level,
  status,
  total,
  byRiskLevel,
  linkProps,
  onRiskClick,
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
      <EuiFlexItem>
        <EuiHealth color={getCriticalityLevelColor(euiTheme, level)} textSize="s">
          <span>
            <EuiLink {...linkProps} title={SHOW_IN_ALL_ENTITIES} css={stretchedLinkCss}>
              {CRITICALITY_LEVEL_TITLE[level]}
            </EuiLink>
            {status === 'ready' && <EuiTextColor color="subdued">{` (${total})`}</EuiTextColor>}
          </span>
        </EuiHealth>
      </EuiFlexItem>
      {status === 'loading' && (
        <EuiFlexItem grow={false}>
          <EuiSkeletonRectangle
            width={144}
            height={5}
            borderRadius="m"
            contentAriaLabel={COUNT_SKELETON_LABEL}
          />
        </EuiFlexItem>
      )}
      {status === 'unavailable' && (
        <EuiFlexItem grow={false} css={aboveStretchedLinkCss}>
          <EuiIconTip
            type="warning"
            color="warning"
            size="s"
            aria-label={COUNT_UNAVAILABLE}
            content={COUNT_UNAVAILABLE}
          />
        </EuiFlexItem>
      )}
      {status === 'ready' && total > 0 && (
        <EuiFlexItem grow={false} css={aboveStretchedLinkCss}>
          <RiskDistributionBar byLevel={byRiskLevel} onPartClick={onRiskClick} />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
