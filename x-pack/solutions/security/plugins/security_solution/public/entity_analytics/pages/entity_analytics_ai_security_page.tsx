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
import { GroupSelector } from '@kbn/grouping/src/components/group_selector';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { SecurityPageName } from '../../app/types';
import { SecuritySolutionPageWrapper } from '../../common/components/page_wrapper';
import { HeaderPage } from '../../common/components/header_page';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { useSpaceId } from '../../common/hooks/use_space_id';
import { ENTITY_ANALYTICS } from '../../app/translations';
import { useFlyoutApi } from '../../flyout_v2/use_flyout_api';
import { getUnsanctionedAiAgentsWatchlistSavedObjectId } from '../../../common/entity_analytics/watchlists/constants';
import { useAiAgentsInventory } from '../components/ai_security/hooks/use_ai_agents';
import { useWatchlistLookup } from '../components/ai_security/hooks/use_watchlist_lookup';
import { AiAgentsTable } from '../components/ai_security/components/ai_agents_table';
import { AiAgentsGroups } from '../components/ai_security/components/ai_agents_groups';
import { AiAgentTiles } from '../components/ai_security/components/ai_agent_tiles';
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
import {
  AGENT_GROUP_BY_OPTIONS,
  type AgentGroupByOption,
} from '../components/ai_security/components/agent_groups';
import { AI_SECURITY_SCOPE_ID } from '../components/ai_security/constants';
import type { AgentInventoryRow } from '../components/ai_security/types';
import { getAgentTitle } from '../components/ai_security/utils';
import { PeopleTab } from '../components/ai_security/people/people_tab';
import { usePeople } from '../components/ai_security/people/use_people';
import type { PersonRow } from '../components/ai_security/people/types';
import {
  AGENTS_EMPTY_BODY,
  AGENTS_EMPTY_TITLE,
  AGENTS_EMPTY_VIEW_PEOPLE,
  ALERTS_UNAVAILABLE,
  GROUP_BY_HOST,
  GROUP_BY_PERSON,
  GROUP_BY_TITLE,
  INSTALLS_SHOWN,
  LOAD_ERROR,
  PAGE_DESCRIPTION,
  PAGE_TITLE,
  POC_BADGE,
  SEARCH_PLACEHOLDER,
  TAB_AGENTS,
  TAB_AGENTS_DESCRIPTION,
  TAB_PEOPLE,
  TAB_PEOPLE_DESCRIPTION,
  TILES_TITLE,
} from '../components/ai_security/translations';

export const AI_SECURITY_PAGE_TEST_ID = 'entityAnalyticsAiSecurityPage';

type GroupBy = 'none' | AgentGroupByOption;
type PageTab = 'agents' | 'people';

const GROUP_BY_LABELS: Readonly<Record<AgentGroupByOption, string>> = {
  person: GROUP_BY_PERSON,
  host: GROUP_BY_HOST,
};
const GROUP_BY_OPTIONS = AGENT_GROUP_BY_OPTIONS.map((key) => ({
  key,
  label: GROUP_BY_LABELS[key],
}));
const GROUP_BY_SETTINGS = { hideCustomFieldOption: true };

const isGroupByOption = (key: string): key is AgentGroupByOption =>
  AGENT_GROUP_BY_OPTIONS.some((option) => option === key);

/**
 * AI security page (proof of concept). Agents is one row per install from the Entity Store. People
 * is one row per person using an AI tool, from stored user rows and telemetry read at page load.
 */
export const EntityAnalyticsAiSecurityPage = () => {
  const spaceId = useSpaceId();
  const { data, isLoading, isError, dataUpdatedAt } = useAiAgentsInventory();
  const { openAiAgentFlyout, openUserFlyout } = useFlyoutApi();
  const watchlistLookup = useWatchlistLookup();
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const people = usePeople(rows, !isLoading);
  const unsanctionedWatchlistId = getUnsanctionedAiAgentsWatchlistSavedObjectId(
    spaceId ?? 'default'
  );

  const [activeTile, setActiveTile] = useState<AiAgentTileId | null>(null);
  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [tab, setTab] = useState<PageTab>('agents');

  const unsanctionedDescription = useUnsanctionedSourcesDescription(unsanctionedWatchlistId);
  const tileDescriptions = useMemo(
    () => ({ unsanctioned: unsanctionedDescription }),
    [unsanctionedDescription]
  );
  const tileContext = useMemo(
    (): TileContext => ({ unsanctionedWatchlistId, now: dataUpdatedAt || Date.now() }),
    [unsanctionedWatchlistId, dataUpdatedAt]
  );
  const shownRows = useMemo(() => {
    const tileRows = activeTile
      ? rows.filter((row) => matchesTile(activeTile, row, tileContext))
      : rows;
    return filterBySearch(tileRows, search, watchlistLookup);
  }, [rows, activeTile, tileContext, search, watchlistLookup]);
  const hasUnsanctionedRows = useMemo(
    () => rows.some((row) => isUnsanctioned(row, unsanctionedWatchlistId)),
    [rows, unsanctionedWatchlistId]
  );

  const onToggleTile = useCallback(
    (tileId: AiAgentTileId) => setActiveTile((current) => (current === tileId ? null : tileId)),
    []
  );
  const onGroupChange = useCallback(
    (key: string) =>
      setGroupBy((current) => (isGroupByOption(key) && key !== current ? key : 'none')),
    []
  );

  const onOpenAgent = useCallback(
    (row: AgentInventoryRow) =>
      openAiAgentFlyout({
        entityId: row.entityId,
        entityName: getAgentTitle(row, row.hostName),
        scopeId: AI_SECURITY_SCOPE_ID,
      }),
    [openAiAgentFlyout]
  );

  const onOpenPerson = useCallback(
    (row: PersonRow) => {
      if (!row.entityId) return;
      openUserFlyout({
        userName: row.emails[0] ?? row.name,
        entityId: row.entityId,
        scopeId: AI_SECURITY_SCOPE_ID,
      });
    },
    [openUserFlyout]
  );
  const onViewAgents = useCallback((row: PersonRow) => {
    setActiveTile(null);
    setSearch(row.emails[0] ?? row.name);
    setTab('agents');
  }, []);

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
          isSelected={tab === 'people'}
          onClick={() => setTab('people')}
          append={
            people.isLoading || people.isError ? undefined : (
              <EuiNotificationBadge color="subdued">{people.rows.length}</EuiNotificationBadge>
            )
          }
          data-test-subj="aiSecurityTab-people"
        >
          {TAB_PEOPLE}
        </EuiTab>
      </EuiTabs>
      <EuiSpacer size="s" />
      <EuiText size="s" color="subdued" data-test-subj="aiSecurityTabDescription">
        {tab === 'agents' ? TAB_AGENTS_DESCRIPTION : TAB_PEOPLE_DESCRIPTION}
      </EuiText>
      <EuiSpacer size="m" />
      {tab === 'people' ? (
        <PeopleTab people={people} onOpenPerson={onOpenPerson} onViewAgents={onViewAgents} />
      ) : isError ? (
        <KbnDangerCallout announceOnMount title={LOAD_ERROR} />
      ) : !isLoading && rows.length === 0 ? (
        <EuiEmptyPrompt
          iconType="sparkles"
          title={<h2>{AGENTS_EMPTY_TITLE}</h2>}
          body={<p>{AGENTS_EMPTY_BODY}</p>}
          actions={
            people.rows.length > 0 ? (
              <EuiButton onClick={() => setTab('people')} data-test-subj="aiSecurityViewPeople">
                {AGENTS_EMPTY_VIEW_PEOPLE(people.rows.length)}
              </EuiButton>
            ) : undefined
          }
          data-test-subj="aiSecurityAgentsEmpty"
        />
      ) : (
        <>
          <EuiTitle size="xs">
            <h4>{TILES_TITLE}</h4>
          </EuiTitle>
          <EuiSpacer size="s" />
          <AiAgentTiles
            rows={rows}
            isLoading={isLoading}
            context={tileContext}
            activeTile={activeTile}
            onToggleTile={onToggleTile}
            descriptions={tileDescriptions}
          />
          <EuiSpacer size="l" />
          {!isLoading && (
            <UnsanctionedSetupCallout
              watchlistId={unsanctionedWatchlistId}
              hasMemberRows={hasUnsanctionedRows}
            />
          )}
          {data?.alertsUnavailable && (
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
                <EuiText size="xs" color="subdued" data-test-subj="aiSecurityInstallsShown">
                  {INSTALLS_SHOWN(shownRows.length, rows.length)}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <GroupSelector
                  groupingId="ai-security-group-by"
                  groupsSelected={[groupBy]}
                  onGroupChange={onGroupChange}
                  options={GROUP_BY_OPTIONS}
                  fields={[]}
                  title={GROUP_BY_TITLE}
                  maxGroupingLevels={1}
                  settings={GROUP_BY_SETTINGS}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="m" />
            {groupBy === 'none' ? (
              <AiAgentsTable
                rows={shownRows}
                loading={isLoading}
                alertsUnavailable={!!data?.alertsUnavailable}
                unsanctionedWatchlistId={unsanctionedWatchlistId}
                onOpenAgent={onOpenAgent}
              />
            ) : (
              <AiAgentsGroups
                groupBy={groupBy}
                rows={shownRows}
                alertsUnavailable={!!data?.alertsUnavailable}
                unsanctionedWatchlistId={unsanctionedWatchlistId}
                onOpenAgent={onOpenAgent}
              />
            )}
          </EuiPanel>
        </>
      )}
      <SpyRoute pageName={SecurityPageName.entityAnalyticsAiSecurity} />
    </SecuritySolutionPageWrapper>
  );
};
