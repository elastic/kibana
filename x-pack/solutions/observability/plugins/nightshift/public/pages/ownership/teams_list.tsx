/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBasicTable,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import { teamPath } from '../../common/ownership_urls';
import { TeamLink } from '../../components/ui/team_link';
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
import { NEEDS_REVIEW_LABEL, ListFilterBar, useUrlParams } from './list_controls';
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
import { OwnershipStateBadge, STATE_LABELS } from './state_badge';
import { TeamFormFlyout } from './team_form';
import { useRunDecisions } from './use_run_decisions';
import {
  WIKI_FILTER_LABEL,
  WIKI_FILTER_OPTIONS,
  WikiCountCell,
  parseWikiFilter,
} from './wiki_count';

/** Teams: the ones a person confirmed, and suggestions found in GitHub, PagerDuty and Rootly. */
export const TeamsList = () => {
  const { canManage } = getNightshiftCapabilities(
    useKibana().services.application.capabilities.nightshift
  );
  const history = useHistory();
  const { data, isLoading } = useOwnershipTeams();
  const { createTeam, acceptTeam, dismissTeam, acceptService } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const { toConnector, optionsFor, resolve } = useConnectedSources();
  const [isAdding, setIsAdding] = useState(false);
  const [selected, setSelected] = useState<TeamRow[]>([]);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const { params, set } = useUrlParams();
  const view = parseView(params.get('view'));
  const filters: TeamFilters = {
    needsReview: params.get('review') === '1',
    source: params.get('source') ?? undefined,
    wiki: parseWikiFilter(params.get('wiki')),
    query: params.get('q') ?? '',
  };

  const rows = useMemo(() => buildTeamRows(data?.teams ?? [], toConnector), [data, toConnector]);
  const known = inView(rows, 'known');
  const suggestions = inView(rows, 'suggestions');
  const inThisView = view === 'known' ? known : suggestions;
  const shown = filterTeamRows(inThisView, filters);
  const sourceCounts = suggestionCountsBySource(rows);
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
    name: i18n.translate('xpack.nightshift.teamsList.team', { defaultMessage: 'Team' }),
    render: (_name: string, row: TeamRow) => <TeamLink slug={row.slug} name={row.name} />,
  };
  const stateColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'state',
    name: i18n.translate('xpack.nightshift.teamsList.state', { defaultMessage: 'State' }),
    width: '170px',
    render: (_state: unknown, row: TeamRow) => (
      <OwnershipStateBadge state={row.state} lastSet={row.lastSet} connectors={row.connectors} />
    ),
  };
  const servicesColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'serviceCount',
    name: i18n.translate('xpack.nightshift.teamsList.services', { defaultMessage: 'Services' }),
    width: '100px',
    align: 'right',
  };
  const wikiColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'wikiCount',
    name: WIKI_FILTER_LABEL,
    width: '120px',
    align: 'right',
    render: (_count: unknown, row: TeamRow) => (
      <WikiCountCell count={row.wikiCount} byType={row.wikiByType} filter={{ team: row.slug }} />
    ),
  };
  const toReviewColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'toReview',
    name: i18n.translate('xpack.nightshift.teamsList.toReview', {
      defaultMessage: 'To review',
    }),
    width: '340px',
    render: (_count: number, row: TeamRow) => (
      <ReviewCell
        forTeam
        items={row.reviewItems}
        canManage={canManage}
        onAccept={(reason) =>
          reason.service && acceptService.mutate({ id: reason.service, team: reason.team })
        }
        onOpen={() => history.push(teamPath(row.slug))}
        testSubject={`nightshiftReason-${row.slug}`}
      />
    ),
  };
  const decideColumn: EuiBasicTableColumn<TeamRow> = {
    name: '',
    width: '200px',
    render: (row: TeamRow) =>
      canManage ? (
        <SuggestionRowActions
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
  const columns =
    view === 'known'
      ? [teamColumn, stateColumn, servicesColumn, wikiColumn, toReviewColumn]
      : [teamColumn, stateColumn, servicesColumn, wikiColumn, decideColumn];

  const tableFor = (items: TeamRow[], testSubject: string) => (
    <EuiBasicTable<TeamRow>
      key={`${view}-${testSubject}`}
      tableCaption={i18n.translate('xpack.nightshift.teamsList.caption', {
        defaultMessage: 'Teams',
      })}
      items={items}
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
    />
  );

  return (
    <div data-test-subj="nightshiftTeamsList">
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
                <EuiButton
                  size="s"
                  iconType="plus"
                  onClick={() => setIsAdding(true)}
                  data-test-subj="nightshiftAddTeam"
                >
                  {i18n.translate('xpack.nightshift.teamsList.add', {
                    defaultMessage: 'Add team',
                  })}
                </EuiButton>
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <ManageWithApiButton target={{ entity: 'team' }} />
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
                key: 'wiki',
                label: WIKI_FILTER_LABEL,
                value: filters.wiki,
                options: WIKI_FILTER_OPTIONS,
              },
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
            history.push(teamPath(team.slug));
          }}
        />
      ) : null}
    </div>
  );
};
