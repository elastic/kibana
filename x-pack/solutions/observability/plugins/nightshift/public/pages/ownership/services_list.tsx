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
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { SEEN_IN_ELASTICSEARCH } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import { SERVICE_FLYOUT_PARAM, teamPath } from '../../common/ownership_urls';
import type { GroupedFilterOption } from '../../components/ui/grouped_filter';
import { TeamLink } from '../../components/ui/team_link';
import {
  useOwnershipApiActions,
  useOwnershipServices,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { ManageWithApiButton } from './api_flyout';
import { DATA_SOURCE_NAME, useConnectedSources } from './connected_sources';
import { FreshnessDot } from './freshness';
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
  tableMinWidth,
  useListLayout,
  useUrlParams,
} from './list_controls';
import {
  buildServiceRows,
  filterServiceRows,
  inView,
  parseView,
  suggestionCountsBySource,
  type ServiceFilters,
  type ServiceRow,
} from './ownership_model';
import { OwnershipFlyouts } from './ownership_flyouts';
import { DATA_SOURCE, seenInEvidence, seenInTooltip } from './seen_in_data';
import { GroupedSections, ResultsToolbar, SourceIcon, groupKey } from './grouped_sections';
import { NEEDS_REVIEW_TOOLTIP_SERVICES, ReviewCell } from './review_cell';
import {
  SERVICE_GROUPS,
  groupRows,
  parseGroupBy,
  readStoredGroupBy,
  storeGroupBy,
  valueCounts,
  type GroupBy,
} from './grouping';
import { SetOwnerFlyout } from './set_owner_flyout';
import { SeenInLogos, SourceMultiFilter, sourceOptionsFor } from './seen_in_sources';
import { STATE_LABELS, StateMark, stateMarkLabel } from './state_badge';
import { ASK_LIST_MAX, askOwnersForServices } from './ask_missing';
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

const IN_DATA = i18n.translate('xpack.nightshift.servicesList.inData', {
  defaultMessage: 'In data',
});
const NOT_IN_DATA = i18n.translate('xpack.nightshift.servicesList.notInData', {
  defaultMessage: 'Not in data',
});
const UNOWNED = i18n.translate('xpack.nightshift.servicesList.unowned', {
  defaultMessage: 'Unowned',
});

/** A service name that opens its flyout over the list it is in, with the id in the URL. */
export const OpenServiceLink = ({ service }: { service: string }) => {
  const { set } = useUrlParams();
  return (
    <ListName
      name={service}
      onClick={() => set({ [SERVICE_FLYOUT_PARAM]: service, child: undefined }, { push: true })}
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
export const ServicesList = () => {
  const { canManage } = getNightshiftCapabilities(
    useKibana().services.application.capabilities.nightshift
  );
  const { data, isLoading } = useOwnershipServices();
  const { acceptService, dismissService, recordSeenService } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const { toConnector, resolve } = useConnectedSources();
  const history = useHistory();
  const { params, set } = useUrlParams();
  const { ref: listRef, compact } = useListLayout();
  const [selected, setSelected] = useState<ServiceRow[]>([]);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [settingOwnerOf, setSettingOwnerOf] = useState<string>();
  const view = parseView(params.get('view'));
  const filters: ServiceFilters = {
    needsReview: params.get('review') === '1',
    unowned: params.get('unowned') === '1',
    state: (['confirmed', 'seen_in_data', 'suggested'] as const).find(
      (state) => state === params.get('state')
    ),
    team: params.get('team') ?? undefined,
    sources: params.get('source')?.split(',').filter(Boolean),
    matchAll: params.get('match') === 'all',
    inData: params.get('data') === 'in' ? 'in' : params.get('data') === 'out' ? 'out' : undefined,
    query: params.get('q') ?? '',
  };
  const rows = useMemo(
    () => buildServiceRows(data?.services ?? [], toConnector),
    [data, toConnector]
  );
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

  const teamOptions: GroupedFilterOption[] = [
    ...inThisView
      .reduce((teams, row) => {
        if (row.owner) {
          const entry = teams.get(row.owner.team) ?? {
            name: row.owner.name,
            confirmed: row.owner.status !== 'suggested',
            count: 0,
          };
          teams.set(row.owner.team, { ...entry, count: entry.count + 1 });
        }
        return teams;
      }, new Map<string, { name: string; confirmed: boolean; count: number }>())
      .entries(),
  ].map(([value, { name, confirmed, count }]) => ({
    value,
    label: name,
    group: confirmed ? 'confirmed' : 'suggested',
    count,
    badge: <StateMark state={confirmed ? 'confirmed' : 'suggested'} />,
  }));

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
              set({ [SERVICE_FLYOUT_PARAM]: name, child: undefined }, { push: true });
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
    name: i18n.translate('xpack.nightshift.servicesList.state', { defaultMessage: 'State' }),
    nameTooltip: {
      content: i18n.translate('xpack.nightshift.ownershipPages.stateKey', {
        defaultMessage: 'Solid green tick: confirmed. Dashed circle: suggested, not confirmed yet.',
      }),
    },
    width: '72px',
    align: 'center',
    render: (_state: unknown, row: ServiceRow) => (
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
        <EuiFlexItem grow={false}>
          <StateMark
            state={row.state}
            label={stateMarkLabel({
              state: row.state,
              lastSet: row.lastSet,
              sources: row.connectors.map((id) => resolve(id).name),
            })}
          />
        </EuiFlexItem>
        {row.state !== 'confirmed' && row.sourceIds.includes(SEEN_IN_ELASTICSEARCH) ? (
          // Suggested because the name is in the data: the data's logo says where from.
          <EuiFlexItem grow={false} data-test-subj={`nightshiftStateFromData-${row.name}`}>
            <EuiToolTip content={DATA_SOURCE_NAME} disableScreenReaderOutput>
              <EuiIcon
                type={resolve(SEEN_IN_ELASTICSEARCH).icon}
                size="s"
                aria-label={DATA_SOURCE_NAME}
              />
            </EuiToolTip>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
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
        dataLine={row.signals.length > 0 ? seenInTooltip(row.signals) : undefined}
        testSubject={`nightshiftSeenIn-${row.name}`}
      />
    ),
  };
  const ownerColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'owner',
    sortable: true,
    name: i18n.translate('xpack.nightshift.servicesList.owner', { defaultMessage: 'Owner' }),
    width: '240px',
    // One line: the team (cut with an ellipsis), its mark, and a dot only when it is not current.
    render: (_owner: unknown, row: ServiceRow) =>
      row.owner ? (
        <EuiFlexGroup
          gutterSize="xs"
          alignItems="center"
          responsive={false}
          wrap={false}
          css={{ minInlineSize: 0 }}
          data-test-subj={`nightshiftOwnerCell-${row.name}`}
        >
          <EuiFlexItem grow={false} css={{ minInlineSize: 0 }}>
            <span title={row.owner.name} css={oneLine}>
              <TeamLink slug={row.owner.team} name={row.owner.name} />
            </span>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <StateMark
              state={row.owner.status === 'suggested' ? 'suggested' : 'confirmed'}
              label={stateMarkLabel({
                state: row.owner.status === 'suggested' ? 'suggested' : 'confirmed',
                lastSet: row.service.meta?.owner?.last_set,
              })}
            />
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
    field: 'telemetryNames',
    sortable: true,
    name: i18n.translate('xpack.nightshift.servicesList.telemetry', {
      defaultMessage: 'Telemetry',
    }),
    width: '160px',
    truncateText: true,
    render: (names: string[]) =>
      names.length > 0 ? (
        names.join(', ')
      ) : (
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.nightshift.servicesList.notSeen', {
            defaultMessage: 'Not seen',
          })}
        </EuiText>
      ),
  };
  const toReviewColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'toReview',
    sortable: true,
    name: i18n.translate('xpack.nightshift.servicesList.toReview', {
      defaultMessage: 'To review',
    }),
    width: compact ? '200px' : '340px',
    render: (_count: number, row: ServiceRow) => (
      <ReviewCell
        items={row.reviewItems}
        canManage={canManage}
        onOpen={() => set({ [SERVICE_FLYOUT_PARAM]: row.name, child: undefined }, { push: true })}
        testSubject={`nightshiftReason-${row.name}`}
      />
    ),
  };
  const setOwnerColumn: EuiBasicTableColumn<ServiceRow> = {
    name: '',
    width: '120px',
    render: (row: ServiceRow) =>
      canManage && !row.owner && row.state === 'seen_in_data' ? (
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

  // Narrow (beside a flyout): the name, the state and what to review; the rest comes back after.
  const columns = compact
    ? view === 'known'
      ? [serviceColumn, stateColumn, toReviewColumn]
      : [serviceColumn, stateColumn, decideColumn]
    : view === 'known'
      ? [
          serviceColumn,
          stateColumn,
          seenInColumn,
          kindColumn,
          ownerColumn,
          telemetryColumn,
          toReviewColumn,
          setOwnerColumn,
        ]
      : [serviceColumn, stateColumn, ownerColumn, telemetryColumn, decideColumn];

  // Inside a group the column it is grouped by is left out.
  const columnsIn = columns.filter(
    (column) =>
      !(groupBy === 'team' && column === ownerColumn) &&
      !(groupBy === 'state' && column === stateColumn)
  );
  const withSelection = view === 'suggestions' && canManage;
  const unownedNames = shown.filter((row) => !row.owner).map(({ name }) => name);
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
        noItemsMessage={i18n.translate('xpack.nightshift.servicesList.empty', {
          defaultMessage: 'No services match',
        })}
        data-test-subj={testSubject}
        data-compact={compact}
      />
    </div>
  );

  return (
    <div ref={listRef} data-test-subj="nightshiftServicesList" data-compact={compact}>
      <EuiFlexGroup gutterSize="s" justifyContent="spaceBetween" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <ViewSwitch
            view={view}
            knownCount={known.length}
            suggestionsCount={suggestions.length}
            onChange={switchView}
            testSubject="nightshiftServices"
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
                />
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <ManageWithApiButton target={{ entity: 'service' }} compact={compact} />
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
          noun="service"
          total={suggestions.length}
          counts={sourceCounts}
          onReview={() => switchView('suggestions')}
        />
      ) : (
        <>
          <ListFilterBar
            query={filters.query ?? ''}
            placeholder={i18n.translate('xpack.nightshift.servicesList.search', {
              defaultMessage: 'Search services, owners or telemetry names',
            })}
            toggles={[
              ...(view === 'known'
                ? [
                    {
                      key: 'review',
                      label: NEEDS_REVIEW_LABEL,
                      isOn: Boolean(filters.needsReview),
                      count: inThisView.filter((row) => row.toReview > 0).length,
                      tooltip: NEEDS_REVIEW_TOOLTIP_SERVICES,
                    },
                  ]
                : []),
              {
                key: 'unowned',
                label: UNOWNED,
                isOn: Boolean(filters.unowned),
                count: inThisView.filter((row) => !row.owner).length,
              },
              {
                key: 'data',
                value: 'in',
                label: IN_DATA,
                isOn: filters.inData === 'in',
                count: inThisView.filter((row) => row.sourceIds.includes(SEEN_IN_ELASTICSEARCH))
                  .length,
              },
              {
                key: 'data',
                value: 'out',
                label: NOT_IN_DATA,
                isOn: filters.inData === 'out',
                count: inThisView.filter((row) => !row.sourceIds.includes(SEEN_IN_ELASTICSEARCH))
                  .length,
              },
            ]}
            dropdowns={[
              {
                key: 'team',
                label: i18n.translate('xpack.nightshift.servicesList.team', {
                  defaultMessage: 'Team',
                }),
                value: filters.team,
                options: [],
                grouped: teamOptions,
              },
            ]}
            extra={
              <SourceMultiFilter
                options={sourceOptionsFor(inThisView, resolve)}
                selected={filters.sources ?? []}
                matchAll={Boolean(filters.matchAll)}
                onChange={set}
                testSubject="nightshiftServicesFilter-source"
              />
            }
            onChange={set}
            testSubject="nightshiftServices"
          />
          <EuiSpacer size="m" />
          <ResultsToolbar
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
          {filters.unowned && unownedNames.length > 0 ? (
            <AskListShortcut
              label={i18n.translate('xpack.nightshift.servicesList.askOwners', {
                defaultMessage:
                  'Ask Nightshift to find owners for these {count, plural, one {# service} other {# services}}',
                values: { count: Math.min(unownedNames.length, ASK_LIST_MAX) },
              })}
              message={askOwnersForServices(unownedNames)}
              testSubject="nightshiftAskOwners"
            />
          ) : null}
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
              onFilter={(value) => set({ [groupBy === 'state' ? 'state' : groupBy]: value })}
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
