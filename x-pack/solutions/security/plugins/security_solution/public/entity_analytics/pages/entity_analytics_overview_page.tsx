/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { EuiFlexGrid, EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner, useEuiTheme } from '@elastic/eui';
import type { AppHeaderMenu } from '@kbn/app-header';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { SecurityPageName } from '../../app/types';
import { SecurityAppHeader } from '../../common/components/app_header';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { useSpaceId } from '../../common/hooks/use_space_id';
import { useInvestigateInTimeline } from '../../common/hooks/timeline/use_investigate_in_timeline';
import { useFlyoutApi } from '../../flyout_v2/use_flyout_api';
import { FLYOUT_ORIGIN } from '../../common/lib/telemetry';
import { FACELIFT_WATCHLISTS } from '../../../scripts/ea_vision/corpus';
import { useGetWatchlists } from '../api/hooks/use_get_watchlists';
import { useWatchlistFlyout } from '../components/watchlists/flyout/use_watchlist_flyout';
import { getEntityAnalyticsNewHomeScopeId } from '../common/scope_time_ranges';
import { OVERVIEW_PAGE_TITLE } from './translations';
import {
  buildOverviewData,
  getHighRiskTrend,
  getReviewQueue,
  getReviewedIds,
  type OverviewEntity,
} from './overview/overview_data';
import { useOverviewSignals } from './overview/use_overview_signals';
import { useOverviewLayout } from './overview/overview_parts';
import { useOverviewPeriod } from './overview/overview_period';
import {
  AssetCriticalityCard,
  CoverageStrip,
  NeedsAttentionCard,
  RiskPostureCard,
  RiskiestEntitiesCard,
  WatchlistsCard,
  useOverviewLinks,
} from './overview/overview_cards';
import { AiBriefPopover } from './overview/ai_brief';

const SCOPE_ID = getEntityAnalyticsNewHomeScopeId('24h');
/** Demo: the risk engine runs hourly and last ran a few minutes before the page opened. */
const ENGINE_RAN_AT = Date.now() - 4 * 60_000;

/** Used when the EUID helper can't build a filter for the mock identity. */
export const getIdentityKql = (doc: Record<string, unknown>): string | undefined => {
  const { user, host, service } = doc as Record<string, Record<string, string> | undefined>;
  if (host?.name) return `host.name: "${host.name}"`;
  if (service?.name) return `service.name: "${service.name}"`;
  if (user?.email) return `user.email: "${user.email}"`;
  if (user?.name) return `user.name: "${user.name}"`;
  return undefined;
};

type RiskPostureProps = React.ComponentProps<typeof RiskPostureCard>;
type RiskiestEntitiesProps = React.ComponentProps<typeof RiskiestEntitiesCard>;

/** `RiskPosture` and `RiskiestEntities` let a later prototype version swap those panels. */
export const EntityAnalyticsOverviewPage = React.memo<{
  RiskPosture?: React.ComponentType<RiskPostureProps>;
  RiskiestEntities?: React.ComponentType<RiskiestEntitiesProps>;
}>(({ RiskPosture = RiskPostureCard, RiskiestEntities = RiskiestEntitiesCard }) => {
  const { euiTheme } = useEuiTheme();
  const euidApi = useEntityStoreEuidApi();
  const spaceId = useSpaceId();
  const links = useOverviewLinks();
  const { openEntityFlyout } = useFlyoutApi();
  const { investigateInTimeline } = useInvestigateInTimeline();
  const { aiBriefPrimaryAction } = useOverviewLayout();
  const period = useOverviewPeriod();
  const { signals, entityCount } = useOverviewSignals(period.signalRange);
  const { data: watchlistsData } = useGetWatchlists();
  const { openCreate, flyout: watchlistFlyout } = useWatchlistFlyout(spaceId);
  const [briefAnchor, setBriefAnchor] = useState<HTMLElement | null>(null);

  const data = useMemo(
    () =>
      euidApi
        ? buildOverviewData((type, doc) =>
            euidApi.euid.getEuidFromObjectForSearch(euidApi.getBuiltInEntityDefinition(type), doc)
          )
        : undefined,
    [euidApi]
  );
  const trend = useMemo(
    () => (data ? getHighRiskTrend(data.entities, period.trendPoints) : []),
    [data, period.trendPoints]
  );
  const queue = useMemo(() => (data ? getReviewQueue(data.entities) : []), [data]);
  const watchlists = useMemo(() => {
    if (!watchlistsData?.length) return FACELIFT_WATCHLISTS.map((name) => ({ name }));
    const hasMembers = (name: string) =>
      data?.entities.some((entity) => entity.watchlists.includes(name)) ?? false;
    // The prebuilt "Privileged Users" list stays empty next to the mock data's "Privileged users".
    return watchlistsData
      .filter(
        ({ name }) =>
          hasMembers(name) ||
          !watchlistsData.some(
            (other) => other.name !== name && other.name.toLowerCase() === name.toLowerCase()
          )
      )
      .map(({ id, name }) => ({ id, name }));
  }, [watchlistsData, data]);

  const openFlyout = useCallback(
    (entity: OverviewEntity) =>
      openEntityFlyout({
        entityId: entity.id,
        entityName: entity.name,
        engineType: entity.type,
        scopeId: SCOPE_ID,
        contextID: SCOPE_ID,
        origin: FLYOUT_ORIGIN.ENTITIES_TABLE,
        mode: 'resolved',
      }),
    [openEntityFlyout]
  );
  const investigate = useCallback(
    (entity: OverviewEntity) => {
      const query =
        euidApi?.euid.kql.getEuidFilterBasedOnDocument(
          euidApi.getBuiltInEntityDefinition(entity.type),
          entity.identityDoc
        ) ?? getIdentityKql(entity.identityDoc);
      if (query) investigateInTimeline({ query: { query, language: 'kuery' } });
    },
    [euidApi, investigateInTimeline]
  );

  const menu = useMemo<AppHeaderMenu>(() => {
    const aiBrief = {
      id: 'eaOverviewAiBrief',
      iconType: 'sparkles',
      testId: 'eaOverviewAiBrief',
      run: (params?: { triggerElement: HTMLElement }) =>
        setBriefAnchor((current) => (current ? null : params?.triggerElement ?? null)),
    };
    // The app menu's own primary action slot: the header decides how and where it is drawn.
    return aiBriefPrimaryAction
      ? { primaryActionItem: { ...aiBrief, label: 'Generate AI brief' } }
      : { items: [{ ...aiBrief, label: 'AI brief', order: 1 }] };
  }, [aiBriefPrimaryAction]);

  return (
    <>
      <SecurityAppHeader title={OVERVIEW_PAGE_TITLE} menu={menu} spacing="standard" />
      {data ? (
        <EuiFlexGroup direction="column" gutterSize="m" css={{ padding: euiTheme.size.base }}>
          <EuiFlexItem grow={false}>
            <RiskPosture
              entities={data.entities}
              trend={trend}
              links={links}
              onOpen={openFlyout}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGrid columns={2} gutterSize="m">
              <RiskiestEntities
                queue={queue}
                reviewed={getReviewedIds()}
                links={links}
                onOpen={openFlyout}
                onInvestigate={investigate}
              />
              <NeedsAttentionCard signals={signals} entityCount={entityCount} links={links} />
              <WatchlistsCard
                entities={data.entities}
                watchlists={watchlists}
                links={links}
                onCreate={openCreate}
              />
              <AssetCriticalityCard entities={data.entities} links={links} />
            </EuiFlexGrid>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <CoverageStrip data={data} links={links} engineRanAt={ENGINE_RAN_AT} />
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        <EuiFlexGroup justifyContent="center" css={{ padding: euiTheme.size.xxl }}>
          <EuiLoadingSpinner size="xl" />
        </EuiFlexGroup>
      )}
      {briefAnchor && data && (
        <AiBriefPopover
          anchor={briefAnchor}
          onClose={() => setBriefAnchor(null)}
          entities={data.entities}
          trend={trend}
          signals={signals}
          period={period}
        />
      )}
      {watchlistFlyout}
      <SpyRoute pageName={SecurityPageName.entityAnalyticsOverview} />
    </>
  );
});

EntityAnalyticsOverviewPage.displayName = 'EntityAnalyticsOverviewPage';
