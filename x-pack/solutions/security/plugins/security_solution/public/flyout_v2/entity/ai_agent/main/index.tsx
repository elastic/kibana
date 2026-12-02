/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import {
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiHorizontalRule,
  EuiSkeletonText,
  EuiSpacer,
  EuiTab,
  EuiTabs,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { useAiAgentContext } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agents';
import { useAiAgentSessions } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import {
  getAccountEmail,
  getAgentIdentity,
  getAgentTitle,
} from '../../../../entity_analytics/components/ai_security/utils';
import { useFlyoutApi } from '../../../use_flyout_api';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { EntitySummaryGrid } from '../../shared/components/entity_summary_grid';
import { AiAgentHeader, isUnsanctionedAgent } from './header';
import { Footer } from './footer';
import { AttributionSection } from './components/attribution_section';
import { RiskSummarySection } from './components/risk_summary_section';
import { AlertsSection } from './components/alerts_section';
import { RelatedAgentsSection } from './components/related_agents_section';
import { InstallDetailsSection } from './components/install_details_section';
import { MachinesSection } from './components/machines_section';
import { SummaryWithoutRow } from './components/summary_without_row';
import { AgentSources } from '../../../../entity_analytics/components/ai_security/components/seen_by_cell';
import { AgentActivity } from './components/agent_activity';
import { NotableSessionCard } from './components/notable_session_card';
import { GraphTab } from './components/graph_tab';
import { toSummaryRecord } from './summary_record';
import { AI_AGENT_TEST_IDS } from './test_ids';
import { LOAD_ERROR, SEEN_BY, TAB_ACTIVITY, TAB_GRAPH, TAB_OVERVIEW } from './translations';

export interface AiAgentProps {
  /** The agent's ID: a person's tool, `ai_agent:{email}@{tool}`, or an install with no account. */
  entityId: string;
  /** Display name, used in the flyout history title. */
  entityName?: string;
  /** Scope id for downstream flyouts and cell actions. */
  scopeId: string;
  /** Opens the agent on its Agent activity tab, with this session in focus. */
  sessionId?: string;
}

type TabId = 'overview' | 'activity' | 'graph';

/**
 * AI agent flyout (proof of concept), one flyout for every agent. The overview reads top down: the
 * session to review, the shared summary grid for the agent's own facts, attribution (who signed
 * in), the machines it ran on, the shared risk summary, alerts worst first, related agents and
 * install details. Agent activity, from the session summaries, and the relationships graph have
 * their own tabs. Agent criticality is read only.
 */
export const AiAgent: FC<AiAgentProps> = memo(function AiAgent({
  entityId,
  entityName,
  scopeId,
  sessionId: initialSessionId,
}) {
  const [selectedTab, setSelectedTab] = useState<TabId>(initialSessionId ? 'activity' : 'overview');
  const [isRelatedAgentsOpen, setIsRelatedAgentsOpen] = useState(false);
  const relatedAgentsRef = useRef<HTMLDivElement>(null);
  const { data, isLoading, isError } = useAiAgentContext(entityId);
  const { openAiAgentFlyoutAsChild } = useFlyoutApi();
  const spaceId = useSpaceId();
  const identity = data?.identity ?? getAgentIdentity(entityId);
  const agent = data?.agent;
  const agentName = entityName ?? agent?.entityName ?? entityId;
  const { data: sessions, state: sessionsState } = useAiAgentSessions(
    isLoading ? undefined : agent ?? identity
  );
  const isRunning = useMemo(
    () => !!sessions?.sessions.some((session) => session.status?.kind === 'running'),
    [sessions]
  );

  const onShowAgent = useCallback(
    () =>
      openAiAgentFlyoutAsChild({
        entityId,
        entityName,
        scopeId,
        origin: FLYOUT_ORIGIN.TOOL_HEADER_TITLE,
      }),
    [openAiAgentFlyoutAsChild, entityId, entityName, scopeId]
  );

  const onShowRelatedAgents = useCallback(() => {
    setIsRelatedAgentsOpen(true);
    requestAnimationFrame(() =>
      relatedAgentsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    );
  }, []);

  const onShowGraph = useCallback(() => setSelectedTab('graph'), []);

  const [focusedSessionId, setFocusedSessionId] = useState<string | undefined>(initialSessionId);
  const onOpenSession = useCallback((sessionId: string) => {
    setFocusedSessionId(sessionId);
    setSelectedTab('activity');
  }, []);

  if (!identity) {
    return (
      <EuiFlyoutBody>
        <KbnDangerCallout announceOnMount title={LOAD_ERROR} />
      </EuiFlyoutBody>
    );
  }

  // One person's tool is named for the person, with their email under it.
  // The person is the one the store linked the account to. An account with no link is named by its email.
  const person = identity.isAccountRow ? data?.people[0]?.primary : undefined;
  const personName = person?.fullName ?? person?.name;
  const title = getAgentTitle(identity, agent?.hostName, personName);
  const subtitle = identity.isAccountRow && personName ? getAccountEmail(entityId) : undefined;

  // An agent with no Entity Store row has no graph, risk or person: the page opens from its sessions alone.
  const hasRow = !!agent;
  const sessionSources = [
    ...new Set(sessions?.sessions.flatMap((session) => session.summary?.sources ?? []) ?? []),
  ];
  const tabs: ReadonlyArray<{ id: TabId; name: string }> = [
    { id: 'overview', name: TAB_OVERVIEW },
    { id: 'activity', name: TAB_ACTIVITY },
    ...(hasRow ? [{ id: 'graph' as const, name: TAB_GRAPH }] : []),
  ];

  return (
    <>
      <EuiFlyoutHeader hasBorder>
        <AiAgentHeader
          identity={identity}
          agent={agent}
          title={title}
          subtitle={subtitle}
          isLoading={isLoading}
          isUnsanctioned={isUnsanctionedAgent(agent, spaceId)}
          isRunning={isRunning}
          sessionCount={
            sessions && { count: sessions.sessions.length, truncated: sessions.truncated }
          }
        />
        <EuiSpacer size="s" />
        <EuiTabs size="s" bottomBorder={false} data-test-subj={AI_AGENT_TEST_IDS.tabs}>
          {tabs.map((tab) => (
            <EuiTab
              key={tab.id}
              isSelected={selectedTab === tab.id}
              onClick={() => setSelectedTab(tab.id)}
              data-test-subj={`${AI_AGENT_TEST_IDS.tabs}-${tab.id}`}
            >
              {tab.name}
            </EuiTab>
          ))}
        </EuiTabs>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {isError && <KbnDangerCallout announceOnMount size="s" title={LOAD_ERROR} />}
        {selectedTab === 'overview' &&
          (isLoading || !data ? (
            <EuiSkeletonText lines={8} />
          ) : (
            <>
              <NotableSessionCard agent={agent ?? identity} onOpenSession={onOpenSession} />
              {agent ? (
                <>
                  <EntitySummaryGrid
                    entityRecord={toSummaryRecord(entityId, agent)}
                    criticalityLevel={agent.criticality ?? 'unassigned'}
                    dataSourcePanel={{
                      label: SEEN_BY,
                      content: <AgentSources dataSources={agent.dataSources} />,
                    }}
                  />
                  <AttributionSection
                    context={data}
                    scopeId={scopeId}
                    onShowRelatedAgents={onShowRelatedAgents}
                    onShowGraph={onShowGraph}
                  />
                </>
              ) : (
                <SummaryWithoutRow identity={identity} sources={sessionSources} />
              )}
              <EuiSpacer size="m" />
              <MachinesSection
                sessions={sessions?.sessions}
                state={sessionsState}
                installMachine={
                  !identity.isAccountRow && identity.hostId
                    ? {
                        name: agent?.hostName ?? identity.hostId,
                        userName: identity.userName,
                        lastSeen: agent?.lastSeen,
                      }
                    : undefined
                }
              />
              <EuiSpacer size="m" />
              {hasRow && (
                <RiskSummarySection
                  entityId={entityId}
                  entityName={agentName}
                  scopeId={scopeId}
                  onShowAgent={onShowAgent}
                />
              )}
              <AlertsSection entityId={entityId} />
              <EuiHorizontalRule margin="m" />
              {hasRow && (
                <div ref={relatedAgentsRef}>
                  <RelatedAgentsSection
                    sameAccount={data.otherInstallsOnAccount}
                    sameHost={data.otherAgentsOnHost}
                    scopeId={scopeId}
                    isOpen={isRelatedAgentsOpen}
                    onToggle={setIsRelatedAgentsOpen}
                  />
                </div>
              )}
              {!identity.isAccountRow && <InstallDetailsSection agent={agent} />}
            </>
          ))}
        {selectedTab === 'activity' && (
          <AgentActivity agent={agent ?? identity} focusSessionId={focusedSessionId} />
        )}
        {selectedTab === 'graph' && (
          <GraphTab
            entityId={entityId}
            entityName={agentName}
            scopeId={scopeId}
            onShowAgent={onShowAgent}
          />
        )}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <Footer identity={identity} agent={agent} />
      </EuiFlyoutFooter>
    </>
  );
});
