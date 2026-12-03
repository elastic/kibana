/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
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
import { useFlyoutApi } from '../../flyout_v2/use_flyout_api';
import { useApprovedLists } from '../components/ai_security/hooks/use_approved_lists';
import { ApprovedToolsControl } from '../components/ai_security/components/approved_tools_control';
import { getEmailDomain } from '../../../common/entity_analytics/ai_security/sessions/session_summary';
import { useAgentGroups } from '../components/ai_security/hooks/use_agent_groups';
import { useStartSessionJob } from '../components/ai_security/hooks/use_start_session_job';
import { AiAgentsTable, getGroupLabel } from '../components/ai_security/components/ai_agents_table';
import { AiAgentTiles } from '../components/ai_security/components/ai_agent_tiles';
import { IntegrationCards } from '../components/ai_security/components/integration_cards';
import { useSourceData } from '../components/ai_security/hooks/use_source_data';
import { DetectionsStrip } from '../components/ai_security/components/detections_strip';
import { useDetections } from '../components/ai_security/hooks/use_detections';
import { HuntAiAgentsButton } from '../components/ai_security/components/hunt_ai_agents_button';
import {
  filterBySearch,
  matchesTile,
  type AiAgentTileId,
  type TileContext,
} from '../components/ai_security/components/agent_filters';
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
import type { SessionKind } from '../../../common/entity_analytics/ai_security/sessions/session_summary';
import { AI_SECURITY_SCOPE_ID } from '../components/ai_security/constants';
import type { AgentGroupRow } from '../components/ai_security/types';
import { getAgentDisplayName } from '../components/ai_security/utils';
import { getKindCounts, getSessionGroup } from '../components/ai_security/sessions/agent_groups';
import {
  AGENTS_EMPTY_BODY,
  AGENTS_EMPTY_TITLE,
  ALERTS_UNAVAILABLE,
  AGENTS_SHOWN,
  LOAD_ERROR,
  STORE_ADDS_LINE,
  SHOWING_SESSIONS_OF,
  CLEAR_GROUP_FILTER,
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
  SESSIONS_SHOWN_BY_KIND,
  SESSION_KIND_COUNT,
  TAB_AGENTS,
  TAB_SESSIONS,
  TILES_TITLE,
} from '../components/ai_security/translations';

export const AI_SECURITY_PAGE_TEST_ID = 'entityAnalyticsAiSecurityPage';

type PageTab = 'sessions' | 'agents';

const STORE_FREE_TILES: readonly AiAgentTileId[] = ['suspiciousActivity'];

/** Sessions of each kind, in one pass. */
const countByKind = (kinds: readonly SessionKind[]): Partial<Record<SessionKind, number>> =>
  kinds.reduce<Partial<Record<SessionKind, number>>>(
    (counts, kind) => ({ ...counts, [kind]: (counts[kind] ?? 0) + 1 }),
    {}
  );

export const EntityAnalyticsAiSecurityPage = () => {
  const inventory = useAgentGroups();
  const approved = useApprovedLists();
  const { rows, isLoading, isError, storeInstalled } = inventory;
  const { openAiAgentSessionFlyout } = useFlyoutApi();
  const sourceData = useSourceData();
  const sourcesMissingData = [...(sourceData.data?.values() ?? [])].some((sending) => !sending);
  const { application } = useKibana().services;
  const sessionsSettingUrl = application.getUrlForApp('management', {
    path: '/kibana/settings?query=AI agent sessions',
  });
  const sessionsEnabled = useSessionsEnabled();
  const statsState = inventory.sessionsState;
  const groupsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  const sessionRecords = useSessionRecords();
  const sessionAlerts = useSessionAlerts();
  const listState = getSessionsState({
    enabled: sessionsEnabled,
    isLoading: sessionRecords.isLoading,
    isError: sessionRecords.isError,
    missing: sessionRecords.data?.missing,
  });
  useStartSessionJob({ enabled: sessionsEnabled, missing: listState === 'missing' });
  const allSessionRows = useMemo(
    () => buildSessionList(sessionRecords.data?.data ?? [], sessionAlerts.data ?? []),
    [sessionRecords.data, sessionAlerts.data]
  );

  const [activeTile, setActiveTile] = useState<AiAgentTileId | null>(null);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<PageTab>('agents');
  const [activeDetection, setActiveDetection] = useState<string | null>(null);
  // A grouping whose sessions the Sessions tab shows. Set by opening a row of the Agents tab.
  const [sessionGroup, setSessionGroup] = useState<AgentGroupRow | null>(null);
  const detections = useDetections(rows, inventory.detectionCounts);

  const sessionRows = useMemo(
    () =>
      sessionGroup
        ? allSessionRows.filter(({ session }) => getSessionGroup(session)?.key === sessionGroup.key)
        : allSessionRows,
    [allSessionRows, sessionGroup]
  );

  const tileContext = useMemo(
    (): TileContext => ({ approvedLists: approved.lists }),
    [approved.lists]
  );
  // The tools and account domains the sessions show, for the switches.
  const toolsSeen = useMemo(
    () => [...new Set(rows.map(({ toolName }) => toolName))].sort(),
    [rows]
  );
  const domainsSeen = useMemo(
    () =>
      [...new Set(rows.flatMap(({ accountEmail }) => getEmailDomain(accountEmail) ?? []))].sort(),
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
      ? tileRows.filter(({ key }) => detectionRowIds.has(key))
      : tileRows;
    return filterBySearch(detectionRows, search);
  }, [rows, activeTile, activeDetection, detections.strip, tileContext, search]);

  const onToggleTile = useCallback(
    (tileId: AiAgentTileId) => setActiveTile((current) => (current === tileId ? null : tileId)),
    []
  );
  const onToggleDetection = useCallback(
    (rule: string) => setActiveDetection((current) => (current === rule ? null : rule)),
    []
  );

  // A grouping opens its own evidence: its sessions, in the Sessions tab.
  const onOpenGroup = useCallback((row: AgentGroupRow) => {
    setSessionGroup(row);
    setTab('sessions');
  }, []);

  // A session opens on its own. Nothing about it needs a grouping, an agent or the store.
  const onOpenSession = useCallback(
    ({ session }: SessionListRow) =>
      openAiAgentSessionFlyout({
        sessionId: session.id,
        entityName: getAgentDisplayName(session.agentName),
        scopeId: AI_SECURITY_SCOPE_ID,
      }),
    [openAiAgentSessionFlyout]
  );

  return (
    <SecuritySolutionPageWrapper data-test-subj={AI_SECURITY_PAGE_TEST_ID}>
      <HeaderPage
        title={PAGE_TITLE}
        subtitle={[PAGE_DESCRIPTION]}
        badgeOptions={{ beta: true, text: POC_BADGE }}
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
        ) : listState === 'ready' && allSessionRows.length === 0 ? (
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
              {SESSIONS_SHOWN_BY_KIND(
                getKindCounts(countByKind(sessionRows.map(({ session }) => session.kind)))
                  .map(({ kind, count }) => SESSION_KIND_COUNT(kind, count))
                  .join(' \u00b7 '),
                sessionRows.filter(({ detection }) => !!detection).length
              )}
            </EuiText>
            {sessionGroup && (
              <>
                <EuiSpacer size="s" />
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <EuiText size="s" data-test-subj="aiSecuritySessionsOfGroup">
                      {SHOWING_SESSIONS_OF(
                        `${getAgentDisplayName(sessionGroup.toolName)} ${getGroupLabel(
                          sessionGroup
                        )}`
                      )}
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      size="xs"
                      onClick={() => setSessionGroup(null)}
                      data-test-subj="aiSecurityClearGroupFilter"
                    >
                      {CLEAR_GROUP_FILTER}
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </>
            )}
            <EuiSpacer size="s" />
            <SessionsTable
              rows={sessionRows}
              groupsByKey={groupsByKey}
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
            tileIds={approved.lists ? [...STORE_FREE_TILES, 'unsanctioned'] : STORE_FREE_TILES}
            rows={rows}
            isLoading={isLoading}
            context={tileContext}
            activeTile={activeTile}
            onToggleTile={onToggleTile}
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
              storeInstalled={storeInstalled}
              approvedLists={approved.lists}
              onOpenGroup={onOpenGroup}
            />
          </EuiPanel>
        </>
      )}
      <SpyRoute pageName={SecurityPageName.aiSecurity} />
    </SecuritySolutionPageWrapper>
  );
};
