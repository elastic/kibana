/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import moment from 'moment';
import { encode } from '@kbn/rison';
import { EuiFlexGroup, EuiLoadingSpinner, useEuiTheme } from '@elastic/eui';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';
import { useNavigation } from '@kbn/security-solution-navigation';
import { formatPageFilterSearchParam } from '@kbn/securitysolution-alerts-page-url';
import { SecurityPageName } from '../../app/types';
import { FILTER_ACKNOWLEDGED, FILTER_OPEN } from '../../../common/types';
import { URL_PARAM_KEY } from '../../common/hooks/constants';
import { SecurityAppHeader } from '../../common/components/app_header';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { useInvestigateInTimeline } from '../../common/hooks/timeline/use_investigate_in_timeline';
import { useFlyoutApi } from '../../flyout_v2/use_flyout_api';
import { FLYOUT_ORIGIN } from '../../common/lib/telemetry';
import { getEntityAnalyticsNewHomeScopeId } from '../common/scope_time_ranges';
import { getActivePinnedEntities } from '../prototype/pinned_entities_by_version';
import { usePinnedEntities } from '../pinned_entities/use_pinned_entities';
import { RISK_LANDSCAPE_PAGE_TITLE } from './translations';
import { getIdentityKql } from './entity_analytics_overview_page';
import { getHighRiskTrend, getReviewQueue, getReviewedIds } from './overview/overview_data';
import { useOverviewSignals } from './overview/use_overview_signals';
import { AiBriefPopover } from './overview/ai_brief';
import { useAiBriefHeader } from './overview/use_ai_brief_header';
import {
  buildSpotlightData,
  getAiSummary,
  getAttentionReasons,
  getRiskContributions,
  toggleReviewed,
  type SpotlightEntity,
} from './risk_landscape/landscape_data';
import { useEntityAlertGroups } from './risk_landscape/use_entity_alert_groups';
import { SpotlightCanvas, type SpotlightCanvasProps } from './risk_landscape/spotlight_canvas';

const SCOPE_ID = getEntityAnalyticsNewHomeScopeId('24h');
const TIMELINE_BAR_HEIGHT = 66;
const AI_REPORT_ITEM = {
  id: 'eaRiskLandscapeAiReport',
  label: 'AI report',
  testId: 'eaRiskLandscapeAiReport',
};

/** `Canvas` lets a later prototype version swap what the spotlight draws. */
export const EntityAnalyticsRiskLandscapePage = React.memo<{
  Canvas?: React.ComponentType<SpotlightCanvasProps>;
  /** The page's name, when a version calls it something else. */
  title?: string;
  /**
   * The Overview's header as v.1 has it: "Generate AI brief" as the primary action, the same menu
   * behind the three dots, and no description under the title.
   */
  overviewHeader?: boolean;
}>(({ Canvas = SpotlightCanvas, title = RISK_LANDSCAPE_PAGE_TITLE, overviewHeader = false }) => {
  const { euiTheme } = useEuiTheme();
  const euidApi = useEntityStoreEuidApi();
  const history = useHistory();
  const { search } = useLocation();
  const getLinkProps = useGetLinkProps();
  const { getAppUrl } = useNavigation();
  const { openEntityFlyout } = useFlyoutApi();
  const { investigateInTimeline } = useInvestigateInTimeline();
  const { signals, entityCount } = useOverviewSignals();
  const pinned = usePinnedEntities();
  const [reviewed, setReviewed] = useState(getReviewedIds);

  const data = useMemo(
    () =>
      euidApi
        ? buildSpotlightData((type, doc) =>
            euidApi.euid.getEuidFromObjectForSearch(euidApi.getBuiltInEntityDefinition(type), doc)
          )
        : undefined,
    [euidApi]
  );
  const queue = useMemo(
    () => (data ? (getReviewQueue(data.entities) as SpotlightEntity[]) : []),
    [data]
  );
  const trend = useMemo(() => (data ? getHighRiskTrend(data.entities) : []), [data]);
  const entityId = new URLSearchParams(search).get('entityId');
  const entity = (entityId ? data?.byId.get(entityId) : undefined) ?? queue[0];

  const select = useCallback(
    (next: SpotlightEntity) => {
      const params = new URLSearchParams(search);
      params.set('entityId', next.id);
      params.delete('mode');
      params.delete('show');
      history.push({ search: params.toString() });
    },
    [history, search]
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!entity || (event.target as HTMLElement).closest('input, textarea, [role="dialog"]')) return;
      const index = queue.findIndex(({ id }) => id === entity.id);
      if (event.key === 'ArrowRight' && queue[index + 1]) select(queue[index + 1]);
      if (event.key === 'ArrowLeft' && index > 0) select(queue[index - 1]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entity, queue, select]);

  const euids = useMemo(() => entity?.records.map(({ euid }) => euid) ?? [], [entity]);
  const { data: alertData, isLoading: isAlertsLoading } = useEntityAlertGroups(euids);

  const openFlyout = useCallback(
    (target: SpotlightEntity) =>
      openEntityFlyout({
        entityId: target.id,
        entityName: target.name,
        engineType: target.type,
        scopeId: SCOPE_ID,
        contextID: SCOPE_ID,
        origin: FLYOUT_ORIGIN.ENTITIES_TABLE,
        mode: 'resolved',
      }),
    [openEntityFlyout]
  );

  const alertsLink = useMemo(() => {
    const kql = `kibana.alert.entity.id: (${euids.map((id) => `"${id}"`).join(' or ')})`;
    const pageFilters = encode(
      formatPageFilterSearchParam([
        {
          title: 'Status',
          selected_options: [FILTER_OPEN, FILTER_ACKNOWLEDGED],
          field_name: 'kibana.alert.workflow_status',
        },
      ])
    );
    const timerange = encode({
      global: {
        [URL_PARAM_KEY.timerange]: {
          kind: 'relative',
          fromStr: 'now-30d',
          toStr: 'now',
          from: moment().subtract(30, 'days').toISOString(),
          to: moment().toISOString(),
        },
      },
    });
    const path = `?${URL_PARAM_KEY.pageFilter}=${pageFilters}&${URL_PARAM_KEY.appQuery}=${encode({
      language: 'kuery',
      query: kql,
    })}&timerange=${timerange}`;
    const href = getAppUrl({ deepLinkId: SecurityPageName.alerts, path });
    return {
      href,
      // In-app navigation keeps the current page's query in the URL state, so reload instead.
      onClick: (event: React.MouseEvent) => {
        event.preventDefault();
        window.location.assign(href);
      },
    };
  }, [euids, getAppUrl]);

  const hero = useMemo(() => {
    if (!entity) return undefined;
    const isPinned = pinned.some(({ id }) => id === entity.id);
    return {
      reasons: getAttentionReasons(entity),
      contributions: getRiskContributions(entity),
      summary: getAiSummary(entity, alertData?.groups[0], alertData?.total ?? 0),
      isSummaryLoading: isAlertsLoading,
      isPinned,
      isReviewed: reviewed.has(entity.id),
      onOpen: () => openFlyout(entity),
      onInvestigate: () => {
        const query =
          euidApi?.euid.kql.getEuidFilterBasedOnDocument(
            euidApi.getBuiltInEntityDefinition(entity.type),
            entity.identityDoc
          ) ?? getIdentityKql(entity.identityDoc);
        if (query) investigateInTimeline({ query: { query, language: 'kuery' } });
      },
      onTogglePin: () =>
        isPinned
          ? getActivePinnedEntities().unpin(entity.id)
          : getActivePinnedEntities().pin({ id: entity.id, name: entity.name, type: entity.type }),
      onToggleReviewed: () => setReviewed(toggleReviewed(entity.id)),
    };
  }, [
    entity,
    pinned,
    reviewed,
    alertData,
    isAlertsLoading,
    openFlyout,
    euidApi,
    investigateInTimeline,
  ]);

  const alerts = useMemo(
    () =>
      alertData && { total: alertData.total, groups: alertData.groups, ...alertsLink },
    [alertData, alertsLink]
  );
  const connections = useMemo(
    () => (data && entity ? data.connectionsOf(entity) : []),
    [data, entity]
  );
  const allEntitiesLink = useMemo(
    () => getLinkProps({ id: SecurityPageName.entityAnalyticsHomePage }),
    [getLinkProps]
  );

  const {
    menu,
    docLink,
    briefAnchor: reportAnchor,
    closeBrief: closeReport,
  } = useAiBriefHeader({ isPrimaryAction: overviewHeader, item: AI_REPORT_ITEM });

  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasHeight, setCanvasHeight] = useState(600);
  useLayoutEffect(() => {
    const update = () => {
      const top = canvasRef.current?.getBoundingClientRect().top ?? 0;
      setCanvasHeight(Math.max(360, window.innerHeight - top - TIMELINE_BAR_HEIGHT));
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [data]);

  return (
    <>
      <SecurityAppHeader
        title={title}
        description={
          data && !overviewHeader
            ? `${data.entities.length} entities · ${entityCount} need attention`
            : undefined
        }
        menu={menu}
        docLink={docLink}
        spacing="standard"
      />
      {data && entity && hero ? (
        <div ref={canvasRef} css={{ height: canvasHeight }}>
          <Canvas
            entity={entity}
            hero={hero}
            connections={connections}
            alerts={alerts || undefined}
            queue={queue}
            reviewed={reviewed}
            entities={data.entities}
            allEntitiesLink={allEntitiesLink}
            onSelect={select}
            onShowDetails={openFlyout}
          />
        </div>
      ) : (
        <EuiFlexGroup justifyContent="center" css={{ padding: euiTheme.size.xxl }}>
          <EuiLoadingSpinner size="xl" />
        </EuiFlexGroup>
      )}
      {reportAnchor && data && (
        <AiBriefPopover
          anchor={reportAnchor}
          onClose={closeReport}
          entities={data.entities}
          trend={trend}
          signals={signals}
        />
      )}
      <SpyRoute pageName={SecurityPageName.entityAnalyticsRiskLandscape} />
    </>
  );
});

EntityAnalyticsRiskLandscapePage.displayName = 'EntityAnalyticsRiskLandscapePage';
