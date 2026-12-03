/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { SecurityPageName } from '../../app/types';
import { SecuritySolutionPageWrapper } from '../../common/components/page_wrapper';
import { HeaderPage } from '../../common/components/header_page';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { useKibana } from '../../common/lib/kibana';
import { useSpaceId } from '../../common/hooks/use_space_id';
import { ENTITY_ANALYTICS } from '../../app/translations';
import { useFlyoutApi } from '../../flyout_v2/use_flyout_api';
import { getUnsanctionedAiAgentsWatchlistSavedObjectId } from '../../../common/entity_analytics/watchlists/constants';
import { useApprovedLists } from '../components/ai_security/hooks/use_approved_lists';
import { ApprovedToolsControl } from '../components/ai_security/components/approved_tools_control';
import { getEmailDomain } from '../../../common/entity_analytics/ai_security/sessions/session_summary';
import { useAgentInventory } from '../components/ai_security/hooks/use_agent_inventory';
import { useWatchlistLookup } from '../components/ai_security/hooks/use_watchlist_lookup';
import { AiAgentsTable } from '../components/ai_security/components/ai_agents_table';
import { AiAgentTiles } from '../components/ai_security/components/ai_agent_tiles';
import { IntegrationCards } from '../components/ai_security/components/integration_cards';
import { useSourceData } from '../components/ai_security/hooks/use_source_data';
import { DetectionsStrip } from '../components/ai_security/components/detections_strip';
import { useDetections } from '../components/ai_security/hooks/use_detections';
import { HuntAiAgentsButton } from '../components/ai_security/components/hunt_ai_agents_button';
import { UnsanctionedSetupCallout } from '../components/ai_security/components/unsanctioned_setup_callout';
import { useUnsanctionedSourcesDescription } from '../components/ai_security/hooks/use_unsanctioned_watchlist_setup';
import {
  filterBySearch,
  isUnsanctioned,
  matchesTile,
  type AiAgentTileId,
  type TileContext,
} from '../components/ai_security/components/agent_filters';
import { isLaunch } from '../components/ai_security/sessions/session_records';
import { getSessionsState } from '../components/ai_security/sessions/sessions_state';
import { SessionsTable } from '../components/ai_security/sessions/sessions_table';
import { useSessionAlerts } from '../components/ai_security/sessions/use_session_alerts';
import {
  buildSessionList,
  type SessionListRow,
} from '../components/ai_security/sessions/build_session_list';
import {
  useSessionRecords,
  useSessionsEnabled,
} from '../components/ai_security/hooks/use_session_summaries';
import { AI_SECURITY_SCOPE_ID } from '../components/ai_security/constants';
import type { AgentInventoryRow } from '../components/ai_security/types';
import { getAgentDisplayName, getAgentTitle } from '../components/ai_security/utils';
import {
  AGENTS_EMPTY_BODY,
  AGENTS_EMPTY_TITLE,
  ALERTS_UNAVAILABLE,
  AGENTS_SHOWN,
  LOAD_ERROR,
  STORE_ADDS_LINE,
  STORE_ONLY_AGENTS,
  PAGE_DESCRIPTION,
  PAGE_TITLE,
  POC_BADGE,
  SEARCH_PLACEHOLDER,
  SESSIONS_DESCRIPTION,
  OPEN_SESSIONS_SETTING,
  SESSIONS_EMPTY_BODY,
  SESSIONS_ERROR_BODY,
  SESSIONS_MISSING_BODY,
  SESSIONS_MISSING_TITLE,
  SESSIONS_OFF_BODY,
  SESSIONS_OFF_TITLE,
  SESSIONS_EMPTY_TITLE,
  SESSIONS_LOAD_ERROR,
  SESSIONS_SHOWN,
  TAB_AGENTS,
  TAB_SESSIONS,
  TILES_TITLE,
} from '../components/ai_security/translations';

export const AI_SECURITY_PAGE_TEST_ID = 'entityAnalyticsAiSecurityPage';

type PageTab = 'sessions' | 'agents';

/** The tile that doesn't need Entity Store, for a space where it isn't installed. */
const STORE_FREE_TILES: readonly AiAgentTileId[] = ['suspiciousActivity'];

/**
 * AI security page (proof of concept). Sessions lists the sessions an alert fired in, and Agents
 * is one row per agent from the Entity Store.
 */
export const EntityAnalyticsAiSecurityPage = () => {
  const spaceId = useSpaceId();
  const inventory = useAgentInventory();
  const approved = useApprovedLists();
  const { rows, isLoading, isError, storeInstalled, storeHasAgents, storeOnlyCount } = inventory;
  const { openAiAgentFlyout, openAiAgentSessionFlyout } = useFlyoutApi();
  const watchlistLookup = useWatchlistLookup();
  const sourceData = useSourceData();
  const sourcesMissingData = [...(sourceData.data?.values() ?? [])].some((sending) => !sending);
  const { application } = useKibana().services;
  const sessionsSettingUrl = application.getUrlForApp('management', {
    path: '/kibana/settings?query=AI agent sessions',
  });
  const sessionsEnabled = useSessionsEnabled();
  const statsState = inventory.sessionsState;
  const agentsById = useMemo(() => new Map(rows.map((row) => [row.entityId, row])), [rows]);
  const sessionRecords = useSessionRecords();
  const sessionAlerts = useSessionAlerts();
  const listState = getSessionsState({
    enabled: sessionsEnabled,
    isLoading: sessionRecords.isLoading,
    isError: sessionRecords.isError,
    missing: sessionRecords.data?.missing,
  });
  const sessionRows = useMemo(
    () => buildSessionList(sessionRecords.data?.data ?? [], sessionAlerts.data ?? []),
    [sessionRecords.data, sessionAlerts.data]
  );
  const unsanctionedWatchlistId = getUnsanctionedAiAgentsWatchlistSavedObjectId(
    spaceId ?? 'default'
  );

  const [activeTile, setActiveTile] = useState<AiAgentTileId | null>(null);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<PageTab>('agents');
  const [activeDetection, setActiveDetection] = useState<string | null>(null);
  const detections = useDetections(rows, inventory.detectionCounts);

  const unsanctionedDescription = useUnsanctionedSourcesDescription(unsanctionedWatchlistId);
  const tileDescriptions = useMemo(
    () => ({ unsanctioned: unsanctionedDescription }),
    [unsanctionedDescription]
  );
  const tileContext = useMemo(
    (): TileContext => ({ unsanctionedWatchlistId, approvedLists: approved.lists }),
    [unsanctionedWatchlistId, approved.lists]
  );
  // The tools and account domains the summaries show, for the switches.
  const toolsSeen = useMemo(
    () => [...new Set(rows.map(({ agentName }) => agentName))].sort(),
    [rows]
  );
  const domainsSeen = useMemo(
    () =>
      [
        ...new Set(rows.flatMap(({ accountEmails }) => getEmailDomain(accountEmails[0]) ?? [])),
      ].sort(),
    [rows]
  );
  const shownRows = useMemo(() => {
    const tileRows = activeTile
      ? rows.filter((row) => matchesTile(activeTile, row, tileContext))
      : rows;
    const detectionRowIds = activeDetection
      ? new Set(detections.strip.find(({ rule }) => rule === activeDetection)?.rowIds)
      : undefined;
    const detectionRows = detectionRowIds
      ? tileRows.filter(({ entityId }) => detectionRowIds.has(entityId))
      : tileRows;
    return filterBySearch(detectionRows, search, watchlistLookup);
  }, [rows, activeTile, activeDetection, detections.strip, tileContext, search, watchlistLookup]);
  const hasUnsanctionedRows = useMemo(
    () => rows.some((row) => isUnsanctioned(row, unsanctionedWatchlistId)),
    [rows, unsanctionedWatchlistId]
  );

  const onToggleTile = useCallback(
    (tileId: AiAgentTileId) => setActiveTile((current) => (current === tileId ? null : tileId)),
    []
  );
  const onToggleDetection = useCallback(
    (rule: string) => setActiveDetection((current) => (current === rule ? null : rule)),
    []
  );

  const onOpenAgent = useCallback(
    (row: AgentInventoryRow) =>
      openAiAgentFlyout({
        entityId: row.entityId,
        entityName: getAgentTitle(row, row.hostName, row.accounts[0]?.person?.name),
        scopeId: AI_SECURITY_SCOPE_ID,
      }),
    [openAiAgentFlyout]
  );

  // A session opens in its agent's flyout, focused, and one with no agent opens on its own.
  const onOpenSession = useCallback(
    ({ session }: SessionListRow) =>
      session.agentId
        ? openAiAgentFlyout({
            entityId: session.agentId,
            entityName: getAgentDisplayName(session.agentName),
            scopeId: AI_SECURITY_SCOPE_ID,
            sessionId: session.id,
          })
        : openAiAgentSessionFlyout({
            sessionId: session.id,
            entityName: getAgentDisplayName(session.agentName),
            scopeId: AI_SECURITY_SCOPE_ID,
          }),
    [openAiAgentFlyout, openAiAgentSessionFlyout]
  );

  return (
    <SecuritySolutionPageWrapper data-test-subj={AI_SECURITY_PAGE_TEST_ID}>
      <HeaderPage
        title={PAGE_TITLE}
        subtitle={[PAGE_DESCRIPTION]}
        badgeOptions={{ beta: true, text: POC_BADGE }}
        backOptions={{ pageId: SecurityPageName.entityAnalyticsHomePage, text: ENTITY_ANALYTICS }}
        rightSideItems={[<HuntAiAgentsButton key="huntWithAi" />]}
      />
      <EuiTabs data-test-subj="aiSecurityTabs">
        <EuiTab
          isSelected={tab === 'agents'}
          onClick={() => setTab('agents')}
          append={
            isLoading || isError ? undefined : (
              <EuiNotificationBadge color="subdued">{rows.length}</EuiNotificationBadge>
            )
          }
          data-test-subj="aiSecurityTab-agents"
        >
          {TAB_AGENTS}
        </EuiTab>
        <EuiTab
          isSelected={tab === 'sessions'}
          onClick={() => setTab('sessions')}
          append={
            listState === 'ready' ? (
              <EuiNotificationBadge color="subdued">{sessionRows.length}</EuiNotificationBadge>
            ) : undefined
          }
          data-test-subj="aiSecurityTab-sessions"
        >
          {TAB_SESSIONS}
        </EuiTab>
      </EuiTabs>
      <EuiSpacer size="m" />
      {tab === 'sessions' ? (
        isError || listState === 'error' ? (
          <KbnDangerCallout announceOnMount title={SESSIONS_LOAD_ERROR}>
            <p>{SESSIONS_ERROR_BODY}</p>
          </KbnDangerCallout>
        ) : listState === 'off' ? (
          <>
            <EuiEmptyPrompt
              iconType="sparkles"
              title={<h2>{SESSIONS_OFF_TITLE}</h2>}
              body={<p>{SESSIONS_OFF_BODY}</p>}
              actions={
                <EuiButton href={sessionsSettingUrl} data-test-subj="aiSecurityOpenSessionsSetting">
                  {OPEN_SESSIONS_SETTING}
                </EuiButton>
              }
              data-test-subj="aiSecuritySessionsOff"
            />
            <EuiSpacer size="l" />
            <IntegrationCards sendingData={sourceData.data ?? new Map()} />
          </>
        ) : listState === 'missing' ? (
          <EuiEmptyPrompt
            iconType="sparkles"
            title={<h2>{SESSIONS_MISSING_TITLE}</h2>}
            body={<p>{SESSIONS_MISSING_BODY}</p>}
            data-test-subj="aiSecuritySessionsMissing"
          />
        ) : listState === 'ready' && sessionRows.length === 0 ? (
          <EuiEmptyPrompt
            iconType="sparkles"
            title={<h2>{SESSIONS_EMPTY_TITLE}</h2>}
            body={<p>{SESSIONS_EMPTY_BODY}</p>}
            data-test-subj="aiSecuritySessionsEmpty"
          />
        ) : (
          <EuiPanel hasBorder>
            <EuiText size="s" color="subdued" data-test-subj="aiSecuritySessionsDescription">
              {SESSIONS_DESCRIPTION}
            </EuiText>
            <EuiText size="xs" color="subdued" data-test-subj="aiSecuritySessionsShown">
              {SESSIONS_SHOWN(
                sessionRows.filter(({ session }) => !isLaunch(session)).length,
                sessionRows.filter(({ session }) => isLaunch(session)).length,
                sessionRows.filter(({ detection }) => !!detection).length
              )}
            </EuiText>
            <EuiSpacer size="s" />
            <SessionsTable
              rows={sessionRows}
              agentsById={agentsById}
              loading={listState === 'loading'}
              onOpenSession={onOpenSession}
            />
          </EuiPanel>
        )
      ) : isError ? (
        <KbnDangerCallout announceOnMount title={LOAD_ERROR} />
      ) : !isLoading && rows.length === 0 ? (
        <>
          {statsState === 'off' || statsState === 'missing' ? (
            <EuiEmptyPrompt
              iconType="sparkles"
              title={<h2>{statsState === 'off' ? SESSIONS_OFF_TITLE : SESSIONS_MISSING_TITLE}</h2>}
              body={<p>{statsState === 'off' ? SESSIONS_OFF_BODY : SESSIONS_MISSING_BODY}</p>}
              actions={
                statsState === 'off' ? (
                  <EuiButton
                    href={sessionsSettingUrl}
                    data-test-subj="aiSecurityOpenSessionsSetting"
                  >
                    {OPEN_SESSIONS_SETTING}
                  </EuiButton>
                ) : undefined
              }
              data-test-subj="aiSecurityAgentsSessionsState"
            />
          ) : (
            <EuiEmptyPrompt
              iconType="sparkles"
              title={<h2>{AGENTS_EMPTY_TITLE}</h2>}
              body={<p>{AGENTS_EMPTY_BODY}</p>}
              data-test-subj="aiSecurityAgentsEmpty"
            />
          )}
          <EuiSpacer size="l" />
          <IntegrationCards sendingData={sourceData.data ?? new Map()} />
        </>
      ) : (
        <>
          <EuiTitle size="xs">
            <h4>{TILES_TITLE}</h4>
          </EuiTitle>
          <EuiSpacer size="s" />
          <AiAgentTiles
            tileIds={
              storeHasAgents
                ? undefined
                : approved.lists
                ? [...STORE_FREE_TILES, 'unsanctioned']
                : STORE_FREE_TILES
            }
            rows={rows}
            isLoading={isLoading}
            context={tileContext}
            activeTile={activeTile}
            onToggleTile={onToggleTile}
            descriptions={tileDescriptions}
          />
          <EuiSpacer size="l" />
          <DetectionsStrip
            detections={detections.strip}
            activeRule={activeDetection}
            onToggleRule={onToggleDetection}
          />
          {detections.strip.length > 0 && <EuiSpacer size="l" />}
          {sourcesMissingData && sourceData.data && (
            <>
              <IntegrationCards sendingData={sourceData.data} />
              <EuiSpacer size="l" />
            </>
          )}
          {!storeInstalled && !isLoading && (
            <>
              <EuiText size="xs" color="subdued" data-test-subj="aiSecurityStoreAdds">
                {STORE_ADDS_LINE}
              </EuiText>
              <EuiSpacer size="m" />
            </>
          )}
          <ApprovedToolsControl
            lists={approved.lists}
            toolsSeen={toolsSeen}
            domainsSeen={domainsSeen}
            isLoading={approved.isLoading}
            isSettingUp={approved.setUp.isLoading}
            onSetUp={() => approved.setUp.mutate()}
            isTurningOn={approved.turnOn.isLoading}
            onTurnOn={() => approved.turnOn.mutate()}
            onToggleTool={(value, isApproved) =>
              approved.setTool.mutate({ value, approved: isApproved })
            }
            onToggleDomain={(value, isApproved) =>
              approved.setDomain.mutate({ value, approved: isApproved })
            }
          />
          <EuiSpacer size="m" />
          {storeHasAgents && !approved.lists && !isLoading && (
            <UnsanctionedSetupCallout
              watchlistId={unsanctionedWatchlistId}
              hasMemberRows={hasUnsanctionedRows}
            />
          )}
          {inventory.alertsUnavailable && (
            <>
              <KbnWarningCallout announceOnMount size="s" title={ALERTS_UNAVAILABLE} />
              <EuiSpacer size="s" />
            </>
          )}
          <EuiPanel hasBorder>
            <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
              <EuiFlexItem>
                <EuiFieldSearch
                  fullWidth
                  incremental
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={SEARCH_PLACEHOLDER}
                  aria-label={SEARCH_PLACEHOLDER}
                  data-test-subj="aiSecuritySearch"
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued" data-test-subj="aiSecurityAgentsShown">
                  {AGENTS_SHOWN(shownRows.length, rows.length)}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="m" />
            <AiAgentsTable
              rows={shownRows}
              topDetections={detections.topByRow}
              loading={isLoading}
              alertsUnavailable={inventory.alertsUnavailable}
              sessionsState={statsState}
              storeInstalled={storeInstalled}
              storeHasAgents={storeHasAgents}
              approvedLists={approved.lists}
              unsanctionedWatchlistId={unsanctionedWatchlistId}
              onOpenAgent={onOpenAgent}
            />
            {storeInstalled && storeOnlyCount > 0 && (
              <>
                <EuiSpacer size="s" />
                <EuiText size="xs" color="subdued" data-test-subj="aiSecurityStoreOnlyAgents">
                  {STORE_ONLY_AGENTS(storeOnlyCount)}
                </EuiText>
              </>
            )}
          </EuiPanel>
        </>
      )}
      <SpyRoute pageName={SecurityPageName.entityAnalyticsAiSecurity} />
    </SecuritySolutionPageWrapper>
  );
};
