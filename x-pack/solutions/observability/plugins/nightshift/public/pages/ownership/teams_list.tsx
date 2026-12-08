/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { TEAM_FLYOUT_PARAM } from '../../common/ownership_urls';
import { useOwnershipApiActions, useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { ManageWithApiButton } from './api_flyout';
import { useConnectedSources } from './connected_sources';
import {
  AddSelectedButton,
  EmptyKnown,
  SuggestionRowActions,
  SuggestionsBanner,
  ViewSwitch,
} from './known_suggestions';
import {
  NAME_MIN_WIDTH,
  NEEDS_REVIEW_LABEL,
  ListFilterBar,
  AskListShortcut,
  ListName,
  ToolbarButton,
  tableMinWidth,
  useListLayout,
  useUrlParams,
} from './list_controls';
import { ASK_LIST_MAX, askContactsForTeams } from './ask_missing';
import { OwnershipFlyouts } from './ownership_flyouts';
import {
  buildTeamRows,
  filterTeamRows,
  inView,
  parseView,
  suggestionCountsBySource,
  teamNeedsReview,
  type TeamFilters,
  type TeamRow,
} from './ownership_model';
import { GroupedSections, ResultsToolbar, SourceIcon, groupKey } from './grouped_sections';
import { NEEDS_REVIEW_TOOLTIP_TEAMS, ReviewCell } from './review_cell';
import {
  TEAM_GROUPS,
  groupRows,
  parseGroupBy,
  readStoredGroupBy,
  storeGroupBy,
  valueCounts,
  type GroupBy,
} from './grouping';
import { STATE_LABELS, StateMark, stateMarkLabel } from './state_badge';
import { TeamFormFlyout } from './team_form';
import {
  DEFAULT_SORT,
  TEAM_SORT_KEYS,
  formatSort,
  parseSort,
  readStoredSort,
  sortRows,
  storeSort,
  type SortSpec,
  type TeamSortField,
} from './sorting';
import { useRunDecisions } from './use_run_decisions';

/** Teams: the ones a person confirmed, and suggestions found in GitHub, PagerDuty and Rootly. */
export const TeamsList = () => {
  const { canManage } = getNightshiftCapabilities(
    useKibana().services.application.capabilities.nightshift
  );
  const { data, isLoading } = useOwnershipTeams();
  const { createTeam, acceptTeam, dismissTeam } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const { toConnector, optionsFor, resolve } = useConnectedSources();
  const [isAdding, setIsAdding] = useState(false);
  const [selected, setSelected] = useState<TeamRow[]>([]);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const { params, set } = useUrlParams();
  const { ref: listRef, compact } = useListLayout();
  /** A team opens as a flyout over the list, with a history entry so Back closes it. */
  const openTeam = (slug: string) =>
    set({ [TEAM_FLYOUT_PARAM]: slug, child: undefined }, { push: true });
  const view = parseView(params.get('view'));
  const filters: TeamFilters = {
    needsReview: params.get('review') === '1',
    source: params.get('source') ?? undefined,
    query: params.get('q') ?? '',
  };

  const rows = useMemo(() => buildTeamRows(data?.teams ?? [], toConnector), [data, toConnector]);
  const known = inView(rows, 'known');
  const suggestions = inView(rows, 'suggestions');
  const inThisView = view === 'known' ? known : suggestions;
  const shown = filterTeamRows(inThisView, filters);
  const sourceCounts = suggestionCountsBySource(rows);
  const sortFields = Object.keys(TEAM_SORT_KEYS) as TeamSortField[];
  const sort: SortSpec =
    parseSort(params.get('sort'), sortFields) ??
    readStoredSort('teams', sortFields) ??
    DEFAULT_SORT;
  const changeSort = (next: SortSpec) => {
    storeSort('teams', next);
    set({ sort: formatSort(next) });
  };
  const groupBy =
    parseGroupBy(params.get('group'), TEAM_GROUPS) ?? readStoredGroupBy('teams', TEAM_GROUPS);
  const names = {
    stateLabel: (state: keyof typeof STATE_LABELS) => STATE_LABELS[state],
    sourceName: (id: string) => resolve(id).name,
  };
  const groups = groupRows(shown, groupBy, names);
  const groupCounts = valueCounts(shown, TEAM_GROUPS, names);
  const changeGroupBy = (next: GroupBy) => {
    storeGroupBy('teams', next);
    set({ group: next });
  };
  const uniqueSelected = [...new Map(selected.map((row) => [row.slug, row])).values()];
  const switchView = (next: 'known' | 'suggestions') => {
    setSelected([]);
    set({ view: next === 'known' ? undefined : next });
  };

  const teamColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'name',
    sortable: true,
    name: i18n.translate('xpack.nightshift.teamsList.team', { defaultMessage: 'Team' }),
    minWidth: `${NAME_MIN_WIDTH}px`,
    render: (_name: string, row: TeamRow) => (
      <ListName
        name={row.name}
        onClick={() => openTeam(row.slug)}
        testSubject={`nightshiftOpenTeam-${row.slug}`}
      />
    ),
  };
  const stateColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'state',
    sortable: true,
    name: i18n.translate('xpack.nightshift.teamsList.state', { defaultMessage: 'State' }),
    nameTooltip: {
      content: i18n.translate('xpack.nightshift.ownershipPages.stateKey', {
        defaultMessage: 'Solid green tick: confirmed. Dashed circle: suggested, not confirmed yet.',
      }),
    },
    width: '72px',
    align: 'center',
    render: (_state: unknown, row: TeamRow) => (
      <StateMark
        state={row.state}
        label={stateMarkLabel({
          state: row.state,
          lastSet: row.lastSet,
          sources: row.connectors.map((id) => resolve(id).name),
        })}
      />
    ),
  };
  const servicesColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'serviceCount',
    sortable: true,
    name: i18n.translate('xpack.nightshift.teamsList.services', { defaultMessage: 'Services' }),
    width: '100px',
    align: 'right',
  };
  const toReviewColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'toReview',
    sortable: true,
    name: i18n.translate('xpack.nightshift.teamsList.toReview', {
      defaultMessage: 'To review',
    }),
    width: compact ? '200px' : '340px',
    render: (_count: number, row: TeamRow) => (
      <ReviewCell
        forTeam
        items={row.reviewItems}
        canManage={canManage}
        onOpen={() => openTeam(row.slug)}
        testSubject={`nightshiftReason-${row.slug}`}
      />
    ),
  };
  const decideColumn: EuiBasicTableColumn<TeamRow> = {
    name: '',
    width: compact ? '64px' : '200px',
    render: (row: TeamRow) =>
      canManage ? (
        <SuggestionRowActions
          compact={compact}
          name={row.slug}
          onAdd={() =>
            runDecisions(
              [row],
              (item) => acceptTeam.mutateAsync({ id: item.slug }),
              () =>
                i18n.translate('xpack.nightshift.teamsList.added', {
                  defaultMessage: 'Added {name}',
                  values: { name: row.name },
                })
            )
          }
          onDismiss={() =>
            runDecisions(
              [row],
              (item) => dismissTeam.mutateAsync({ id: item.slug }),
              () =>
                i18n.translate('xpack.nightshift.teamsList.dismissed', {
                  defaultMessage: 'Dismissed {name}',
                  values: { name: row.name },
                })
            )
          }
        />
      ) : null,
  };
  // Narrow (beside a flyout): the name, the state and what to review; the rest comes back after.
  const columns = compact
    ? view === 'known'
      ? [teamColumn, stateColumn, toReviewColumn]
      : [teamColumn, stateColumn, decideColumn]
    : view === 'known'
      ? [teamColumn, stateColumn, servicesColumn, toReviewColumn]
      : [teamColumn, stateColumn, servicesColumn, decideColumn];
  const withSelection = view === 'suggestions' && canManage;
  // Teams with no way to reach them: no Slack, email or PagerDuty.
  const noContact = shown
    .filter(({ team }) => !team.slack_channel && !team.email && !team.pagerduty)
    .map(({ name }) => name);

  // Sorted inside each table, so a grouped list sorts inside its groups and keeps their order.
  const tableFor = (items: TeamRow[], testSubject: string) => (
    // Fixed widths for every column but the name; below their sum the table scrolls sideways
    // rather than squeezing the name.
    <div css={{ overflowX: 'auto' }}>
      <EuiBasicTable<TeamRow>
        tableLayout="fixed"
        css={{ minWidth: tableMinWidth(columns, withSelection) }}
        key={`${view}-${testSubject}`}
        tableCaption={i18n.translate('xpack.nightshift.teamsList.caption', {
          defaultMessage: 'Teams',
        })}
        items={sortRows(items, sort, TEAM_SORT_KEYS)}
        sorting={{ sort: { field: sort.field as keyof TeamRow, direction: sort.direction } }}
        onChange={({ sort: next }) =>
          next ? changeSort({ field: String(next.field), direction: next.direction }) : undefined
        }
        itemId="slug"
        columns={columns}
        loading={isLoading}
        selection={
          view === 'suggestions' && canManage
            ? {
                selected: selected.filter((row) => items.some(({ slug }) => slug === row.slug)),
                onSelectionChange: (picked) =>
                  setSelected((current) => [
                    ...current.filter((row) => !items.some(({ slug }) => slug === row.slug)),
                    ...picked,
                  ]),
              }
            : undefined
        }
        noItemsMessage={i18n.translate('xpack.nightshift.teamsList.empty', {
          defaultMessage: 'No teams match',
        })}
        data-test-subj={testSubject}
        data-compact={compact}
      />
    </div>
  );

  return (
    <div ref={listRef} data-test-subj="nightshiftTeamsList" data-compact={compact}>
      <EuiFlexGroup gutterSize="s" justifyContent="spaceBetween" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <ViewSwitch
            view={view}
            knownCount={known.length}
            suggestionsCount={suggestions.length}
            onChange={switchView}
            testSubject="nightshiftTeams"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" responsive={false}>
            {view === 'suggestions' && canManage ? (
              <EuiFlexItem grow={false}>
                <AddSelectedButton
                  count={uniqueSelected.length}
                  onClick={async () => {
                    await runDecisions(
                      uniqueSelected,
                      (row) => acceptTeam.mutateAsync({ id: row.slug }),
                      (count) =>
                        i18n.translate('xpack.nightshift.teamsList.addedMany', {
                          defaultMessage: 'Added {count, plural, one {# team} other {# teams}}',
                          values: { count },
                        })
                    );
                    setSelected([]);
                  }}
                />
              </EuiFlexItem>
            ) : null}
            {canManage ? (
              <EuiFlexItem grow={false}>
                <ToolbarButton
                  compact={compact}
                  iconType="plus"
                  label={i18n.translate('xpack.nightshift.teamsList.add', {
                    defaultMessage: 'Add team',
                  })}
                  onClick={() => setIsAdding(true)}
                  testSubject="nightshiftAddTeam"
                />
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <ManageWithApiButton target={{ entity: 'team' }} compact={compact} />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {view === 'known' && known.length > 0 && suggestions.length > 0 ? (
        <>
          <SuggestionsBanner
            total={suggestions.length}
            counts={sourceCounts}
            onReview={() => switchView('suggestions')}
          />
          <EuiSpacer size="m" />
        </>
      ) : null}
      {view === 'known' && known.length === 0 && !isLoading ? (
        <EmptyKnown
          noun="team"
          total={suggestions.length}
          counts={sourceCounts}
          onReview={() => switchView('suggestions')}
          onAdd={canManage ? () => setIsAdding(true) : undefined}
        />
      ) : (
        <>
          <ListFilterBar
            query={filters.query ?? ''}
            placeholder={i18n.translate('xpack.nightshift.teamsList.search', {
              defaultMessage: 'Search teams or aliases',
            })}
            toggles={
              view === 'known'
                ? [
                    {
                      key: 'review',
                      label: NEEDS_REVIEW_LABEL,
                      isOn: Boolean(filters.needsReview),
                      count: inThisView.filter(teamNeedsReview).length,
                      tooltip: NEEDS_REVIEW_TOOLTIP_TEAMS,
                    },
                  ]
                : []
            }
            dropdowns={[
              {
                key: 'source',
                label: i18n.translate('xpack.nightshift.teamsList.source', {
                  defaultMessage: 'Source',
                }),
                value: filters.source,
                options: optionsFor(inThisView),
              },
            ]}
            onChange={set}
            testSubject="nightshiftTeams"
          />
          <EuiSpacer size="m" />
          <ResultsToolbar
            summary={i18n.translate('xpack.nightshift.teamsList.showing', {
              defaultMessage: 'Showing {count, plural, one {# team} other {# teams}}',
              values: { count: shown.length },
            })}
            groupBy={groupBy}
            options={TEAM_GROUPS}
            counts={groupCounts}
            onChange={changeGroupBy}
            onExpandAll={() => setOpenGroups(new Set(groups.map(groupKey)))}
            onCollapseAll={() => setOpenGroups(new Set())}
            testSubject="nightshiftTeams"
          />
          {view === 'known' && noContact.length > 0 ? (
            <AskListShortcut
              label={i18n.translate('xpack.nightshift.teamsList.askContacts', {
                defaultMessage:
                  'Ask Nightshift to find contact details for these {count, plural, one {# team} other {# teams}}',
                values: { count: Math.min(noContact.length, ASK_LIST_MAX) },
              })}
              message={askContactsForTeams(noContact)}
              testSubject="nightshiftAskContacts"
            />
          ) : null}
          <EuiSpacer size="s" />
          {groupBy === 'none' ? (
            tableFor(shown, 'nightshiftTeamsTable')
          ) : (
            <GroupedSections
              groups={groups}
              groupBy={groupBy}
              renderTable={(group, rows) =>
                tableFor(rows, `nightshiftTeamsTable-${group.value ?? 'none'}`)
              }
              onFilter={(value) => set({ source: value })}
              sourceIcon={(id) => <SourceIcon type={resolve(id).icon} />}
              open={openGroups}
              setOpen={setOpenGroups}
              testSubject="nightshiftTeams"
            />
          )}
        </>
      )}
      {isAdding ? (
        <TeamFormFlyout
          onClose={() => setIsAdding(false)}
          onSave={async (body) => {
            const team = await createTeam.mutateAsync({ ...body, name: body.name ?? '' });
            openTeam(team.slug);
          }}
        />
      ) : null}
      <OwnershipFlyouts allowTeamMain />
    </div>
  );
};
