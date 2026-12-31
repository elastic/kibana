/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSkeletonRectangle, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useNavigation } from '@kbn/security-solution-navigation';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import {
  CriticalityLevels,
  CriticalityLevelsForBulkUpload,
} from '../../../../../common/entity_analytics/asset_criticality/constants';
import { RiskSeverity } from '../../../../../common/search_strategy';
import { SecurityPageName } from '../../../../app/types';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { TabId } from '../../../pages/entity_analytics_management_header';
import { useAssetCriticalityPrivileges } from '../../asset_criticality/use_asset_criticality';
import { OverviewSection } from '../overview_section';
import { ENTITY_ANALYTICS_URL_PARAMS } from '../../home/entities_grid/hooks/use_entity_analytics_url_state';
import { SettingsOrChatButton } from '../settings_or_chat_button';
import { StatusMessage } from '../status_message';
import { useAllEntitiesLinks } from '../use_all_entities_links';
import { AssetCriticalityRow, COUNT_UNAVAILABLE } from './asset_criticality_row';
import { useAssetCriticalityDistribution } from './use_asset_criticality_distribution';
import type { CriticalityLevelWithUnassigned } from '../../../../../common/entity_analytics/asset_criticality/types';

const TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.title',
  { defaultMessage: 'Asset criticality' }
);
const SUMMARY_SKELETON_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.loading',
  { defaultMessage: 'asset criticality summary' }
);
const NO_IMPORTANT_ENTITIES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.noImportantEntities',
  { defaultMessage: 'No entities have high- or extreme-impact yet' }
);
const ASSIGN = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.assign',
  { defaultMessage: 'Assign' }
);
const ASSIGN_IN_SETTINGS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.assignInSettings',
  { defaultMessage: 'Assign in settings' }
);
const ASSIGN_WITH_AI = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.assetCriticality.assignWithAi',
  { defaultMessage: 'Assign with AI' }
);

const ASSIGN_ASSET_CRITICALITY_PROMPT = `I want to set the asset criticality of an entity.

Ask me which entity (a host, user or service) and which level (low impact, medium impact, high impact or extreme impact), then use the security.set_asset_criticality tool. Respond in markdown.`;

const CRITICALITY_ROW_LEVELS: readonly CriticalityLevelWithUnassigned[] = [
  CriticalityLevels.EXTREME_IMPACT,
  CriticalityLevels.HIGH_IMPACT,
  CriticalityLevels.MEDIUM_IMPACT,
  CriticalityLevels.LOW_IMPACT,
  CriticalityLevelsForBulkUpload.UNASSIGNED,
];
const IMPORTANT_LEVELS: readonly string[] = [
  CriticalityLevels.EXTREME_IMPACT,
  CriticalityLevels.HIGH_IMPACT,
];
const SEVERE_RISK_LEVELS: readonly string[] = [RiskSeverity.Critical, RiskSeverity.High];

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

interface AssetCriticalitySectionProps {
  timeRange: TimeRange;
}

export const AssetCriticalitySection: React.FC<AssetCriticalitySectionProps> = ({ timeRange }) => {
  const spaceId = useSpaceId();
  const { navigateTo } = useNavigation();
  const { getAllEntitiesPath, getAllEntitiesLink } = useAllEntitiesLinks(timeRange);
  const getLinkProps = useGetLinkProps();
  const { counts, isLoading, isError } = useAssetCriticalityDistribution(spaceId);
  const assetCriticalityPrivileges = useAssetCriticalityPrivileges('OverviewAssetCriticality');
  const canAssignCriticality = assetCriticalityPrivileges.data?.has_write_permissions === true;

  const importantLevelCounts = IMPORTANT_LEVELS.map((level) => counts?.[level] ?? {});
  const importantTotal = sum(importantLevelCounts.flatMap((byLevel) => Object.values(byLevel)));
  const severeTotal = sum(
    importantLevelCounts.flatMap((byLevel) =>
      SEVERE_RISK_LEVELS.map((level) => byLevel[level] ?? 0)
    )
  );

  const getSummary = (): React.ReactNode => {
    if (isLoading) {
      return (
        <EuiSkeletonRectangle
          width={220}
          height={16}
          borderRadius="m"
          contentAriaLabel={SUMMARY_SKELETON_LABEL}
        />
      );
    }
    if (isError || !counts) return <StatusMessage size="xs">{COUNT_UNAVAILABLE}</StatusMessage>;
    if (importantTotal === 0)
      return (
        <EuiText size="xs" color="subdued">
          {NO_IMPORTANT_ENTITIES}
        </EuiText>
      );
    return (
      <EuiText size="xs" color="subdued">
        <FormattedMessage
          id="xpack.securitySolution.entityAnalytics.overview.assetCriticality.summary"
          defaultMessage="{severeTotal} of {importantTotal} high- and extreme-impact {importantTotal, plural, one {entity is} other {entities are}} critical- or high-risk"
          values={{ severeTotal, importantTotal }}
        />
      </EuiText>
    );
  };

  return (
    <OverviewSection
      title={TITLE}
      subtitle={getSummary()}
      action={
        canAssignCriticality ? (
          <SettingsOrChatButton
            label={ASSIGN}
            settingsItem={{
              label: ASSIGN_IN_SETTINGS,
              linkProps: getLinkProps({
                id: SecurityPageName.entityAnalyticsManagement,
                path: `/${TabId.AssetCriticality}`,
              }),
            }}
            chatItem={{
              label: ASSIGN_WITH_AI,
              prompt: ASSIGN_ASSET_CRITICALITY_PROMPT,
            }}
          />
        ) : null
      }
      rows={CRITICALITY_ROW_LEVELS.map((level) => {
        const byLevel = counts?.[level] ?? {};
        const criticalityParam = { [ENTITY_ANALYTICS_URL_PARAMS.ASSET_CRITICALITY]: level };
        return {
          id: level,
          isClickable: true,
          content: (
            <AssetCriticalityRow
              level={level}
              status={isLoading ? 'loading' : isError || !counts ? 'unavailable' : 'ready'}
              total={sum(Object.values(byLevel))}
              byRiskLevel={byLevel}
              linkProps={getAllEntitiesLink(criticalityParam)}
              onRiskClick={(riskLevel) =>
                navigateTo({
                  deepLinkId: SecurityPageName.entityAnalyticsHomePage,
                  path: getAllEntitiesPath({
                    ...criticalityParam,
                    [ENTITY_ANALYTICS_URL_PARAMS.RISK_LEVELS]: riskLevel,
                  }),
                })
              }
            />
          ),
        };
      })}
    />
  );
};
