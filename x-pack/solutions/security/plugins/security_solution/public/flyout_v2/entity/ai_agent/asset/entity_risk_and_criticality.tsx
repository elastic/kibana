/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText, EuiIconTip } from '@elastic/eui';
import type { CriticalityLevel } from '../../../../../common/entity_analytics/asset_criticality/types';
import { getRiskLevel } from '../../../../../common/entity_analytics/risk_engine/risk_levels';
import type { RiskSeverity } from '../../../../../common/search_strategy';
import { PreferenceFormattedDateFromPrimitive } from '../../../../common/components/formatted_date';
import { formatRiskScore } from '../../../../entity_analytics/common/utils';
import { AssetCriticalityBadge } from '../../../../entity_analytics/components/asset_criticality/asset_criticality_badge';
import { RiskScoreLevel } from '../../../../entity_analytics/components/severity/common';
import * as i18n from './translations';

interface EntityRiskAndCriticalityProps {
  subject: 'person' | 'host';
  score?: number;
  level?: RiskSeverity;
  timestamp?: string;
  criticality?: CriticalityLevel;
}

export const EntityRiskAndCriticality = ({
  subject,
  score,
  level,
  timestamp,
  criticality,
}: EntityRiskAndCriticalityProps) => {
  if (score === undefined && !criticality) return null;

  const riskLabel = subject === 'person' ? i18n.PERSON_RISK_SCORE : i18n.HOST_RISK_SCORE;
  const criticalityLabel =
    subject === 'person' ? i18n.PERSON_ASSET_CRITICALITY : i18n.HOST_ASSET_CRITICALITY;

  return (
    <>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        {score !== undefined && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {riskLabel}
            </EuiText>
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
              <RiskScoreLevel severity={level ?? getRiskLevel(score)} hideBackgroundColor />
              <EuiText size="s">
                <strong>{formatRiskScore(score)}</strong>
              </EuiText>
              {timestamp && (
                <EuiIconTip
                  type="info"
                  aria-label={i18n.RISK_SCORE_UPDATED}
                  content={<PreferenceFormattedDateFromPrimitive value={timestamp} />}
                />
              )}
            </EuiFlexGroup>
          </EuiFlexItem>
        )}
        {criticality && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {criticalityLabel}
            </EuiText>
            <AssetCriticalityBadge criticalityLevel={criticality} textSize="s" />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </>
  );
};
