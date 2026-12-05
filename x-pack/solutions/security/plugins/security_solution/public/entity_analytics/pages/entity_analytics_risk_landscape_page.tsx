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
import { useShowTimeline } from '../../common/utils/timeline/use_show_timeline';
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
import {
  SpotlightCanvas,
  type SpotlightCanvasProps,
  type SpotlightEntitySet,
} from './risk_landscape/spotlight_canvas';
import type { TimeRange } from '../components/home/queries/time_range';

const SCOPE_ID = getEntityAnalyticsNewHomeScopeId('24h');
/** Under the canvas: the Timeline bar, or only the frame around the page when there is no bar. */
const TIMELINE_BAR_HEIGHT = 66;
const PAGE_FRAME_HEIGHT = 8;
/** The queue the page has always had: the riskiest scored entities. */
export const RISKIEST_SET_ID = 'riskiest';
const SET_PARAM = 'set';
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
  /**
   * Let the queue be any of the Needs attention signals instead of the riskiest entities: the
   * canvas gets the sets to choose from, and the chosen one is `set` in the URL.
   */
  entitySets?: boolean;
  /** The window of the Needs attention signals; the last 24 hours unless given. */
  signalRange?: TimeRange;
  /**
   * Keep the canvas down to the bottom of the page when the page above it settles after the canvas
   * was measured: without it the canvas stays as short as it was measured.
   */
  followPageLayout?: boolean;
}>(
  ({
    Canvas = SpotlightCanvas,
    title = RISK_LANDSCAPE_PAGE_TITLE,
    overviewHeader = false,
    entitySets = false,
    signalRange,
    followPageLayout = false,
  }) => {
  const { euiTheme } = useEuiTheme();
  const euidApi = useEntityStoreEuidApi();
  const history = useHistory();
  const { search } = useLocation();
  const getLinkProps = useGetLinkProps();
  const { getAppUrl } = useNavigation();
  const { openEntityFlyout } = useFlyoutApi();
  const { investigateInTimeline } = useInvestigateInTimeline();
  const { signals, entityCount } = useOverviewSignals(signalRange);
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
  const riskiest = useMemo(
    () => (data ? (getReviewQueue(data.entities) as SpotlightEntity[]) : []),
    [data]
  );
  const trend = useMemo(() => (data ? getHighRiskTrend(data.entities) : []), [data]);

  // The riskiest entities, then each Needs attention signal with the entities behind its count.
  const sets = useMemo<SpotlightEntitySet[] | undefined>(() => {
    if (!entitySets || !data) return undefined;
    // A signal can name any record of an entity; the spotlight shows the entity it resolves to.
    const byEuid = new Map<string, SpotlightEntity>();
    data.entities.forEach((item) => {
      item.records.forEach(({ euid }) => byEuid.set(euid, item));
      byEuid.set(item.id, item);
    });
    return [
      { id: RISKIEST_SET_ID, label: 'Riskiest entities', entities: riskiest },
      ...signals.map(({ id, title: label, count, entityIds = [], isLoading, unavailable }) => ({
        id,
        label,
        isLoading,
        unavailable,
        entities:
          count == null
            ? undefined
            : [...new Set(entityIds.flatMap((euid) => byEuid.get(euid) ?? []))].sort(
                (a, b) => b.risk - a.risk
              ),
      })),
    ];
  }, [entitySets, data, riskiest, signals]);

  const params = new URLSearchParams(search);
  const requestedSet = sets?.find(({ id }) => id === params.get(SET_PARAM));
  // A set that is still loading stays the active one, empty: with no entity in the URL the page
  // waits for it, so it does not open on an entity of another set. An empty set gives way to the
  // riskiest entities.
  const activeSet =
    requestedSet && (requestedSet.isLoading || requestedSet.entities?.length)
      ? requestedSet
      : sets?.[0];
  const queue = activeSet ? activeSet.entities ?? [] : riskiest;
  const entityId = params.get('entityId');
  const entity = (entityId ? data?.byId.get(entityId) : undefined) ?? queue[0];

  const selectSet = useCallback(
    (id: string) => {
      const first = sets?.find((item) => item.id === id)?.entities?.[0];
      if (!first) return;
      const next = new URLSearchParams(search);
      if (id === RISKIEST_SET_ID) next.delete(SET_PARAM);
      else next.set(SET_PARAM, id);
      next.set('entityId', first.id);
      history.push({ search: next.toString() });
    },
    [history, search, sets]
  );

  const select = useCallback(
    (next: SpotlightEntity) => {
      const nextParams = new URLSearchParams(search);
      nextParams.set('entityId', next.id);
      nextParams.delete('mode');
      nextParams.delete('show');
      history.push({ search: nextParams.toString() });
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

  const [hasTimeline, isTimelineBarHidden] = useShowTimeline();
  const bottomOffset = hasTimeline && !isTimelineBarHidden ? TIMELINE_BAR_HEIGHT : PAGE_FRAME_HEIGHT;
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasHeight, setCanvasHeight] = useState(600);
  useLayoutEffect(() => {
    const update = () => {
      // Where the canvas starts with the page scrolled to its top: the page can open scrolled,
      // as far as the one it was opened from was.
      let top = (canvasRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
      for (let el = canvasRef.current?.parentElement; el; el = el.parentElement) {
        top += el.scrollTop;
      }
      setCanvasHeight(Math.max(360, window.innerHeight - top - bottomOffset));
    };
    update();
    window.addEventListener('resize', update);
    // On a page load the app's header takes over from the chrome's a moment after the canvas
    // shows up, and the canvas moves up with no resize of the window: whatever moves it resizes
    // one of the elements around it. On the next frame, as the canvas resizes them itself.
    let frame = 0;
    const observer = followPageLayout
      ? new ResizeObserver(() => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(update);
        })
      : undefined;
    for (let el = canvasRef.current?.parentElement; observer && el; el = el.parentElement) {
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [data, bottomOffset, followPageLayout]);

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
            sets={sets}
            activeSetId={activeSet?.id}
            onSelectSet={selectSet}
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
  }
);

EntityAnalyticsRiskLandscapePage.displayName = 'EntityAnalyticsRiskLandscapePage';
