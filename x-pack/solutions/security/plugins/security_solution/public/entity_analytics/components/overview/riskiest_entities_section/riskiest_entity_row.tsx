/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment } from 'react';
import {
  EuiAvatar,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

import { ValidCriticalityLevels } from '../../../../../common/entity_analytics/asset_criticality/constants';
import type { CriticalityLevelWithUnassigned } from '../../../../../common/entity_analytics/asset_criticality/types';
import type { EntityType } from '../../../../../common/entity_analytics/types';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import { CRITICALITY_LEVEL_TITLE } from '../../asset_criticality/translations';
import { getRiskEntityTranslation } from '../../risk_score/translations';
import { EntityIconByType } from '../../entity_store/entity_icon_by_type';
import { TruncatedBadgeList } from '../../../../flyout_v2/entity/shared/components/entity_source_value';
import { ellipsisCss } from '../../home/entities_grid/components/cells/styles';
import { RiskScoreChangeCell } from '../../home/entities_grid/components/cells/risk_score_change_cell';
import { RiskScoreCell } from '../../home/entities_table/risk_score_cell';
import { hoverActionCss, aboveStretchedLinkCss, stretchedLinkCss } from '../overview_row_styles';

const INVESTIGATE_IN_TIMELINE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.investigateInTimeline',
  { defaultMessage: 'Investigate in timeline' }
);

const INVESTIGATE_IN_RISK_GRAPH = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.investigateInRiskGraph',
  { defaultMessage: 'Investigate in risk graph' }
);

const getInvestigateEntityInRiskGraphLabel = (name: string) =>
  i18n.translate(
    'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.investigateEntityInRiskGraph',
    {
      defaultMessage: 'Investigate {name} in risk graph',
      values: { name },
    }
  );

const WATCHLISTS_OVERFLOW_TOOLTIP_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.watchlistsOverflowTitle',
  { defaultMessage: 'Additional watchlists' }
);

const getOpenEntityLabel = (name: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskiestEntities.openEntity', {
    defaultMessage: 'Open {name}',
    values: { name },
  });

const getInvestigateEntityLabel = (name: string) =>
  i18n.translate(
    'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.investigateEntity',
    {
      defaultMessage: 'Investigate {name} in timeline',
      values: { name },
    }
  );

const getChangeTooltip = (window: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskiestEntities.changeTooltip', {
    defaultMessage: 'Risk score change over the last {window}',
    values: { window },
  });

const getAlertsFact = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskiestEntities.alertsFact', {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });

const isHighCriticality = (value: unknown): value is CriticalityLevelWithUnassigned =>
  ValidCriticalityLevels.some((level) => level === value) &&
  (value === 'extreme_impact' || value === 'high_impact');

/** Fixed widths, in EUI base units, so every row lines its columns up whatever their content. */
const SCORE_COLUMN_WIDTH_UNITS = 4;
const CHANGE_COLUMN_WIDTH_UNITS = 4;

interface RiskiestEntityRowProps {
  name: string;
  entityType?: EntityType;
  riskScore?: number;
  riskScoreChange?: number | null;
  canReadRisk: boolean;
  alertCount?: number;
  watchlistNames?: string[];
  criticality?: unknown;
  timeRange: TimeRange;
  onOpen: () => void;
  onInvestigateInTimeline?: () => void;
  onOpenInGraph?: () => void;
}

export const RiskiestEntityRow: React.FC<RiskiestEntityRowProps> = ({
  name,
  entityType,
  riskScore,
  riskScoreChange,
  canReadRisk,
  alertCount,
  watchlistNames = [],
  criticality,
  timeRange,
  onOpen,
  onInvestigateInTimeline,
  onOpenInGraph,
}) => {
  const { euiTheme } = useEuiTheme();

  const iconType = entityType ? EntityIconByType[entityType] : undefined;

  const alertsFact = alertCount != null && alertCount > 0 ? getAlertsFact(alertCount) : undefined;
  const criticalityFact = isHighCriticality(criticality)
    ? CRITICALITY_LEVEL_TITLE[criticality]
    : undefined;
  const facts = [
    alertsFact && { id: 'alerts', text: alertsFact },
    watchlistNames.length > 0 && { id: 'watchlists', text: watchlistNames.join(', ') },
    criticalityFact && { id: 'criticality', text: criticalityFact },
  ].filter((fact): fact is { id: string; text: string } => !!fact);
  // Nothing stands out: say what the entity is instead of leaving the line empty.
  if (facts.length === 0 && entityType) {
    facts.push({ id: 'type', text: getRiskEntityTranslation(entityType) });
  }
  // The whole line, for the hover title: the row truncates it.
  const description = facts.map(({ text }) => text).join(' · ');

  const getFixedColumnCss = (units: number) => css`
    flex: 0 0 calc(${euiTheme.size.base} * ${units});
    min-inline-size: 0;
  `;

  return (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      {iconType && (
        <EuiFlexItem grow={false} css={{ margin: `${euiTheme.size.xxs} 0 ` }}>
          <EuiAvatar
            name={entityType ?? 'Entity'}
            type="space"
            size="m"
            color={euiTheme.colors.backgroundBaseSubdued}
            iconType={iconType}
            iconColor="primary"
          />
        </EuiFlexItem>
      )}
      <EuiFlexItem
        css={css`
          min-inline-size: 0;
          overflow: hidden;
        `}
      >
        <EuiText size="s">
          <EuiLink
            color="text"
            title={getOpenEntityLabel(name)}
            onClick={onOpen}
            css={[
              ellipsisCss,
              stretchedLinkCss,
              css`
                display: block;
              `,
            ]}
          >
            {name}
          </EuiLink>
        </EuiText>
        {facts.length > 0 && (
          <EuiFlexGroup
            gutterSize="xs"
            alignItems="center"
            responsive={false}
            title={description || undefined}
            css={css`
              ${aboveStretchedLinkCss}
              inline-size: fit-content;
              max-inline-size: 100%;
              cursor: default;
              color: ${euiTheme.colors.textSubdued};
            `}
          >
            {facts.map(({ id, text }, index) => (
              <Fragment key={id}>
                {index > 0 && (
                  <EuiFlexItem grow={false}>
                    <EuiText size="xs" color="subdued" aria-hidden="true">
                      {'·'}
                    </EuiText>
                  </EuiFlexItem>
                )}
                {id === 'watchlists' ? (
                  <EuiFlexItem
                    grow={false}
                    css={css`
                      min-inline-size: 0;
                    `}
                  >
                    <TruncatedBadgeList
                      values={watchlistNames}
                      overflowTooltipTitle={WATCHLISTS_OVERFLOW_TOOLTIP_TITLE}
                    />
                  </EuiFlexItem>
                ) : (
                  <EuiFlexItem
                    grow={false}
                    css={css`
                      white-space: nowrap;
                    `}
                  >
                    <EuiText size="xs" color="subdued">
                      {text}
                    </EuiText>
                  </EuiFlexItem>
                )}
              </Fragment>
            ))}
          </EuiFlexGroup>
        )}
      </EuiFlexItem>
      {onInvestigateInTimeline && (
        <EuiFlexItem grow={false} css={hoverActionCss}>
          <EuiToolTip content={INVESTIGATE_IN_TIMELINE} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="timeline"
              size="xs"
              color="text"
              css={css`
                cursor: pointer;
              `}
              aria-label={getInvestigateEntityLabel(name)}
              onClick={onInvestigateInTimeline}
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {onOpenInGraph && (
        <EuiFlexItem grow={false} css={hoverActionCss}>
          <EuiToolTip content={INVESTIGATE_IN_RISK_GRAPH} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="graphApp"
              size="xs"
              color="text"
              css={css`
                cursor: pointer;
              `}
              aria-label={getInvestigateEntityInRiskGraphLabel(name)}
              onClick={onOpenInGraph}
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      {canReadRisk && riskScoreChange != null && (
        <EuiFlexItem
          grow={false}
          css={[getFixedColumnCss(CHANGE_COLUMN_WIDTH_UNITS), aboveStretchedLinkCss]}
        >
          <EuiToolTip content={getChangeTooltip(timeRange)}>
            <span
              tabIndex={0}
              css={css`
                display: block;
                white-space: nowrap;
              `}
            >
              <RiskScoreChangeCell value={riskScoreChange} />
            </span>
          </EuiToolTip>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false} css={getFixedColumnCss(SCORE_COLUMN_WIDTH_UNITS)}>
        <div
          css={css`
            /* The item stretches its content, so the badge is wrapped to keep its own width. */
            display: flex;
            justify-content: flex-end;
          `}
        >
          <RiskScoreCell riskScore={riskScore} />
        </div>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
