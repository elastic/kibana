/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useCallback, useMemo } from 'react';
import { noop } from 'lodash/fp';
import {
  EuiFlyoutHeader,
  EuiFlyoutBody,
  EuiSpacer,
  EuiFlyoutFooter,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { FormattedMessage } from '@kbn/i18n-react';
import type { DataTableRecord } from '@kbn/discover-utils';
import { FF_ENABLE_ENTITY_STORE_V2, useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { useUpdateAssetCriticality } from '../../../../entity_analytics/api/hooks/use_update_asset_criticality';
import { useAssetCriticalityPrivileges } from '../../../../entity_analytics/components/asset_criticality/use_asset_criticality';
import { useEntityRiskScoreRecalculation } from '../../../../entity_analytics/api/hooks/use_entity_risk_score_recalculation';
import { useRiskScore } from '../../../../entity_analytics/api/hooks/use_risk_score';
import { useQueryInspector } from '../../../../common/components/page/manage_query';
import { useGlobalTime } from '../../../../common/containers/use_global_time';
import { buildHostNamesFilter } from '../../../../../common/search_strategy';
import { useUiSetting, useKibana } from '../../../../common/lib/kibana';
import {
  FLYOUT_ORIGIN,
  FLYOUT_TYPE,
  type FlyoutOrigin,
  type GraphEntryPoint,
} from '../../../../common/lib/telemetry';
import { getGraphEntryPoint } from '../../../shared/utils/get_graph_entry_point';
import type { EntityDetailsPath } from '../../../shared/components/left_panel_header';
import {
  CspInsightLeftPanelSubTab,
  EntityDetailsLeftPanelTab,
  RiskScoreLeftPanelSubTab,
} from '../../../shared/components/left_panel_header';
import { useFlyoutApi } from '../../../use_flyout_api';
import { Header } from './header';
import { Content } from './content';
import { Footer } from './footer';
import { useObservedHost } from './hooks/use_observed_host';
import { EntityType } from '../../../../../common/entity_analytics/types';
import {
  buildRiskScoreStateFromEntityRecord,
  getHeaderRiskLevel,
} from '../../../shared/utils/entity_store_risk_utils';
import { useNewEntityAnalyticsPage } from '../../../../entity_analytics/hooks/use_new_entity_analytics_page';
import { isEntityGroupView } from '../../shared/utils/entity_store_group_utils';
import {
  useEntityFromStore,
  type EntityStoreRecord,
} from '../../../shared/hooks/use_entity_from_store';
import type { CriticalityLevelWithUnassigned } from '../../../../../common/entity_analytics/asset_criticality/types';
import { ENABLE_ASSET_INVENTORY_SETTING } from '../../../../../common/constants';
import {
  mergeLegacyIdentityWhenStoreEntityMissing,
  type IdentityFields,
} from '../../../shared/utils/document_utils';
import { HOST_PANEL_JSON_TAB_ID, HOST_PANEL_RISK_SCORE_QUERY_ID } from './constants';
import { useEntityPanelTabs, TABLE_TAB_ID } from '../../shared/hooks/use_entity_panel_tabs';
import { EntityPanelHeaderTabs } from '../../shared/components/entity_panel_tabs';
import { ENTITY_PANEL_JSON_TAB_TEST_ID } from '../../shared/components/test_ids';
import { EntityStoreTableTab } from '../../shared/components/entity_store_table_tab';
import { EntitySummaryGrid } from '../../shared/components/entity_summary_grid';
import { JsonTab } from '../../../shared/components/json_tab';
import type { EntityViewMode } from '../../../../../common/entity_analytics/entity_store/resolution_group';

export interface HostProps {
  /**
   * Display name from the source row / document (typically `host.name`).
   */
  hostName: string;
  /**
   * The source document record. When provided, entityId is computed from the document's
   * host identity fields using the EUID API. Falls back to the `entityId` prop if the
   * EUID API returns no value.
   */
  hit?: DataTableRecord;
  /**
   * Canonical Entity Store v2 id (`entity.id`) when already resolved (e.g. from alerts/events table).
   * Used directly when `hit` is not provided, or as a fallback when EUID resolution from `hit` yields no value.
   */
  entityId?: string;
  /**
   * `single` (default) shows the `entityId` record only. `resolved` also loads every record that
   * resolves to `entityId`; when aliases exist the flyout renders the group view: summary fields
   * are aggregated across the group and asset criticality is read-only.
   */
  mode?: EntityViewMode;
  /**
   * Scope id (timeline id, table id, etc.) — used for downstream containers and queries.
   */
  scopeId?: string;
  /**
   * Stable identifier for the host panel context (defaults to `scopeId` or a static fallback).
   */
  contextID?: string;
  /**
   * Where the graph reached from this flyout was opened from (e.g. the AI chat attachment). Used by
   * the graph preview and the graph view it opens; defaults to the entity flyout entry point.
   */
  graphEntryPoint?: GraphEntryPoint;
}

const FIRST_RECORD_PAGINATION = {
  cursorStart: 0,
  querySize: 1,
};

/**
 * Standalone host details flyout content (for use with the entity flyout API).
 *
 * Detail panels (risk inputs, graph view, etc.)
 * open as separate system flyouts via `useFlyoutApi`.
 */
export const Host: FC<HostProps> = memo(function Host({
  hostName,
  hit,
  entityId: entityIdProp,
  mode: requestedMode = 'single',
  scopeId = '',
  contextID,
  graphEntryPoint,
}) {
  const { services } = useKibana();
  const { uiSettings } = services;
  const euidApi = useEntityStoreEuidApi();
  const isNewEntityAnalyticsPage = useNewEntityAnalyticsPage();
  // Resolution-group view is only available on the new Entity Analytics page; otherwise fall back
  // to the single-entity view so the header, summary grid and copy link stay consistent.
  const mode: EntityViewMode = isNewEntityAnalyticsPage ? requestedMode : 'single';
  const {
    openHostFlyoutAsChild,
    openEntityDetailsAsChild,
    openEntityRiskInputs,
    openEntityAnomalyInsights,
    openEntityVulnerabilityInsights,
    openEntityAlertsInsights,
    openEntityMisconfigurationInsights,
    openEntityGraphView,
    openEntityResolution,
  } = useFlyoutApi();

  // Compute entityId from hit when provided, otherwise use the prop
  const entityId = useMemo(
    () =>
      hit
        ? euidApi?.euid?.getEuidFromObject(
            euidApi.getBuiltInEntityDefinition('host'),
            hit.flattened
          )
        : entityIdProp,
    [hit, euidApi, entityIdProp]
  );
  const assetInventoryEnabled = uiSettings.get(ENABLE_ASSET_INVENTORY_SETTING, true);
  const entityStoreV2Enabled = useUiSetting<boolean>(FF_ENABLE_ENTITY_STORE_V2);

  const entryPoint = graphEntryPoint ?? getGraphEntryPoint({ mode: 'entity' });
  const safeContextID = contextID ?? scopeId ?? 'host-panel';
  const { setQuery, deleteQuery, isInitializing } = useGlobalTime();

  const hostStoreIdentityFields = useMemo(
    () => (!entityId && hostName ? { 'host.name': hostName } : undefined),
    [entityId, hostName]
  );

  const entityFromStoreResult = useEntityFromStore({
    entityId,
    mode,
    identityFields: hostStoreIdentityFields,
    entityType: 'host',
    skip: !entityStoreV2Enabled || isInitializing,
  });
  const { aliasRecords, aliasCount } = entityFromStoreResult;
  const isGroupView = isEntityGroupView(aliasRecords);

  const documentEntityIdentifiers = useMemo<IdentityFields>(() => {
    const legacyFields =
      hostName != null && hostName !== '' ? { 'host.name': hostName } : ({} as IdentityFields);
    if (entityStoreV2Enabled) {
      const fromStore =
        euidApi?.euid?.getEntityIdentifiersFromDocument(
          euidApi.getBuiltInEntityDefinition('host'),
          entityFromStoreResult.entityRecord
        ) ?? {};
      return mergeLegacyIdentityWhenStoreEntityMissing(fromStore, legacyFields);
    }
    return legacyFields;
  }, [entityStoreV2Enabled, euidApi, entityFromStoreResult.entityRecord, hostName]);

  const hostNameFilterQuery = useMemo(
    () => (hostName ? buildHostNamesFilter([hostName]) : undefined),
    [hostName]
  );

  const riskScoreState = useRiskScore({
    riskEntity: EntityType.host,
    filterQuery: hostNameFilterQuery,
    onlyLatest: false,
    pagination: FIRST_RECORD_PAGINATION,
    skip: entityStoreV2Enabled,
  });

  const { inspect: inspectRiskScore, refetch, loading } = riskScoreState;

  const observedHost = useObservedHost(
    hostName,
    scopeId,
    entityStoreV2Enabled ? entityFromStoreResult : undefined
  );

  const { entityRiskScores, recalculatingScore, calculateEntityRiskScore } =
    useEntityRiskScoreRecalculation({
      entityType: EntityType.host,
      identifier: hostName,
      entityId: entityStoreV2Enabled ? observedHost.entityRecord?.entity?.id : undefined,
      entityStoreV2Enabled,
      entityFromStoreResult,
      riskScoreState,
      isGroupView,
    });

  const onAssetCriticalityChanged = useCallback(() => {
    calculateEntityRiskScore();
  }, [calculateEntityRiskScore]);

  const { updateAssetCriticalityLevel } = useUpdateAssetCriticality('host', {
    onSuccess: onAssetCriticalityChanged,
  });

  const assetCriticalityPrivileges = useAssetCriticalityPrivileges(entityId ?? hostName);

  const panelDisplayEntityId = useMemo(
    () => (entityStoreV2Enabled ? observedHost.entityRecord?.entity?.id : entityId),
    [entityId, entityStoreV2Enabled, observedHost.entityRecord?.entity?.id]
  );

  const useEntityStoreInspectForRisk = entityStoreV2Enabled && observedHost.entityRecord != null;

  useQueryInspector({
    deleteQuery,
    inspect: useEntityStoreInspectForRisk
      ? (entityFromStoreResult?.inspect ?? null)
      : inspectRiskScore,
    loading: useEntityStoreInspectForRisk ? (entityFromStoreResult?.isLoading ?? false) : loading,
    queryId: HOST_PANEL_RISK_SCORE_QUERY_ID,
    refetch: useEntityStoreInspectForRisk ? (entityFromStoreResult?.refetch ?? noop) : refetch,
    setQuery,
  });

  const entityFromStore: EntityStoreRecord | undefined = entityStoreV2Enabled
    ? (observedHost.entityRecord ?? undefined)
    : undefined;
  const riskScoreStateFromStore =
    entityStoreV2Enabled && observedHost.entityRecord
      ? buildRiskScoreStateFromEntityRecord(EntityType.host, observedHost.entityRecord, {
          refetch: observedHost.refetchEntityStore ?? noop,
          isLoading: observedHost.isLoading,
          error: null,
          inspect: entityFromStoreResult?.inspect,
        })
      : null;

  const effectiveRiskScoreState = riskScoreStateFromStore ?? riskScoreState;

  // Group view is read-only: a single criticality edit can't target every member.
  const onCriticalitySave =
    !isGroupView &&
    !!assetCriticalityPrivileges.data?.has_write_permissions &&
    entityFromStoreResult.entityRecord &&
    observedHost.entityRecord
      ? (level: CriticalityLevelWithUnassigned) =>
          updateAssetCriticalityLevel(level, observedHost.entityRecord)
      : undefined;

  const entityStoreEntityId = entityStoreV2Enabled
    ? observedHost.entityRecord?.entity?.id
    : undefined;

  const noEntityInStore =
    entityStoreV2Enabled && !entityFromStoreResult.isLoading && !observedHost.entityRecord;

  const { euiTheme } = useEuiTheme();
  const { tabs, selectedTabId, setSelectedTabId } = useEntityPanelTabs({
    entityRecord: observedHost.entityRecord ?? null,
    isGroupView,
  });

  const headerTabs = useMemo(() => {
    if (!tabs) {
      return null;
    }
    return [
      ...tabs,
      {
        id: HOST_PANEL_JSON_TAB_ID,
        'data-test-subj': ENTITY_PANEL_JSON_TAB_TEST_ID,
        name: (
          <FormattedMessage
            id="xpack.securitySolution.flyout.entityDetails.host.jsonTabLabel"
            defaultMessage="JSON"
          />
        ),
      },
    ];
  }, [tabs]);

  const tabsNode = headerTabs ? (
    <div
      css={css`
        margin-inline: -${euiTheme.size.base};
      `}
    >
      <EntityPanelHeaderTabs
        tabs={headerTabs}
        selectedTabId={selectedTabId}
        setSelectedTabId={setSelectedTabId}
        contentPadding={euiTheme.size.base}
      />
    </div>
  ) : undefined;

  const onShowHost = useCallback(() => {
    openHostFlyoutAsChild({
      hostName,
      entityId,
      mode,
      scopeId,
      title: hostName,
      origin: FLYOUT_ORIGIN.TOOL_HEADER_TITLE,
    });
  }, [openHostFlyoutAsChild, hostName, entityId, mode, scopeId]);

  const onShowRelatedEntity = useCallback(
    (
      params: {
        engineType: string | undefined;
        entityId: string;
        entityName: string | undefined;
        mode?: EntityViewMode;
      },
      origin: FlyoutOrigin
    ) =>
      openEntityDetailsAsChild({
        engineType: params.engineType,
        entityId: params.entityId,
        entityName: params.entityName,
        scopeId,
        origin,
        mode: params.mode,
      }),
    [openEntityDetailsAsChild, scopeId]
  );

  const onShowRelatedEntityFromGraph = useCallback(
    (params: {
      engineType: string | undefined;
      entityId: string;
      entityName: string | undefined;
      mode?: EntityViewMode;
    }) => onShowRelatedEntity(params, FLYOUT_ORIGIN.GRAPH_NODE),
    [onShowRelatedEntity]
  );

  const onShowRelatedEntityFromResolution = useCallback(
    (params: {
      engineType: string | undefined;
      entityId: string;
      entityName: string | undefined;
    }) => onShowRelatedEntity(params, FLYOUT_ORIGIN.RESOLUTION_ENTITY_LINK),
    [onShowRelatedEntity]
  );

  const openDetailsPanel = useCallback(
    (path: EntityDetailsPath) => {
      switch (path.tab) {
        case EntityDetailsLeftPanelTab.RISK_INPUTS:
          return openEntityRiskInputs({
            entityType: EntityType.host,
            entityName: hostName,
            entityId: entityStoreEntityId,
            scopeId,
            onShowEntity: onShowHost,
            title: hostName,
            subTab: path.subTab as RiskScoreLeftPanelSubTab | undefined,
            origin:
              path.subTab === RiskScoreLeftPanelSubTab.RESOLUTION
                ? FLYOUT_ORIGIN.RISK_SUMMARY_RESOLUTION
                : FLYOUT_ORIGIN.RISK_SUMMARY_ENTITY,
          });
        case EntityDetailsLeftPanelTab.ANOMALIES:
          return openEntityAnomalyInsights({
            entityType: EntityType.host,
            value: hostName,
            entityId: entityStoreEntityId,
            mode,
            scopeId,
            onOpenEntity: onShowHost,
            title: hostName,
            origin: FLYOUT_ORIGIN.ANOMALIES_SECTION,
          });
        case EntityDetailsLeftPanelTab.CSP_INSIGHTS:
          switch (path.subTab) {
            case CspInsightLeftPanelSubTab.VULNERABILITIES:
              return openEntityVulnerabilityInsights({
                value: hostName,
                entityId: panelDisplayEntityId,
                mode,
                onShowHost,
                title: hostName,
                origin: FLYOUT_ORIGIN.INSIGHTS_VULNERABILITY,
              });
            case CspInsightLeftPanelSubTab.ALERTS:
              return openEntityAlertsInsights({
                entityType: EntityType.host,
                value: hostName,
                entityId: panelDisplayEntityId,
                mode,
                scopeId,
                onShowEntity: onShowHost,
                title: hostName,
                origin: FLYOUT_ORIGIN.INSIGHTS_ALERTS,
              });
            case CspInsightLeftPanelSubTab.MISCONFIGURATIONS:
              return openEntityMisconfigurationInsights({
                entityType: EntityType.host,
                value: hostName,
                entityId: panelDisplayEntityId,
                mode,
                onShowEntity: onShowHost,
                title: hostName,
                origin: FLYOUT_ORIGIN.INSIGHTS_MISCONFIGURATION,
              });
          }
          return;
        case EntityDetailsLeftPanelTab.GRAPH_VIEW:
          if (!entityStoreEntityId) return;
          return openEntityGraphView({
            entityId: entityStoreEntityId,
            scopeId,
            entityName: hostName,
            onShowEntity: onShowRelatedEntityFromGraph,
            onShowOriginatingEntity: onShowHost,
            title: hostName,
            flyoutType: FLYOUT_TYPE.HOST,
            origin: FLYOUT_ORIGIN.VISUALIZATIONS_GRAPH,
            entryPoint,
            mode,
          });
        case EntityDetailsLeftPanelTab.RESOLUTION_GROUP:
          if (!entityStoreEntityId) return;
          return openEntityResolution({
            entityId: entityStoreEntityId,
            entityType: 'host',
            entityName: hostName,
            scopeId,
            mode,
            onShowEntity: onShowHost,
            onShowRelatedEntity: onShowRelatedEntityFromResolution,
            title: hostName,
            origin: FLYOUT_ORIGIN.RESOLUTION_SECTION,
          });
      }
    },
    [
      openEntityRiskInputs,
      openEntityAnomalyInsights,
      openEntityVulnerabilityInsights,
      openEntityAlertsInsights,
      openEntityMisconfigurationInsights,
      openEntityGraphView,
      openEntityResolution,
      hostName,
      scopeId,
      panelDisplayEntityId,
      entityStoreEntityId,
      mode,
      onShowHost,
      onShowRelatedEntityFromGraph,
      onShowRelatedEntityFromResolution,
      entryPoint,
    ]
  );

  // Group view shows the resolution-group risk level; a lone target shows its own.
  const riskLevel = getHeaderRiskLevel(observedHost.entityRecord, isGroupView);

  return (
    <>
      <EuiFlyoutHeader hasBorder={!headerTabs}>
        <Header
          hostName={hostName}
          lastSeen={observedHost.lastSeen}
          entityId={panelDisplayEntityId}
          aliasRecords={aliasRecords}
          aliasCount={aliasCount}
          mode={mode}
          identityFields={documentEntityIdentifiers}
          isEntityInStore={!!observedHost.entityRecord}
          riskLevel={riskLevel}
          scopeId={scopeId}
          showEntityAnalyticsCopyLink
        />
        {observedHost.entityRecord && (
          <>
            <EuiSpacer size="m" />
            <EntitySummaryGrid
              layout="divided"
              entityRecord={observedHost.entityRecord}
              aliasRecords={aliasRecords}
              criticalityLevel={entityFromStoreResult.entityRecord?.asset?.criticality}
              onCriticalitySave={onCriticalitySave}
            />
          </>
        )}
        {tabsNode && (
          <>
            <EuiSpacer size="m" />
            {tabsNode}
          </>
        )}
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {headerTabs && selectedTabId === TABLE_TAB_ID && observedHost.entityRecord ? (
          <EntityStoreTableTab entityRecord={observedHost.entityRecord} />
        ) : headerTabs && selectedTabId === HOST_PANEL_JSON_TAB_ID && observedHost.entityRecord ? (
          <JsonTab
            value={observedHost.entityRecord as unknown as Record<string, unknown>}
            showFooterOffset={!assetInventoryEnabled}
            data-test-subj="hostEntity"
          />
        ) : (
          <Content
            identityFields={documentEntityIdentifiers}
            observedHost={observedHost}
            riskScoreState={effectiveRiskScoreState}
            entityRiskScores={entityRiskScores}
            contextID={safeContextID}
            scopeId={scopeId}
            openDetailsPanel={openDetailsPanel}
            recalculatingScore={recalculatingScore}
            onAssetCriticalityChange={onAssetCriticalityChanged}
            isPreviewMode={false}
            entityRecord={
              entityStoreV2Enabled ? (observedHost.entityRecord ?? undefined) : undefined
            }
            aliasRecords={aliasRecords}
            noEntityInStore={noEntityInStore}
            isEntityRecordLoading={entityStoreV2Enabled && entityFromStoreResult.isLoading}
            entityStoreV2Enabled={entityStoreV2Enabled}
            entityStoreEntityId={entityStoreEntityId}
            mode={mode}
            onShowEntity={onShowRelatedEntityFromResolution}
            hideHeaderIcons
            riskScoreQueryId={HOST_PANEL_RISK_SCORE_QUERY_ID}
            isGroupView={isGroupView}
            graphEntryPoint={entryPoint}
          />
        )}
      </EuiFlyoutBody>
      {assetInventoryEnabled && (
        <EuiFlyoutFooter>
          <Footer
            hostName={hostName}
            identityFields={documentEntityIdentifiers}
            entity={entityFromStore}
          />
        </EuiFlyoutFooter>
      )}
    </>
  );
});

Host.displayName = 'Host';
