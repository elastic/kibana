/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { css } from '@emotion/react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { RiskLevel } from '@kbn/cloud-security-posture-common/schema/graph/v1';
import {
  GRAPH_ENTITY_NODE_BADGES_ROW_ID,
  GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID,
  GRAPH_ENTITY_NODE_SOURCE_BADGE_ID,
  GRAPH_ENTITY_NODE_TYPE_BADGE_ID,
} from '../../test_ids';
import { getRiskScoreColors } from '../utils/risk_score';
import type {
  DisplayedEntityBadges,
  EntitySourceBadgeValue,
  EntityTypeBadgeValue,
} from '../utils/get_displayed_entity_badges';

const ENTITY_TYPE_LABELS: Record<EntityTypeBadgeValue, string> = {
  host: i18n.translate('securitySolutionPackages.csp.graph.entityNode.badges.entityType.host', {
    defaultMessage: 'Host',
  }),
  user: i18n.translate('securitySolutionPackages.csp.graph.entityNode.badges.entityType.user', {
    defaultMessage: 'User',
  }),
  service: i18n.translate(
    'securitySolutionPackages.csp.graph.entityNode.badges.entityType.service',
    { defaultMessage: 'Service' }
  ),
};

const ENTITY_STORE_LABEL = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.badges.source.entityStore',
  { defaultMessage: 'Entity Store' }
);

const OBSERVED_LABEL = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.badges.source.observed',
  { defaultMessage: 'Observed' }
);

const getResolvedFromLabel = (count: number): string =>
  i18n.translate('securitySolutionPackages.csp.graph.entityNode.badges.source.resolvedFrom', {
    defaultMessage: 'Resolved from {count, plural, one {# record} other {# records}}',
    values: { count },
  });

const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  Unknown: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.unknown', {
    defaultMessage: 'Unknown',
  }),
  Low: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.low', {
    defaultMessage: 'Low',
  }),
  Moderate: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.moderate', {
    defaultMessage: 'Moderate',
  }),
  High: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.high', {
    defaultMessage: 'High',
  }),
  Critical: i18n.translate('securitySolutionPackages.csp.graph.entityNode.riskLevel.critical', {
    defaultMessage: 'Critical',
  }),
};

const getRiskBadgeLabel = (level: RiskLevel): string =>
  i18n.translate('securitySolutionPackages.csp.graph.entityNode.badges.riskLevel', {
    defaultMessage: 'Risk: {level}',
    values: { level: RISK_LEVEL_LABELS[level] },
  });

const SourceBadge = memo<{ source: EntitySourceBadgeValue }>(({ source }) => {
  let label = OBSERVED_LABEL;
  if (source.kind === 'resolved') {
    label = getResolvedFromLabel(source.count);
  } else if (source.kind === 'entityStore') {
    label = ENTITY_STORE_LABEL;
  }
  return (
    <EuiBadge
      data-test-subj={GRAPH_ENTITY_NODE_SOURCE_BADGE_ID}
      color="hollow"
      iconType={source.kind === 'resolved' ? 'aggregate' : undefined}
    >
      {label}
    </EuiBadge>
  );
});
SourceBadge.displayName = 'SourceBadge';

const RiskLevelBadge = memo<{ level: RiskLevel }>(({ level }) => {
  const { euiTheme } = useEuiTheme();
  const { background, text } = getRiskScoreColors(euiTheme, level);
  return (
    <EuiBadge data-test-subj={GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID} color={background}>
      <EuiText
        size="xs"
        color={text}
        css={css`
          font-weight: ${euiTheme.font.weight.semiBold};
        `}
      >
        {getRiskBadgeLabel(level)}
      </EuiText>
    </EuiBadge>
  );
});
RiskLevelBadge.displayName = 'RiskLevelBadge';

/**
 * The entity flyout's header badges (entity type, source, risk level) on an origin entity card,
 * below the card header. Mirrors the flyout's `EntitySourceBadge` and `RiskLevelBadge`; the graph
 * package cannot import them from security_solution.
 */
export const EntityBadgesRow = memo<{ badges: DisplayedEntityBadges }>(
  ({ badges: { entityType, source, riskLevel } }) => {
    const { euiTheme } = useEuiTheme();
    return (
      <EuiFlexGroup
        data-test-subj={GRAPH_ENTITY_NODE_BADGES_ROW_ID}
        gutterSize="xs"
        responsive={false}
        wrap
        alignItems="center"
        css={css`
          padding: 0 ${euiTheme.size.m} ${euiTheme.size.s};
        `}
      >
        {entityType && (
          <EuiFlexItem grow={false}>
            <EuiBadge data-test-subj={GRAPH_ENTITY_NODE_TYPE_BADGE_ID} color="hollow">
              {ENTITY_TYPE_LABELS[entityType]}
            </EuiBadge>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <SourceBadge source={source} />
        </EuiFlexItem>
        {riskLevel && (
          <EuiFlexItem grow={false}>
            <RiskLevelBadge level={riskLevel} />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  }
);
EntityBadgesRow.displayName = 'EntityBadgesRow';
