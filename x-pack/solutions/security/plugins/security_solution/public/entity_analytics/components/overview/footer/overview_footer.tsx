/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiPanel, EuiToolTip, EuiText, useEuiTheme } from '@elastic/eui';
import moment from 'moment';
import { startCase } from 'lodash';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';
import { SecurityPageName } from '../../../../app/types';
import { useAddIntegrationsUrl } from '../../../../common/hooks/use_add_integrations_url';
import { useCanAddIntegrations } from '../../../../common/hooks/use_can_add_integrations';
import { useHasEntityResolutionLicense } from '../../../../common/hooks/use_has_entity_resolution_license';
import { useMissingRiskEnginePrivileges } from '../../../hooks/use_missing_risk_engine_privileges';
import { useEntityEnginePrivileges } from '../../entity_store/hooks/use_entity_engine_privileges';
import { useCanModifyResolution } from '../../entity_resolution/hooks/use_can_modify_resolution';
import { TabId } from '../../../pages/entity_analytics_management_header';
import { OverviewFooterCell } from './overview_footer_cell';
import type { OverviewFooterCellAction } from './overview_footer_cell';
import { useOverviewFooterDataSources } from './use_overview_footer_data_sources';
import { useOverviewFooterEntityCounts } from './use_overview_footer_entity_counts';
import { OverviewFooterSourceIcon } from './overview_footer_source_icon';
import { useResolveEntitiesInChat } from './use_resolve_entities_in_chat';
import { useRiskEngineRunState } from './use_risk_engine_run_state';
import * as i18n from './translations';

const MAX_SHOWN_SOURCES = 4;

export const OverviewFooter: React.FC = () => {
  const { euiTheme } = useEuiTheme();

  const counts = useOverviewFooterEntityCounts();

  const getLinkProps = useGetLinkProps();
  const settingsAction = (tab: TabId, label: string): OverviewFooterCellAction => ({
    id: 'settings',
    label,
    iconType: 'gear',
    ...getLinkProps({ id: SecurityPageName.entityAnalyticsManagement, path: `/${tab}` }),
  });

  // Risk scoring
  const riskEnginePrivileges = useMissingRiskEnginePrivileges();
  const canManageRiskEngine =
    !riskEnginePrivileges.isLoading && riskEnginePrivileges.hasAllRequiredPrivileges;

  // Entity resolution
  const hasEntityResolutionLicense = useHasEntityResolutionLicense();
  const resolveChat = useResolveEntitiesInChat();
  const { canModify: canResolveEntities } = useCanModifyResolution();

  // Risk engine
  const riskEngine = useRiskEngineRunState();
  const { runState } = riskEngine;
  const { data: entityEnginePrivileges } = useEntityEnginePrivileges();
  const canOpenEngineStatus = entityEnginePrivileges?.has_all_required === true;

  const renderRunState = () => {
    let text;
    switch (runState?.status) {
      case 'ok':
        text = i18n.ranAt(moment(runState.at).fromNow());
        break;
      case 'stale':
        text = i18n.lastRanAt(moment(runState.at).fromNow());
        break;
      case 'failed':
        text = i18n.lastRunFailedAt(moment(runState.at).fromNow());
        break;
      case 'partial':
        text = i18n.lastRunHadErrorsAt(moment(runState.at).fromNow());
        break;
      case 'never_ran':
        text = i18n.NEVER_RAN;
        break;
      default:
        text = i18n.NOT_RUNNING;
    }

    return (
      <EuiText
        size="s"
        css={{ fontWeight: euiTheme.font.weight.bold }}
        color={
          runState?.status === 'failed' || runState?.status === 'partial' ? 'warning' : undefined
        }
      >
        {text}
      </EuiText>
    );
  };

  // Data sources
  const dataSources = useOverviewFooterDataSources();
  const canAddIntegrations = useCanAddIntegrations();
  const addIntegrationsLink = useAddIntegrationsUrl();

  const sources = dataSources.data ?? [];
  const shownSources = sources.slice(0, MAX_SHOWN_SOURCES);
  const moreSources = sources.slice(MAX_SHOWN_SOURCES).map((source) => startCase(source));

  return (
    <EuiPanel
      hasBorder={false}
      color="subdued"
      paddingSize="none"
      role="region"
      aria-label={i18n.OVERVIEW_FOOTER_ARIA_LABEL}
    >
      <EuiFlexGroup gutterSize="none" responsive={false}>
        <OverviewFooterCell
          title={i18n.RISK_SCORING_TITLE}
          isLoading={counts.isLoading}
          isError={counts.isError}
          actions={
            canManageRiskEngine
              ? [settingsAction(TabId.RiskScore, i18n.CONFIGURE_RISK_SCORING)]
              : []
          }
        >
          <EuiText size="s" css={{ fontWeight: euiTheme.font.weight.bold }}>
            {counts.data && counts.data.resolvedEntities > 0
              ? i18n.scoredEntities(counts.data.scoredEntities, counts.data.resolvedEntities)
              : i18n.NO_ENTITIES}
          </EuiText>
        </OverviewFooterCell>

        {hasEntityResolutionLicense && (
          <OverviewFooterCell
            title={i18n.ENTITY_RESOLUTION_TITLE}
            isLoading={counts.isLoading}
            isError={counts.isError}
            actions={[
              ...(resolveChat.isAvailable
                ? [
                    {
                      id: 'chat',
                      label: i18n.RESOLVE_WITH_AI,
                      iconType: 'productAgent',
                      onClick: resolveChat.open,
                    },
                  ]
                : []),
              ...(canResolveEntities
                ? [settingsAction(TabId.EntityResolution, i18n.RESOLVE_IN_SETTINGS)]
                : []),
            ]}
          >
            <EuiText size="s" css={{ fontWeight: euiTheme.font.weight.bold }}>
              {counts.data && counts.data.individualRecords > 0
                ? i18n.recordsToEntities(
                    counts.data.individualRecords,
                    counts.data.resolvedEntities
                  )
                : i18n.NO_ENTITIES}
            </EuiText>
          </OverviewFooterCell>
        )}

        <OverviewFooterCell
          title={i18n.RISK_ENGINE_TITLE}
          isLoading={riskEngine.isLoading}
          isError={riskEngine.isError}
          actions={
            canOpenEngineStatus ? [settingsAction(TabId.Status, i18n.CHECK_ENGINE_STATUS)] : []
          }
        >
          {renderRunState()}
        </OverviewFooterCell>

        <OverviewFooterCell
          title={i18n.DATA_SOURCES_TITLE}
          isLoading={dataSources.isLoading}
          isError={dataSources.isError}
          actions={
            canAddIntegrations
              ? [
                  {
                    id: 'integrations',
                    label: i18n.ADD_INTEGRATIONS,
                    iconType: 'indexOpen',
                    ...addIntegrationsLink,
                  },
                ]
              : []
          }
        >
          {sources.length === 0 ? (
            <EuiText size="s" css={{ fontWeight: euiTheme.font.weight.bold }}>
              {i18n.NO_DATA_SOURCES}
            </EuiText>
          ) : (
            <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
              {shownSources.map((source) => (
                <OverviewFooterSourceIcon key={source} source={source} />
              ))}
              {moreSources.length > 0 && (
                <EuiToolTip title={i18n.OTHER_DATA_SOURCES} content={moreSources.join(', ')}>
                  <EuiBadge
                    color="hollow"
                    tabIndex={0}
                    title=""
                    aria-label={i18n.moreDataSources(moreSources.length)}
                  >
                    {`+${moreSources.length}`}
                  </EuiBadge>
                </EuiToolTip>
              )}
            </EuiFlexGroup>
          )}
        </OverviewFooterCell>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
