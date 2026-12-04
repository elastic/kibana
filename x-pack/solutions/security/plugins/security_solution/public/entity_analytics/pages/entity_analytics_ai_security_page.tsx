/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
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
import { useFlyoutApi } from '../../flyout_v2/use_flyout_api';
import { useApprovedLists, usePolicyFindings } from '../components/ai_security/hooks/use_policies';
import { SourcesTab } from '../components/ai_security/sources/sources_tab';
import { PoliciesTab } from '../components/ai_security/policies/policies_tab';
import { NeedsReviewPanel } from '../components/ai_security/inventory/needs_review_panel';
import {
  buildNeedsReview,
  type NeedsReviewItem,
} from '../components/ai_security/inventory/needs_review';
import {
  ASSET_KIND_PLURAL,
  countByAssetKind,
} from '../components/ai_security/inventory/asset_kind';
import { PolicyFindingFlyout } from '../components/ai_security/policies/finding_flyout';
import type { PolicyFinding } from '../../../common/entity_analytics/ai_security/policies/policy_types';
import { TAB_POLICIES } from '../components/ai_security/policies/tab_label';
import { TAB_SOURCES } from '../components/ai_security/sources/tab_label';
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
import {
  usePolicyFocusRequests,
  type PolicyFocus,
} from '../components/ai_security/policies/policy_focus';
import { getSessionsState } from '../components/ai_security/sessions/sessions_state';
import {
  countPolicyFindings,
  findSessionOfFinding,
} from '../components/ai_security/sessions/policy_finding_counts';
import { SessionsTable } from '../components/ai_security/sessions/sessions_table';
import { useSessionAlerts } from '../components/ai_security/sessions/use_session_alerts';
import {
  buildSessionList,
  type SessionListRow,
} from '../components/ai_security/sessions/build_session_list';
import {
  useSessionRecords,
  useSessionsStored,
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
  ASSETS_SHOWN,
  LOAD_ERROR,
  STORE_ADDS_LINE,
  SHOWING_SESSIONS_OF,
  CLEAR_GROUP_FILTER,
  PAGE_DESCRIPTION,
  PAGE_TITLE,
  POC_BADGE,
  SEARCH_PLACEHOLDER,
  SESSIONS_DESCRIPTION,
  SESSIONS_EMPTY_BODY,
  SESSIONS_ERROR_BODY,
  SESSIONS_MISSING_BODY,
  SESSIONS_MISSING_TITLE,
  SESSIONS_EMPTY_TITLE,
  SESSIONS_LOAD_ERROR,
  SESSIONS_SHOWN_BY_KIND,
  SESSION_KIND_COUNT,
  TAB_AGENTS,
  TAB_SESSIONS,
  LINKED_ACCOUNTS,
  MOCK_SWITCH,
  SHOW_UNLINKED,
  TILES_TITLE,
  WINDOW_LINE,
} from '../components/ai_security/translations';

export const AI_SECURITY_PAGE_TEST_ID = 'entityAnalyticsAiSecurityPage';

type PageTab = 'sessions' | 'agents' | 'policies' | 'sources';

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
  const { rows: allRows, isLoading, isError, storeInstalled } = inventory;
  // Mock rows stay in the list and sort after the real ones. They count in the headline numbers only when asked.
  const [includeMock, setIncludeMock] = useState(false);
  const [onlyUnlinked, setOnlyUnlinked] = useState(false);
  const mockCount = useMemo(() => allRows.filter(({ mockOnly }) => mockOnly).length, [allRows]);
  const rows = useMemo(
    () => [...allRows].sort((a, b) => Number(!!a.mockOnly) - Number(!!b.mockOnly)),
    [allRows]
  );
  const countedRows = useMemo(
    () => (includeMock ? rows : rows.filter(({ mockOnly }) => !mockOnly)),
    [rows, includeMock]
  );
  const policyFindings = usePolicyFindings();
  const { openAiAgentSessionFlyout } = useFlyoutApi();
  const sourceData = useSourceData();
  const sourceSending = useMemo(
    () => new Map([...(sourceData.data ?? [])].map(([source, { events }]) => [source, events > 0])),
    [sourceData.data]
  );
  const sourcesMissingData = [...(sourceData.data?.values() ?? [])].some(
    ({ events }) => events === 0
  );
  const sessionsStored = useSessionsStored();
  const statsState = inventory.sessionsState;
  const groupsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  const sessionRecords = useSessionRecords();
  const sessionAlerts = useSessionAlerts();
  const listState = getSessionsState({
    isLoading: sessionRecords.isLoading,
    isError: sessionRecords.isError,
    missing: sessionRecords.data?.missing,
  });
  // The job only exists with the stored mode on. A direct read never waits for it.
  useStartSessionJob({ enabled: sessionsStored, missing: listState === 'missing' });
  const allSessionRows = useMemo(
    () => buildSessionList(sessionRecords.data?.data ?? [], sessionAlerts.data ?? []),
    [sessionRecords.data, sessionAlerts.data]
  );

  const accountRows = useMemo(
    () => countedRows.filter(({ kind }) => kind === 'account'),
    [countedRows]
  );
  const findingCounts = useMemo(
    () => countPolicyFindings(policyFindings.data?.findings ?? [], sessionRecords.data?.data ?? []),
    [policyFindings.data, sessionRecords.data]
  );
  const needsReview = useMemo(
    () =>
      buildNeedsReview({
        findings: policyFindings.data?.findings ?? [],
        sessions: allSessionRows,
        includeMock,
      }),
    [policyFindings.data, allSessionRows, includeMock]
  );
  const [activeTile, setActiveTile] = useState<AiAgentTileId | null>(null);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<PageTab>('agents');
  const [openFinding, setOpenFinding] = useState<PolicyFinding | undefined>();
  const [activeDetection, setActiveDetection] = useState<string | null>(null);
  // A grouping whose sessions the Sessions tab shows. Set by opening a row of the Agents tab.
  const [sessionGroup, setSessionGroup] = useState<AgentGroupRow | null>(null);
  const detections = useDetections(countedRows, inventory.detectionCounts);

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
  const shownRows = useMemo(() => {
    const linkedRows = onlyUnlinked
      ? rows.filter((row) => row.kind === 'account' && !row.person)
      : rows;
    const tileRows = activeTile
      ? linkedRows.filter((row) => matchesTile(activeTile, row, tileContext))
      : linkedRows;
    const detectionRowIds = activeDetection
      ? new Set(detections.strip.find(({ rule }) => rule === activeDetection)?.rowIds)
      : undefined;
    const detectionRows = detectionRowIds
      ? tileRows.filter(({ key }) => detectionRowIds.has(key))
      : tileRows;
    return filterBySearch(detectionRows, search);
  }, [rows, activeTile, activeDetection, detections.strip, tileContext, search, onlyUnlinked]);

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

  // The session flyout open from this page, closed when its policy link takes the person to the Policies tab.
  const sessionFlyout = useRef<{ close: () => void } | undefined>();
  const [policyFocus, setPolicyFocus] = useState<PolicyFocus | undefined>();
  usePolicyFocusRequests(
    useCallback((focus: PolicyFocus) => {
      sessionFlyout.current?.close();
      setPolicyFocus(focus);
      setTab('policies');
    }, [])
  );

  // A session opens on its own. Nothing about it needs a grouping, an agent or the store.
  const onOpenSession = useCallback(
    ({ session, detection }: SessionListRow) => {
      sessionFlyout.current = openAiAgentSessionFlyout({
        sessionId: session.id,
        entityName: getAgentDisplayName(session.agentName),
        scopeId: AI_SECURITY_SCOPE_ID,
        // A row that has an alert opens on the action the alert fired on.
        alertId: detection?.alertId,
      });
    },
    [openAiAgentSessionFlyout]
  );

  // A policy finding opens the session on its action. An Elastic Defend launch with no vendor session has no
  // conversation to open, so it opens as endpoint activity with the finding's own view.
  const onOpenFinding = useCallback(
    (finding: PolicyFinding) => {
      const record = findSessionOfFinding(finding, sessionRecords.data?.data ?? []);
      if (record) {
        sessionFlyout.current = openAiAgentSessionFlyout({
          sessionId: record.id,
          entityName: getAgentDisplayName(record.agentName),
          scopeId: AI_SECURITY_SCOPE_ID,
          actionKey: finding.actionKey,
        });
      } else {
        setOpenFinding(finding);
      }
    },
    [sessionRecords.data, openAiAgentSessionFlyout]
  );

  const onOpenNeedsReview = useCallback(
    (item: NeedsReviewItem) =>
      item.kind === 'finding' ? onOpenFinding(item.finding) : onOpenSession(item.row),
    [onOpenFinding, onOpenSession]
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
              <EuiNotificationBadge color="subdued">{countedRows.length}</EuiNotificationBadge>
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
        <EuiTab
          isSelected={tab === 'policies'}
          onClick={() => setTab('policies')}
          data-test-subj="aiSecurityTab-policies"
        >
          {TAB_POLICIES}
        </EuiTab>
        <EuiTab
          isSelected={tab === 'sources'}
          onClick={() => setTab('sources')}
          data-test-subj="aiSecurityTab-sources"
        >
          {TAB_SOURCES}
        </EuiTab>
      </EuiTabs>
      <EuiSpacer size="m" />
      {tab === 'sources' ? (
        <SourcesTab />
      ) : tab === 'policies' ? (
        <PoliciesTab onOpenFinding={onOpenFinding} focus={policyFocus} />
      ) : tab === 'sessions' ? (
        isError || listState === 'error' ? (
          <KbnDangerCallout announceOnMount title={SESSIONS_LOAD_ERROR}>
            <p>{SESSIONS_ERROR_BODY}</p>
          </KbnDangerCallout>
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
              findingsBySession={findingCounts.bySession}
              onOpenFinding={onOpenFinding}
              onOpenSession={onOpenSession}
            />
          </EuiPanel>
        )
      ) : isError ? (
        <KbnDangerCallout announceOnMount title={LOAD_ERROR} />
      ) : !isLoading && rows.length === 0 ? (
        <>
          {statsState === 'missing' ? (
            <EuiEmptyPrompt
              iconType="sparkles"
              title={<h2>{SESSIONS_MISSING_TITLE}</h2>}
              body={<p>{SESSIONS_MISSING_BODY}</p>}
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
          <IntegrationCards sendingData={sourceSending} />
        </>
      ) : (
        <>
          <NeedsReviewPanel items={needsReview} onOpen={onOpenNeedsReview} />
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive wrap>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued" data-test-subj="aiSecurityKindCounts">
                {[
                  `${countedRows.length} assets`,
                  ...countByAssetKind(countedRows).map(({ kind, count }) =>
                    ASSET_KIND_PLURAL(kind, count)
                  ),
                ].join(' · ')}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {WINDOW_LINE}
              </EuiText>
            </EuiFlexItem>
            {mockCount > 0 && (
              <EuiFlexItem grow={false}>
                <EuiSwitch
                  compressed
                  label={MOCK_SWITCH(mockCount)}
                  checked={includeMock}
                  onChange={(event) => setIncludeMock(event.target.checked)}
                  data-test-subj="aiSecurityMockSwitch"
                />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
          {storeInstalled && (
            <EuiText size="xs" color="subdued" data-test-subj="aiSecurityLinkedAccounts">
              {LINKED_ACCOUNTS(
                accountRows.filter(({ person }) => !!person).length,
                accountRows.filter(({ person }) => !person).length
              )}{' '}
              <EuiLink
                onClick={() => setOnlyUnlinked((current) => !current)}
                data-test-subj="aiSecurityShowUnlinked"
              >
                {SHOW_UNLINKED}
              </EuiLink>
            </EuiText>
          )}
          <EuiSpacer size="m" />
          <EuiTitle size="xs">
            <h4>{TILES_TITLE}</h4>
          </EuiTitle>
          <EuiSpacer size="s" />
          <AiAgentTiles
            tileIds={approved.lists ? [...STORE_FREE_TILES, 'unsanctioned'] : STORE_FREE_TILES}
            rows={countedRows}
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
              <IntegrationCards sendingData={sourceSending} />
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
                  {ASSETS_SHOWN(
                    shownRows.length,
                    rows.length,
                    shownRows.filter(({ mockOnly }) => mockOnly).length
                  )}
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
              findingsByRow={findingCounts.byGroup}
              onOpenFinding={onOpenFinding}
              onOpenGroup={onOpenGroup}
            />
          </EuiPanel>
        </>
      )}
      {openFinding && (
        <PolicyFindingFlyout finding={openFinding} onClose={() => setOpenFinding(undefined)} />
      )}
      <SpyRoute pageName={SecurityPageName.aiSecurity} />
    </SecuritySolutionPageWrapper>
  );
};
