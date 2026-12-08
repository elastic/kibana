/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiEmptyPrompt,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
} from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { INVENTORY_PARTIAL } from '../components/ai_security/hooks/inventory_translations';
import { useStoreHosts } from '../components/ai_security/hooks/use_store_hosts';
import { usePageUrlState } from '../components/ai_security/hooks/use_page_url_state';
import {
  scopeSessionRows,
  type ActivityScope,
} from '../components/ai_security/activity/activity_scope';
import { ActivityToolbar } from '../components/ai_security/activity/activity_toolbar';
import { useInventoryData } from '../components/ai_security/hooks/use_inventory_data';
import { InventoryHeader } from '../components/ai_security/components/inventory_header';
import type { Lead } from '../components/ai_security/inventory/where_to_investigate';
import type { SessionRecord } from '../components/ai_security/sessions/session_records';
import type { SessionListRow } from '../components/ai_security/sessions/build_session_list';
import { SecurityPageName } from '../../app/types';
import { SecuritySolutionPageWrapper } from '../../common/components/page_wrapper';
import { HeaderPage } from '../../common/components/header_page';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { useFlyoutApi } from '../../flyout_v2/use_flyout_api';
import { SourcesTab } from '../components/ai_security/sources/sources_tab';
import { PoliciesTab } from '../components/ai_security/policies/policies_tab';
import { WhereToInvestigate } from '../components/ai_security/inventory/where_to_investigate_panel';
import { PolicyFindingFlyout } from '../components/ai_security/policies/finding_flyout';
import type { PolicyFinding } from '../../../common/entity_analytics/ai_security/policies/policy_types';
import { TAB_POLICIES } from '../components/ai_security/policies/tab_label';
import { TAB_SOURCES } from '../components/ai_security/sources/tab_label';
import {
  AiAgentsTable,
  getAgentFlyoutTitle,
  getGroupLabel,
} from '../components/ai_security/components/ai_agents_table';
import { IntegrationCards } from '../components/ai_security/components/integration_cards';
import { HuntAiAgentsButton } from '../components/ai_security/components/hunt_ai_agents_button';
import { SessionsTable } from '../components/ai_security/sessions/sessions_table';
import type { SessionKind } from '../../../common/entity_analytics/ai_security/sessions/session_summary';
import { AI_SECURITY_SCOPE_ID } from '../components/ai_security/constants';
import type { AgentGroupRow } from '../components/ai_security/types';
import { getAgentDisplayName } from '../components/ai_security/utils';
import { getKindCounts } from '../components/ai_security/sessions/agent_groups';
import {
  AGENTS_EMPTY_BODY,
  AGENTS_EMPTY_TITLE,
  ALERTS_UNAVAILABLE,
  LOAD_ERROR,
  STORE_ADDS_LINE,
  PAGE_DESCRIPTION,
  PAGE_TITLE,
  POC_BADGE,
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
} from '../components/ai_security/translations';

export const AI_SECURITY_PAGE_TEST_ID = 'entityAnalyticsAiSecurityPage';

/** Sessions of each kind, in one pass. */
const countByKind = (kinds: readonly SessionKind[]): Partial<Record<SessionKind, number>> =>
  kinds.reduce<Partial<Record<SessionKind, number>>>(
    (counts, kind) => ({ ...counts, [kind]: (counts[kind] ?? 0) + 1 }),
    {}
  );

/**
 * Activity for the leads on the opening screen: the sessions behind them, so the list shows what the leads are
 * about and nothing else. A lead that no session holds is left out, and with none there is nothing to narrow to.
 */
const getLeadActivityScope = (
  leads: readonly Lead[],
  sessionForFinding: (finding: PolicyFinding) => { sessionId: string } | undefined
): ActivityScope => {
  const sessionIds = [
    ...new Set(
      leads.flatMap(({ target }) => {
        const id =
          target.kind === 'session'
            ? target.row.session.id
            : sessionForFinding(target.finding)?.sessionId;
        return id ? [id] : [];
      })
    ),
  ];
  return sessionIds.length > 0 ? { sessionIds } : { withEvidence: true };
};

export const EntityAnalyticsAiSecurityPage = () => {
  const { tab, scope, sort, openTab, setScope, setSort } = usePageUrlState();
  const [openFinding, setOpenFinding] = useState<PolicyFinding | undefined>();
  const { openAiAgentSessionFlyout, openAiAssetFlyout, openHostFlyout } = useFlyoutApi();
  const {
    inventory,
    approved,
    rows,
    countedRows,
    mockCount,
    includeMock,
    setIncludeMock,
    linkFilter,
    setLinkFilter,
    sourceFilter,
    setSourceFilter,
    ruleFilter,
    setRuleFilter,
    sourceSending,
    sourceData,
    sourcesMissingData,
    statsState,
    groupsByKey,
    sessionAlerts,
    policyFindings,
    sessionForFinding,
    partial,
    listState,
    allSessionRows,
    accountRows,
    findingCounts,
    search,
    setSearch,
    detections,
    ruleOptions,
    sourceOptions,
    shownRows,
    leads,
    leadsLoading,
    isLoading,
    isError,
    storeInstalled,
  } = useInventoryData(tab === 'sessions');

  const sessionRows = useMemo(
    () => scopeSessionRows(allSessionRows, scope, findingCounts.bySession),
    [allSessionRows, scope, findingCounts.bySession]
  );
  const machines = useMemo(
    () =>
      [
        ...new Map(
          allSessionRows.flatMap(({ session }) =>
            session.hostId || session.hostName
              ? [
                  [
                    session.hostId ?? session.hostName ?? '',
                    session.hostName ?? session.hostId ?? '',
                  ] as const,
                ]
              : []
          )
        ),
      ]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [allSessionRows]
  );
  const storeHosts = useStoreHosts(
    useMemo(() => sessionRows.flatMap(({ session }) => session.hostId ?? []), [sessionRows]),
    storeInstalled
  );
  const onOpenHost = useCallback(
    (session: SessionRecord) => {
      // The same record the session flyout's header opens a machine with.
      openHostFlyout({
        hostName: session.hostName ?? session.hostId ?? '',
        hit: buildDataTableRecord({
          _id: session.id,
          _index: '',
          _source: { host: { id: session.hostId, name: session.hostName } },
        }),
        scopeId: AI_SECURITY_SCOPE_ID,
      });
    },
    [openHostFlyout]
  );
  const scopedAsset = scope.assetKey ? groupsByKey.get(scope.assetKey) : undefined;

  const onOpenGroup = useCallback(
    (row: AgentGroupRow) => {
      const asset = openAiAssetFlyout({
        row,
        title: getAgentFlyoutTitle(row),
        storeInstalled,
        alertsUnavailable: inventory.alertsUnavailable || policyFindings.isError,
        alerts: sessionAlerts.data ?? [],
        findings: policyFindings.data?.findings ?? [],
        onViewActivity: () => {
          asset.close();
          openTab('sessions', { assetKey: row.key });
        },
      });
    },
    [
      openAiAssetFlyout,
      sessionAlerts.data,
      policyFindings.data,
      inventory.alertsUnavailable,
      policyFindings.isError,
      storeInstalled,
      openTab,
    ]
  );

  // A session opens on its own. Nothing about it needs a grouping, an agent or the store.
  const onOpenSession = useCallback(
    ({ session }: SessionListRow) => {
      openAiAgentSessionFlyout({
        sessionId: session.id,
        entityName: getAgentDisplayName(session.agentName),
        scopeId: AI_SECURITY_SCOPE_ID,
      });
    },
    [openAiAgentSessionFlyout]
  );

  // A lead opens the session on the step its alert is on.
  const onOpenSessionOnAlert = useCallback(
    ({ session, detection }: SessionListRow) => {
      openAiAgentSessionFlyout({
        sessionId: session.id,
        entityName: getAgentDisplayName(session.agentName),
        scopeId: AI_SECURITY_SCOPE_ID,
        alertId: detection?.alertId,
        initialAlert: sessionAlerts.data?.find((alert) => alert.id === detection?.alertId),
      });
    },
    [openAiAgentSessionFlyout, sessionAlerts.data]
  );

  // A policy finding opens the session on its action. An Elastic Defend launch with no vendor session has no
  // conversation to open, so it opens as endpoint activity with the finding's own view.
  const onOpenFinding = useCallback(
    (finding: PolicyFinding) => {
      const record = sessionForFinding(finding);
      if (record) {
        openAiAgentSessionFlyout({
          sessionId: record.sessionId,
          entityName: getAgentDisplayName(record.toolName),
          scopeId: AI_SECURITY_SCOPE_ID,
          actionKey: finding.actionKey,
          initialFinding: finding,
        });
      } else {
        setOpenFinding(finding);
      }
    },
    [sessionForFinding, openAiAgentSessionFlyout]
  );

  const onOpenLead = useCallback(
    ({ target }: Lead) =>
      target.kind === 'finding' ? onOpenFinding(target.finding) : onOpenSessionOnAlert(target.row),
    [onOpenFinding, onOpenSessionOnAlert]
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
          onClick={() => openTab('agents')}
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
          onClick={() => openTab('sessions')}
          data-test-subj="aiSecurityTab-sessions"
        >
          {TAB_SESSIONS}
        </EuiTab>
        <EuiTab
          isSelected={tab === 'policies'}
          onClick={() => openTab('policies')}
          data-test-subj="aiSecurityTab-policies"
        >
          {TAB_POLICIES}
        </EuiTab>
        <EuiTab
          isSelected={tab === 'sources'}
          onClick={() => openTab('sources')}
          data-test-subj="aiSecurityTab-sources"
        >
          {TAB_SOURCES}
        </EuiTab>
      </EuiTabs>
      <EuiSpacer size="m" />
      {tab === 'agents' && partial && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={INVENTORY_PARTIAL}
            data-test-subj="aiSecurityInventoryPartial"
          />
          <EuiSpacer size="s" />
        </>
      )}
      {tab === 'sources' ? (
        <SourcesTab />
      ) : tab === 'policies' ? (
        <PoliciesTab />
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
                sessionRows.filter(
                  ({ detection, session }) => !!detection || findingCounts.bySession.has(session.id)
                ).length
              )}
            </EuiText>
            <EuiSpacer size="m" />
            <ActivityToolbar
              scope={scope}
              machines={machines}
              assetLabel={
                scopedAsset
                  ? `${getAgentDisplayName(scopedAsset.toolName)} ${getGroupLabel(scopedAsset)}`
                  : undefined
              }
              shown={sessionRows.length}
              total={allSessionRows.length}
              onScope={setScope}
            />
            <EuiSpacer size="s" />
            <SessionsTable
              rows={sessionRows}
              groupsByKey={groupsByKey}
              loading={listState === 'loading'}
              findingsBySession={findingCounts.bySession}
              onOpenSession={onOpenSession}
              sort={sort}
              onSort={setSort}
              storeHostIds={storeHosts}
              onOpenHost={onOpenHost}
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
          <WhereToInvestigate
            leads={leads}
            loading={leadsLoading}
            onOpen={onOpenLead}
            onViewActivity={() =>
              openTab('sessions', getLeadActivityScope(leads, sessionForFinding))
            }
          />
          <EuiSpacer size="m" />
          {sourcesMissingData && sourceData.data && (
            <>
              <IntegrationCards sendingData={sourceSending} />
              <EuiSpacer size="l" />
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
            <InventoryHeader
              count={countedRows.length}
              storeInstalled={storeInstalled}
              storeNote={isLoading ? undefined : STORE_ADDS_LINE}
              linked={accountRows.filter(({ person }) => !!person).length}
              unlinked={accountRows.filter(({ person }) => !person).length}
              linkFilter={linkFilter}
              onLinkFilter={setLinkFilter}
              search={search}
              onSearch={setSearch}
              sourceOptions={sourceOptions}
              source={sourceFilter}
              onSource={setSourceFilter}
              ruleOptions={ruleOptions}
              rule={ruleFilter}
              onRule={setRuleFilter}
              mockCount={mockCount}
              includeMock={includeMock}
              onIncludeMock={setIncludeMock}
            />
            <EuiSpacer size="m" />
            <AiAgentsTable
              rows={shownRows}
              topDetections={detections.topByRow}
              topAlerts={inventory.topAlerts}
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
