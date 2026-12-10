/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBasicTable, EuiLink, EuiSpacer, type EuiBasicTableColumn } from '@elastic/eui';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import {
  FOCUS_FLYOUT_PARAM,
  TEAM_FLYOUT_PARAM,
  type FlyoutFocus,
} from '../../common/ownership_urls';
import { useOwnershipApiActions, useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { useConnectedSources } from './connected_sources';
import { parseConfidence } from './confidence';
import { ConfidenceFilter, RecordConfidenceIndicator } from './confidence_indicator';
import { SuggestionStrip } from './suggestion_strip';
import {
  SelectionBar,
  EmptyKnown,
  EmptySuggestions,
  SuggestionRowActions,
  ViewSwitch,
} from './known_suggestions';
import {
  NAME_MIN_WIDTH,
  reviewDropdown,
  ListFilterBar,
  ListName,
  tableMinWidth,
  useListLayout,
  useUrlParams,
} from './list_controls';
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
  teamState,
} from './ownership_model';
import { GroupedSections, ResultsToolbar, SourceIcon, groupKey } from './grouped_sections';
import { ReviewCell } from './review_cell';
import {
  TEAM_GROUPS,
  groupRows,
  parseGroupBy,
  readStoredGroupBy,
  storeGroupBy,
  valueCounts,
  type GroupBy,
} from './grouping';
import { STATE_LABELS } from './state_badge';
import { SeenInLogos, sourceOptionsFor } from './seen_in_sources';
import { teamSameAsRows } from './same_as';
import { RejectedSection } from './rejected_section';
import { SameAsGroup } from './same_as_group';
import {
  DEFAULT_SORT,
  DISCOVERED_SORT,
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
import { LearnedInFilter } from './learned_in_filter';
import { carrierOf, countByKind, learnedInFromParams } from '../knowledge/wiki/learned_in';
import { MANAGE_TEAMS_PROMPT } from './ask_missing';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';

/** Teams: the ones a person confirmed, and suggestions found in GitHub, PagerDuty and Rootly. */
export const TeamsList = ({ onAdd }: { onAdd?: () => void } = {}) => {
  const { canManage } = getNightshiftCapabilities(
    useKibana().services.application.capabilities.nightshift
  );
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const discover = {
    onTalk: ask ? () => ask(MANAGE_TEAMS_PROMPT) : undefined,
    onCopy: () => copy(MANAGE_TEAMS_PROMPT, 'owners'),
  };
  const { data, isLoading } = useOwnershipTeams();
  const { acceptTeam, dismissTeam } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const { toConnector, resolve } = useConnectedSources();
  const [selected, setSelected] = useState<TeamRow[]>([]);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const { params, set } = useUrlParams();
  const { ref: listRef, compact } = useListLayout();
  /** A team opens as a flyout over the list, with a history entry so Back closes it. */
  const openTeam = (slug: string, focus?: FlyoutFocus) =>
    set(
      { [TEAM_FLYOUT_PARAM]: slug, child: undefined, [FOCUS_FLYOUT_PARAM]: focus },
      { push: true }
    );
  const view = parseView(params.get('view'));
  const learnedIn = learnedInFromParams(params);
  const filters: TeamFilters = {
    needsReview: params.get('review') === '1',
    learnedIn: learnedIn.runIds,
    learnedInKinds: learnedIn.kinds,
    source: params.get('source') ?? undefined,
    confidence: parseConfidence(params.get('confidence')),
    query: params.get('q') ?? '',
  };

  const clearFilters = () =>
    set({
      q: undefined,
      source: undefined,
      confidence: undefined,
      review: undefined,
      learned_in: undefined,
      learned_in_kind: undefined,
    });
  const rows = useMemo(() => buildTeamRows(data?.teams ?? [], toConnector), [data, toConnector]);
  const sameAs = useMemo(() => teamSameAsRows(data?.teams ?? []), [data]);
  const rejectedTeams = (data?.teams ?? []).filter((team) => teamState(team) === 'dismissed');
  const known = inView(rows, 'known');
  const suggestions = inView(rows, 'suggestions');
  const inThisView = view === 'known' ? known : suggestions;
  const shown = filterTeamRows(inThisView, filters);
  const sourceCounts = suggestionCountsBySource(rows);
  const sortFields = Object.keys(TEAM_SORT_KEYS) as TeamSortField[];
  const sort: SortSpec =
    parseSort(params.get('sort'), sortFields) ??
    // Discovered teams: the ones with the most services first, the best to confirm. A sort
    // chosen there is in the URL; the stored one is for the Active view.
    (view === 'suggestions'
      ? DISCOVERED_SORT
      : (readStoredSort('teams', sortFields) ?? DEFAULT_SORT));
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
  const confidenceColumn: EuiBasicTableColumn<TeamRow> = {
    field: 'confidence',
    sortable: true,
    name: i18n.translate('xpack.nightshift.teamsList.confidence', {
      defaultMessage: 'Confidence',
    }),
    width: '120px',
    render: (_confidence: unknown, row: TeamRow) => (
      <RecordConfidenceIndicator
        confidence={row.confidence}
        testSubject={`nightshiftConfidence-${row.slug}`}
      />
    ),
  };
  const seenInColumn: EuiBasicTableColumn<TeamRow> = {
    name: i18n.translate('xpack.nightshift.teamsList.seenIn', { defaultMessage: 'Seen in' }),
    width: '140px',
    render: (row: TeamRow) => (
      <SeenInLogos
        seenIn={row.sources.map((source) => ({ source }))}
        resolve={resolve}
        testSubject={`nightshiftSeenIn-${row.slug}`}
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
    width: compact ? '200px' : '24%',
    render: (_count: number, row: TeamRow) => (
      <ReviewCell
        forTeam
        items={row.reviewItems}
        onOpen={(focus) => openTeam(row.slug, focus)}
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
  // Narrow (beside a flyout): the name, where it was seen and what to review; the rest comes back after.
  const columns = compact
    ? view === 'known'
      ? [teamColumn, confidenceColumn, seenInColumn, toReviewColumn]
      : [teamColumn, confidenceColumn, seenInColumn, decideColumn]
    : view === 'known'
      ? [teamColumn, confidenceColumn, seenInColumn, servicesColumn, toReviewColumn]
      : [teamColumn, confidenceColumn, seenInColumn, servicesColumn, decideColumn];
  const withSelection = view === 'suggestions' && canManage;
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
        noItemsMessage={
          <>
            {i18n.translate('xpack.nightshift.teamsList.empty', {
              defaultMessage: 'No teams match',
            })}
            {inThisView.length > 0 ? (
              <>
                {' '}
                <EuiLink onClick={clearFilters} data-test-subj="nightshiftTeamsClearFilters">
                  {i18n.translate('xpack.nightshift.teamsList.clearFilters', {
                    defaultMessage: 'Clear filters',
                  })}
                </EuiLink>
              </>
            ) : null}
          </>
        }
        data-test-subj={testSubject}
        data-compact={compact}
      />
    </div>
  );

  return (
    <div ref={listRef} data-test-subj="nightshiftTeamsList" data-compact={compact}>
      <ViewSwitch
        view={view}
        knownCount={known.length}
        suggestionsCount={suggestions.length}
        onChange={switchView}
        testSubject="nightshiftTeams"
      />

      <EuiSpacer size="m" />
      {view === 'suggestions' && sameAs.length > 0 ? (
        <>
          <SameAsGroup rows={sameAs} canManage={canManage} testSubject="nightshiftTeamsSameAs" />
          <EuiSpacer size="l" />
        </>
      ) : null}
      <SuggestionStrip
        suggestionCount={suggestions.length}
        ownerCount={0}
        onReview={
          view === 'known' && known.length > 0 ? () => switchView('suggestions') : undefined
        }
      />
      {view === 'suggestions' && suggestions.length === 0 && !isLoading ? (
        <EmptySuggestions noun="team" discover={discover} />
      ) : view === 'known' && known.length === 0 && !isLoading ? (
        <EmptyKnown
          noun="team"
          total={suggestions.length}
          counts={sourceCounts}
          onReview={() => switchView('suggestions')}
          onAdd={canManage ? onAdd : undefined}
          discover={discover}
        />
      ) : (
        <>
          <ListFilterBar
            query={filters.query ?? ''}
            placeholder={i18n.translate('xpack.nightshift.teamsList.search', {
              defaultMessage: 'Search for a team',
            })}
            dropdowns={[
              ...(view === 'known'
                ? [
                    {
                      key: 'review',
                      label: i18n.translate('xpack.nightshift.teamsList.reviewFilter', {
                        defaultMessage: 'Review',
                      }),
                      value: filters.needsReview ? '1' : undefined,
                      options: reviewDropdown(inThisView.filter(teamNeedsReview).length),
                    },
                  ]
                : []),
              {
                key: 'source',
                label: i18n.translate('xpack.nightshift.teamsList.source', {
                  defaultMessage: 'Source',
                }),
                value: filters.source,
                options: sourceOptionsFor(
                  inThisView.map((row) => ({ sourceIds: row.sources })),
                  resolve
                ),
              },
            ]}
            extra={
              <>
                <ConfidenceFilter
                  rows={inThisView}
                  selected={filters.confidence ?? []}
                  onChange={set}
                  testSubject="nightshiftTeamsFilter-confidence"
                />
                <LearnedInFilter
                  runIds={learnedIn.runIds}
                  kinds={learnedIn.kinds}
                  onChange={(runIds, kinds) =>
                    set({ learned_in: runIds.join(','), learned_in_kind: kinds.join(',') })
                  }
                  kindCounts={countByKind(inThisView.map((row) => carrierOf(row.team)))}
                  testSubject="nightshiftTeamsFilter-learnedIn"
                />
              </>
            }
            onChange={set}
            testSubject="nightshiftTeams"
          />
          <EuiSpacer size="m" />
          <ResultsToolbar
            bulk={
              view === 'suggestions' && canManage ? (
                <SelectionBar
                  count={uniqueSelected.length}
                  onAdd={async () => {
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
                  onDismiss={async () => {
                    await runDecisions(
                      uniqueSelected,
                      (row) => dismissTeam.mutateAsync({ id: row.slug }),
                      (count) =>
                        i18n.translate('xpack.nightshift.teamsList.dismissedMany', {
                          defaultMessage: 'Dismissed {count, plural, one {# team} other {# teams}}',
                          values: { count },
                        })
                    );
                    setSelected([]);
                  }}
                  onClear={() => setSelected([])}
                />
              ) : undefined
            }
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
              onFilter={(value) =>
                set({ [groupBy === 'confidence' ? 'confidence' : 'source']: value })
              }
              sourceIcon={(id) => <SourceIcon type={resolve(id).icon} />}
              open={openGroups}
              setOpen={setOpenGroups}
              testSubject="nightshiftTeams"
            />
          )}
        </>
      )}
      {view === 'suggestions' ? (
        <RejectedSection
          items={rejectedTeams.map((team) => ({ key: team.slug, name: team.name }))}
          canManage={canManage}
          onRestore={({ key }) =>
            runDecisions(
              [{ slug: key }],
              (item) => acceptTeam.mutateAsync({ id: item.slug }),
              () =>
                i18n.translate('xpack.nightshift.teamsList.restored', {
                  defaultMessage: 'Restored {name}',
                  values: { name: key },
                })
            )
          }
          testSubject="nightshiftTeams"
        />
      ) : null}
      <OwnershipFlyouts allowTeamMain />
    </div>
  );
};
