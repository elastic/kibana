/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBasicTable,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { isAccepted } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import { FOCUS_FLYOUT_PARAM, SERVICE_FLYOUT_PARAM, teamPath } from '../../common/ownership_urls';
import type { GroupedFilterOption } from '../../components/ui/grouped_filter';
import { TeamLink } from '../../components/ui/team_link';
import { EVIDENCE_HASH } from './object_flyout';
import {
  useOwnershipApiActions,
  useOwnershipServices,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { useConnectedSources } from './connected_sources';
import { parseConfidence } from './confidence';
import { ConfidenceFilter, RecordConfidenceIndicator } from './confidence_indicator';
import { FreshnessDot } from './freshness';
import {
  SelectionBar,
  EmptyKnown,
  EmptySuggestions,
  SuggestionRowActions,
  ViewSwitch,
} from './known_suggestions';
import {
  NAME_MIN_WIDTH,
  ListFilterBar,
  reviewDropdown,
  ListName,
  tableMinWidth,
  useListLayout,
  useUrlParams,
} from './list_controls';
import {
  buildServiceRows,
  serviceState,
  teamState,
  filterServiceRows,
  inView,
  parseOwnerFilter,
  parseTelemetryFilter,
  parseView,
  suggestionCountsBySource,
  type ServiceFilters,
  type ServiceRow,
} from './ownership_model';
import { OwnershipFlyouts } from './ownership_flyouts';
import { DATA_SOURCE, seenInEvidence } from './seen_in_data';
import { GroupedSections, ResultsToolbar, SourceIcon, groupKey } from './grouped_sections';
import { ReviewCell } from './review_cell';
import {
  SERVICE_GROUPS,
  groupRows,
  parseGroupBy,
  readStoredGroupBy,
  storeGroupBy,
  valueCounts,
  type GroupBy,
} from './grouping';
import { TELEMETRY_LABEL, TelemetryChips } from './telemetry_cell';
import { SetOwnerFlyout } from './set_owner_flyout';
import { useFilterEmptyStates } from './filter_empty_states';
import { SeenInLogos, SourceMultiFilter, sourceOptionsFor } from './seen_in_sources';
import { serviceSameAsRows } from './same_as';
import { RejectedSection } from './rejected_section';
import { SameAsGroup } from './same_as_group';
import {
  STATE_LABELS,
  StateColumnHeader,
  StateMark,
  stateMarkLabel,
  TeamStateBadge,
} from './state_badge';
import { oneLine } from './flyout_section';
import {
  DEFAULT_SORT,
  SERVICE_SORT_KEYS,
  formatSort,
  parseSort,
  readStoredSort,
  sortRows,
  storeSort,
  type SortSpec,
  type ServiceSortField,
} from './sorting';
import { useRunDecisions } from './use_run_decisions';
import { LearnedInFilter } from './learned_in_filter';
import { carrierOf, countByKind, learnedInFromParams } from '../knowledge/wiki/learned_in';
import { askOwnersFromGithub, MANAGE_SERVICES_PROMPT } from './ask_missing';
import { SuggestionStrip, countGithubServicesNeedingOwner } from './suggestion_strip';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';

const OWNER_LABEL = i18n.translate('xpack.nightshift.servicesList.ownerFilter', {
  defaultMessage: 'Owner',
});
const REVIEW_LABEL = i18n.translate('xpack.nightshift.servicesList.reviewFilter', {
  defaultMessage: 'Review',
});

/** A service name that opens its flyout over the list it is in, with the id in the URL. */
export const OpenServiceLink = ({ service }: { service: string }) => {
  const { set } = useUrlParams();
  return (
    <ListName
      name={service}
      onClick={() =>
        set(
          { [SERVICE_FLYOUT_PARAM]: service, child: undefined, [FOCUS_FLYOUT_PARAM]: undefined },
          { push: true }
        )
      }
      testSubject={`nightshiftOpenService-${service}`}
    />
  );
};

/** What the Add button sends: a suggested owner is accepted by naming its team. */
const decisionOf = (row: ServiceRow) => ({
  id: row.name,
  team: row.owner?.status === 'suggested' ? row.owner.team : undefined,
});

/** Services: the ones we know (confirmed or seen in data), and suggestions found elsewhere. */
export const ServicesList = ({ onAdd }: { onAdd?: () => void } = {}) => {
  const { canManage } = getNightshiftCapabilities(
    useKibana().services.application.capabilities.nightshift
  );
  const { data, isLoading } = useOwnershipServices();
  const { acceptService, dismissService, recordSeenService } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const discover = {
    onTalk: ask ? () => ask(MANAGE_SERVICES_PROMPT) : undefined,
    onCopy: () => copy(MANAGE_SERVICES_PROMPT, 'owners'),
  };
  const { toConnector, resolve } = useConnectedSources();
  const history = useHistory();
  const { params, set } = useUrlParams();
  const { ref: listRef, compact } = useListLayout();
  const [selected, setSelected] = useState<ServiceRow[]>([]);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [settingOwnerOf, setSettingOwnerOf] = useState<string>();
  const view = parseView(params.get('view'));
  const learnedIn = learnedInFromParams(params);
  const filters: ServiceFilters = {
    needsReview: params.get('review') === '1',
    learnedIn: learnedIn.runIds,
    learnedInKinds: learnedIn.kinds,
    owner: parseOwnerFilter(params.get('owner'), params.get('unowned')),
    state: (['confirmed', 'known', 'suggested'] as const).find(
      (state) => state === params.get('state')
    ),
    team: params.get('team') ?? undefined,
    sources: params.get('source')?.split(',').filter(Boolean),
    // The retired `data=in|out` in an old link still works, as telemetry=has|none.
    telemetry: parseTelemetryFilter(params.get('telemetry'), params.get('data')),
    confidence: parseConfidence(params.get('confidence')),
    query: params.get('q') ?? '',
  };
  const filterEmpty = useFilterEmptyStates();
  const clearFilters = () =>
    set({
      q: undefined,
      team: undefined,
      owner: undefined,
      unowned: undefined,
      state: undefined,
      source: undefined,
      telemetry: undefined,
      data: undefined,
      confidence: undefined,
      review: undefined,
      learned_in: undefined,
      learned_in_kind: undefined,
    });
  const rows = useMemo(
    () => buildServiceRows(data?.services ?? [], toConnector),
    [data, toConnector]
  );
  const sameAs = useMemo(() => serviceSameAsRows(data?.services ?? []), [data]);
  const rejected = (data?.services ?? []).filter((item) => serviceState(item) === 'dismissed');
  const known = inView(rows, 'known');
  const suggestions = inView(rows, 'suggestions');
  const inThisView = view === 'known' ? known : suggestions;
  const shown = filterServiceRows(inThisView, filters);
  const sourceCounts = suggestionCountsBySource(rows);
  const sortFields = Object.keys(SERVICE_SORT_KEYS) as ServiceSortField[];
  const sort: SortSpec =
    parseSort(params.get('sort'), sortFields) ??
    readStoredSort('services', sortFields) ??
    DEFAULT_SORT;
  const changeSort = (next: SortSpec) => {
    storeSort('services', next);
    set({ sort: formatSort(next) });
  };
  const groupBy =
    parseGroupBy(params.get('group'), SERVICE_GROUPS) ??
    readStoredGroupBy('services', SERVICE_GROUPS);
  const names = {
    stateLabel: (state: keyof typeof STATE_LABELS) => STATE_LABELS[state],
    sourceName: (id: string) => resolve(id).name,
  };
  const groups = groupRows(shown, groupBy, names);
  const groupCounts = valueCounts(shown, SERVICE_GROUPS, names);
  const changeGroupBy = (next: GroupBy) => {
    storeGroupBy('services', next);
    set({ group: next });
  };
  const uniqueSelected = [...new Map(selected.map((row) => [row.name, row])).values()];
  const switchView = (next: 'known' | 'suggestions') => {
    setSelected([]);
    set({ view: next === 'known' ? undefined : next });
  };

  // Every team, so Active is never missing on the Suggestions tab; the count is of this tab's rows.
  const { data: teamsData, isLoading: teamsLoading } = useOwnershipTeams();
  const ownedIn = inThisView.reduce((counts, row) => {
    if (row.owner) {
      counts.set(row.owner.team, (counts.get(row.owner.team) ?? 0) + 1);
    }
    return counts;
  }, new Map<string, number>());
  const teamOptions: GroupedFilterOption[] = [
    ...(teamsData?.teams ?? [])
      .filter(({ status }) => status !== 'dismissed')
      .map((team) => ({
        value: team.slug,
        label: team.name,
        group: isAccepted(team.status) ? ('confirmed' as const) : ('suggested' as const),
        count: ownedIn.get(team.slug) ?? 0,
      })),
  ];

  const serviceColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'name',
    sortable: true,
    name: i18n.translate('xpack.nightshift.servicesList.service', { defaultMessage: 'Service' }),
    minWidth: `${NAME_MIN_WIDTH}px`,
    render: (name: string, row: ServiceRow) =>
      row.noRecord ? (
        // Opening a service seen only in the data records it first (once), then shows it.
        <ListName
          name={name}
          onClick={async () => {
            try {
              await recordSeenService.mutateAsync({
                name,
                source: DATA_SOURCE,
                evidence: seenInEvidence(row.signals),
              });
              set(
                { [SERVICE_FLYOUT_PARAM]: name, child: undefined, [FOCUS_FLYOUT_PARAM]: undefined },
                { push: true }
              );
            } catch {
              // The write's toast says what failed.
            }
          }}
          testSubject={`nightshiftObservedService-${name}`}
        />
      ) : (
        <OpenServiceLink service={name} />
      ),
  };
  const stateColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'state',
    sortable: true,
    name: <StateColumnHeader />,
    // Fits the word State and the sort arrows.
    width: '88px',
    align: 'center',
    render: (_state: unknown, row: ServiceRow) => (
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
  const confidenceColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'confidence',
    sortable: true,
    name: i18n.translate('xpack.nightshift.servicesList.confidence', {
      defaultMessage: 'Confidence',
    }),
    width: '120px',
    render: (_confidence: unknown, row: ServiceRow) => (
      <RecordConfidenceIndicator
        confidence={row.confidence}
        testSubject={`nightshiftConfidence-${row.name}`}
      />
    ),
  };
  const seenInColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'signals',
    sortable: true,
    name: i18n.translate('xpack.nightshift.servicesList.seenIn', { defaultMessage: 'Seen in' }),
    width: '140px',
    render: (_signals: unknown, row: ServiceRow) => (
      <SeenInLogos
        seenIn={row.seenIn}
        resolve={resolve}
        testSubject={`nightshiftSeenIn-${row.name}`}
      />
    ),
  };
  const ownerColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'owner',
    sortable: true,
    name: i18n.translate('xpack.nightshift.servicesList.owner', { defaultMessage: 'Owner' }),
    width: '240px',
    // One line: team badge with its state mark, link status, and a freshness warning when stale.
    render: (_owner: unknown, row: ServiceRow) =>
      row.owner ? (
        <EuiFlexGroup
          gutterSize="xs"
          alignItems="center"
          responsive={false}
          wrap={false}
          css={{ minInlineSize: 0, whiteSpace: 'nowrap', '& *': { whiteSpace: 'nowrap' } }}
          data-test-subj={`nightshiftOwnerCell-${row.name}`}
        >
          <EuiFlexItem grow={false} css={{ minInlineSize: 0 }}>
            {(() => {
              const team = (teamsData?.teams ?? []).find(({ slug }) => slug === row.owner?.team);
              const recordState = team ? teamState(team) : undefined;
              return (
                <span title={row.owner!.name} css={oneLine}>
                  <TeamStateBadge state={recordState}>
                    <TeamLink slug={row.owner!.team} name={row.owner!.name} />
                  </TeamStateBadge>
                </span>
              );
            })()}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" css={{ whiteSpace: 'nowrap' }}>
              {row.owner.status === 'suggested' ? (
                <EuiToolTip
                  content={i18n.translate('xpack.nightshift.servicesList.ownerSuggestion', {
                    defaultMessage: 'Suggested owner',
                  })}
                >
                  <EuiIcon
                    type="sparkles"
                    size="s"
                    tabIndex={0}
                    aria-label={i18n.translate('xpack.nightshift.servicesList.ownerSuggestion', {
                      defaultMessage: 'Suggested owner',
                    })}
                    data-test-subj={`nightshiftOwnerLink-${row.name}`}
                  />
                </EuiToolTip>
              ) : (
                <EuiLink
                  onClick={() =>
                    set(
                      {
                        [SERVICE_FLYOUT_PARAM]: row.name,
                        child: undefined,
                        [FOCUS_FLYOUT_PARAM]: undefined,
                      },
                      { push: true, hash: EVIDENCE_HASH }
                    )
                  }
                  data-test-subj={`nightshiftOwnerLink-${row.name}`}
                >
                  {i18n.translate('xpack.nightshift.servicesList.ownerConfirmed', {
                    defaultMessage: 'owner confirmed',
                  })}
                </EuiLink>
              )}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <FreshnessDot
              value={row.owner.name}
              meta={row.service.meta?.owner}
              dotOnly
              onlyWhenStale
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.nightshift.servicesList.noOwner', {
            defaultMessage: 'No owner',
          })}
        </EuiText>
      ),
  };
  const kindColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'kind',
    name: i18n.translate('xpack.nightshift.servicesList.kind', { defaultMessage: 'Kind' }),
    width: '100px',
    render: (kind?: string) => kind ?? '—',
  };
  const telemetryColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'telemetry',
    sortable: true,
    name: TELEMETRY_LABEL,
    width: '200px',
    render: (_telemetry: unknown, row: ServiceRow) => (
      <TelemetryChips
        telemetry={row.telemetry}
        signals={row.signals}
        testSubject={`nightshiftTelemetry-${row.name}`}
      />
    ),
  };
  const toReviewColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'toReview',
    sortable: true,
    name: i18n.translate('xpack.nightshift.servicesList.toReview', {
      defaultMessage: 'To review',
    }),
    width: compact ? '200px' : '24%',
    render: (_count: number, row: ServiceRow) => (
      <ReviewCell
        items={row.reviewItems}
        onOpen={(focus) =>
          set(
            { [SERVICE_FLYOUT_PARAM]: row.name, child: undefined, [FOCUS_FLYOUT_PARAM]: focus },
            { push: true }
          )
        }
        testSubject={`nightshiftReason-${row.name}`}
      />
    ),
  };
  const setOwnerColumn: EuiBasicTableColumn<ServiceRow> = {
    name: '',
    width: '120px',
    render: (row: ServiceRow) =>
      canManage && !row.owner && row.state === 'known' ? (
        <EuiButtonEmpty
          size="s"
          onClick={() => setSettingOwnerOf(row.name)}
          data-test-subj={`nightshiftSetOwner-${row.name}`}
        >
          {i18n.translate('xpack.nightshift.servicesList.setOwner', {
            defaultMessage: 'Set owner',
          })}
        </EuiButtonEmpty>
      ) : null,
  };
  const decideColumn: EuiBasicTableColumn<ServiceRow> = {
    name: '',
    width: compact ? '64px' : '200px',
    render: (row: ServiceRow) =>
      canManage ? (
        <SuggestionRowActions
          compact={compact}
          name={row.name}
          onAdd={() =>
            runDecisions(
              [row],
              (item) => acceptService.mutateAsync(decisionOf(item)),
              () =>
                i18n.translate('xpack.nightshift.servicesList.added', {
                  defaultMessage: 'Added {name}',
                  values: { name: row.name },
                })
            )
          }
          onDismiss={() =>
            runDecisions(
              [row],
              (item) => dismissService.mutateAsync(decisionOf(item)),
              () =>
                i18n.translate('xpack.nightshift.servicesList.dismissed', {
                  defaultMessage: 'Dismissed {name}',
                  values: { name: row.name },
                })
            )
          }
        />
      ) : null,
  };

  // Active rows: confirm what is only known, and reject what is not a service.
  const knownDecideColumn: EuiBasicTableColumn<ServiceRow> = {
    name: '',
    width: '80px',
    render: (row: ServiceRow) =>
      canManage && row.state === 'known' ? (
        <SuggestionRowActions
          verb="confirm"
          name={row.name}
          onAdd={() =>
            runDecisions(
              [row],
              (item) => acceptService.mutateAsync(decisionOf(item)),
              () =>
                i18n.translate('xpack.nightshift.servicesList.confirmed', {
                  defaultMessage: 'Confirmed {name}',
                  values: { name: row.name },
                })
            )
          }
          onDismiss={() =>
            runDecisions(
              [row],
              (item) => dismissService.mutateAsync({ id: item.name }),
              () =>
                i18n.translate('xpack.nightshift.servicesList.rejected', {
                  defaultMessage: 'Rejected {name}',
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
      ? [serviceColumn, stateColumn, confidenceColumn, toReviewColumn, knownDecideColumn]
      : [serviceColumn, stateColumn, confidenceColumn, decideColumn]
    : view === 'known'
      ? [
          serviceColumn,
          stateColumn,
          confidenceColumn,
          seenInColumn,
          kindColumn,
          ownerColumn,
          telemetryColumn,
          toReviewColumn,
          setOwnerColumn,
          knownDecideColumn,
        ]
      : [
          serviceColumn,
          stateColumn,
          confidenceColumn,
          seenInColumn,
          ownerColumn,
          telemetryColumn,
          decideColumn,
        ];

  // Inside a group the column it is grouped by is left out.
  const columnsIn = columns.filter(
    (column) =>
      !(groupBy === 'team' && column === ownerColumn) &&
      !(groupBy === 'state' && column === stateColumn)
  );
  const withSelection = view === 'suggestions' && canManage;
  // Sorted inside each table, so a grouped list sorts inside its groups and keeps their order.
  const tableFor = (items: ServiceRow[], testSubject: string) => (
    // Fixed widths for every column but the name; below their sum the table scrolls sideways
    // rather than squeezing the name.
    <div css={{ overflowX: 'auto' }}>
      <EuiBasicTable<ServiceRow>
        tableLayout="fixed"
        css={{ minWidth: tableMinWidth(columnsIn, withSelection) }}
        key={`${view}-${testSubject}`}
        tableCaption={i18n.translate('xpack.nightshift.servicesList.caption', {
          defaultMessage: 'Services',
        })}
        items={sortRows(items, sort, SERVICE_SORT_KEYS)}
        sorting={{ sort: { field: sort.field as keyof ServiceRow, direction: sort.direction } }}
        onChange={({ sort: next }) =>
          next ? changeSort({ field: String(next.field), direction: next.direction }) : undefined
        }
        itemId="name"
        columns={columnsIn}
        loading={isLoading}
        selection={
          view === 'suggestions' && canManage
            ? {
                // One selection across every group; a service in two groups is one service.
                selected: selected.filter((row) => items.some(({ name }) => name === row.name)),
                onSelectionChange: (picked) =>
                  setSelected((current) => [
                    ...current.filter((row) => !items.some(({ name }) => name === row.name)),
                    ...picked,
                  ]),
              }
            : undefined
        }
        noItemsMessage={
          <>
            {i18n.translate('xpack.nightshift.servicesList.empty', {
              defaultMessage: 'No services match',
            })}
            {inThisView.length > 0 ? (
              <>
                {' '}
                <EuiLink onClick={clearFilters} data-test-subj="nightshiftServicesClearFilters">
                  {i18n.translate('xpack.nightshift.servicesList.clearFilters', {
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
    <div ref={listRef} data-test-subj="nightshiftServicesList" data-compact={compact}>
      <ViewSwitch
        view={view}
        knownCount={known.length}
        suggestionsCount={suggestions.length}
        onChange={switchView}
        testSubject="nightshiftServices"
      />

      <EuiSpacer size="m" />
      {view === 'suggestions' && sameAs.length > 0 ? (
        <>
          <SameAsGroup rows={sameAs} canManage={canManage} testSubject="nightshiftServicesSameAs" />
          <EuiSpacer size="l" />
        </>
      ) : null}
      <SuggestionStrip
        suggestionCount={suggestions.length}
        ownerCount={countGithubServicesNeedingOwner(rows)}
        onReview={
          view === 'known' && known.length > 0 ? () => switchView('suggestions') : undefined
        }
        findOwners={{
          onTalk: ask ? () => ask(askOwnersFromGithub()) : undefined,
          onCopy: () => copy(askOwnersFromGithub(), 'owners'),
        }}
      />
      {view === 'suggestions' && suggestions.length === 0 && !isLoading ? (
        <EmptySuggestions noun="service" discover={discover} />
      ) : view === 'known' && known.length === 0 && !isLoading ? (
        <EmptyKnown
          noun="service"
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
            placeholder={i18n.translate('xpack.nightshift.servicesList.search', {
              defaultMessage: 'Search your services',
            })}
            dropdowns={[
              {
                key: 'team',
                label: i18n.translate('xpack.nightshift.servicesList.team', {
                  defaultMessage: 'Team',
                }),
                value: filters.team,
                options: teamOptions,
                grouped: true,
                optionActions: 'team' as const,
                emptyState: filterEmpty.team,
                isLoading: teamsLoading || isLoading,
              },
              {
                key: 'owner',
                label: OWNER_LABEL,
                value: filters.owner,
                options: [
                  {
                    value: 'has',
                    label: i18n.translate('xpack.nightshift.servicesList.hasOwner', {
                      defaultMessage: 'Has owner',
                    }),
                    count: inThisView.filter((row) => row.owner).length,
                  },
                  {
                    value: 'none',
                    label: i18n.translate('xpack.nightshift.servicesList.noOwnerOption', {
                      defaultMessage: 'No owner',
                    }),
                    count: inThisView.filter((row) => !row.owner).length,
                  },
                ],
              },
              {
                key: 'telemetry',
                label: TELEMETRY_LABEL,
                value: filters.telemetry,
                options: [
                  {
                    value: 'has',
                    label: i18n.translate('xpack.nightshift.servicesList.hasTelemetry', {
                      defaultMessage: 'Has telemetry',
                    }),
                    count: inThisView.filter((row) => row.telemetry.length > 0).length,
                  },
                  {
                    value: 'none',
                    label: i18n.translate('xpack.nightshift.servicesList.noTelemetry', {
                      defaultMessage: 'No telemetry',
                    }),
                    count: inThisView.filter((row) => row.telemetry.length === 0).length,
                  },
                ],
              },
              ...(view === 'known'
                ? [
                    {
                      key: 'review',
                      label: REVIEW_LABEL,
                      value: filters.needsReview ? '1' : undefined,
                      options: reviewDropdown(inThisView.filter((row) => row.toReview > 0).length),
                    },
                  ]
                : []),
            ]}
            extra={
              <>
                <SourceMultiFilter
                  bare
                  options={sourceOptionsFor(inThisView, resolve)}
                  selected={filters.sources ?? []}
                  onChange={set}
                  testSubject="nightshiftServicesFilter-source"
                />
                <ConfidenceFilter
                  rows={inThisView}
                  selected={filters.confidence ?? []}
                  onChange={set}
                  testSubject="nightshiftServicesFilter-confidence"
                />
                <LearnedInFilter
                  runIds={learnedIn.runIds}
                  kinds={learnedIn.kinds}
                  onChange={(runIds, kinds) =>
                    set({ learned_in: runIds.join(','), learned_in_kind: kinds.join(',') })
                  }
                  kindCounts={countByKind(inThisView.map((row) => carrierOf(row.service)))}
                  testSubject="nightshiftServicesFilter-learnedIn"
                />
              </>
            }
            onChange={set}
            testSubject="nightshiftServices"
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
                      (row) => acceptService.mutateAsync(decisionOf(row)),
                      (count) =>
                        i18n.translate('xpack.nightshift.servicesList.addedMany', {
                          defaultMessage:
                            'Added {count, plural, one {# service} other {# services}}',
                          values: { count },
                        })
                    );
                    setSelected([]);
                  }}
                  onDismiss={async () => {
                    await runDecisions(
                      uniqueSelected,
                      (row) => dismissService.mutateAsync(decisionOf(row)),
                      (count) =>
                        i18n.translate('xpack.nightshift.servicesList.dismissedMany', {
                          defaultMessage:
                            'Dismissed {count, plural, one {# service} other {# services}}',
                          values: { count },
                        })
                    );
                    setSelected([]);
                  }}
                  onClear={() => setSelected([])}
                />
              ) : undefined
            }
            summary={i18n.translate('xpack.nightshift.servicesList.showing', {
              defaultMessage: 'Showing {count, plural, one {# service} other {# services}}',
              values: { count: shown.length },
            })}
            groupBy={groupBy}
            options={SERVICE_GROUPS}
            counts={groupCounts}
            onChange={changeGroupBy}
            onExpandAll={() => setOpenGroups(new Set(groups.map(groupKey)))}
            onCollapseAll={() => setOpenGroups(new Set())}
            testSubject="nightshiftServices"
          />
          <EuiSpacer size="s" />
          {groupBy === 'none' ? (
            tableFor(shown, 'nightshiftServicesTable')
          ) : (
            <GroupedSections
              groups={groups}
              groupBy={groupBy}
              renderTable={(group, rows) =>
                tableFor(rows, `nightshiftServicesTable-${group.value ?? 'none'}`)
              }
              onFilter={(value) => set({ [groupBy]: value })}
              sourceIcon={(id) => <SourceIcon type={resolve(id).icon} />}
              onOpenEntry={(slug) => history.push(teamPath(slug))}
              onFilterState={(value, state) =>
                set({ [groupBy === 'state' ? 'state' : groupBy]: value, state })
              }
              open={openGroups}
              setOpen={setOpenGroups}
              testSubject="nightshiftServices"
            />
          )}
        </>
      )}
      {view === 'suggestions' ? (
        <RejectedSection
          items={rejected.map((item) => ({ key: item.name, name: item.name }))}
          canManage={canManage}
          onRestore={({ key }) =>
            runDecisions(
              [key],
              (name) => acceptService.mutateAsync({ id: name }),
              () =>
                i18n.translate('xpack.nightshift.servicesList.restored', {
                  defaultMessage: 'Restored {name}',
                  values: { name: key },
                })
            )
          }
          testSubject="nightshiftServices"
        />
      ) : null}
      {settingOwnerOf ? (
        <SetOwnerFlyout
          name={settingOwnerOf}
          exists={!rows.find(({ name }) => name === settingOwnerOf)?.noRecord}
          onClose={() => setSettingOwnerOf(undefined)}
        />
      ) : null}
      <OwnershipFlyouts />
    </div>
  );
};
