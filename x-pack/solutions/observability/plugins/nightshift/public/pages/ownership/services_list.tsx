/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
  type EuiBasicTableColumn,
} from '@elastic/eui';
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
import { useConnectedSources } from './connected_sources';
import { FreshnessDot } from './freshness';
import {
  AddSelectedButton,
  EmptyKnown,
  SuggestionRowActions,
  SuggestionsBanner,
  ViewSwitch,
} from './known_suggestions';
import { NEEDS_REVIEW_LABEL, ListFilterBar, useUrlParams } from './list_controls';
import {
  buildServiceRows,
  filterServiceRows,
  inView,
  parseView,
  suggestionCountsBySource,
  type ServiceFilters,
  type ServiceRow,
} from './ownership_model';
import { ServiceFlyoutFromUrl } from './service_flyout';
import { DATA_SOURCE, SIGNAL_LABELS, seenInEvidence, sortSignals } from './seen_in_data';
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
import { OwnershipStateBadge, STATE_LABELS } from './state_badge';
import { useRunDecisions } from './use_run_decisions';
import {
  WIKI_FILTER_LABEL,
  WIKI_FILTER_OPTIONS,
  WikiCountCell,
  parseWikiFilter,
} from './wiki_count';

const UNOWNED = i18n.translate('xpack.nightshift.servicesList.unowned', {
  defaultMessage: 'Unowned',
});

/** A service name that opens its flyout over the list it is in, with the id in the URL. */
export const OpenServiceLink = ({ service }: { service: string }) => {
  const { set } = useUrlParams();
  return (
    <EuiLink
      onClick={() => set({ [SERVICE_FLYOUT_PARAM]: service })}
      data-test-subj={`nightshiftOpenService-${service}`}
    >
      {service}
    </EuiLink>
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
  const { toConnector, optionsFor, resolve } = useConnectedSources();
  const history = useHistory();
  const { params, set } = useUrlParams();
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
    source: params.get('source') ?? undefined,
    wiki: parseWikiFilter(params.get('wiki')),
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
    badge: <OwnershipStateBadge state={confirmed ? 'confirmed' : 'suggested'} />,
  }));

  const serviceColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'name',
    name: i18n.translate('xpack.nightshift.servicesList.service', { defaultMessage: 'Service' }),
    render: (name: string, row: ServiceRow) =>
      row.noRecord ? (
        // Opening a service seen only in the data records it first (once), then shows it.
        <EuiLink
          onClick={async () => {
            try {
              await recordSeenService.mutateAsync({
                name,
                source: DATA_SOURCE,
                evidence: seenInEvidence(row.signals),
              });
              set({ [SERVICE_FLYOUT_PARAM]: name });
            } catch {
              // The write's toast says what failed.
            }
          }}
          data-test-subj={`nightshiftObservedService-${name}`}
        >
          {name}
        </EuiLink>
      ) : (
        <OpenServiceLink service={name} />
      ),
  };
  const stateColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'state',
    name: i18n.translate('xpack.nightshift.servicesList.state', { defaultMessage: 'State' }),
    width: '170px',
    render: (_state: unknown, row: ServiceRow) => (
      <OwnershipStateBadge
        state={row.state}
        lastSet={row.lastSet}
        seenAt={row.seenAt}
        signals={row.signals}
        connectors={row.connectors}
      />
    ),
  };
  const seenInColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'signals',
    name: i18n.translate('xpack.nightshift.servicesList.seenIn', { defaultMessage: 'Seen in' }),
    render: (_signals: unknown, row: ServiceRow) =>
      row.signals.length > 0 ? (
        <EuiFlexGroup gutterSize="xs" responsive={false} wrap={false}>
          {sortSignals(row.signals).map((signal) => (
            <EuiFlexItem grow={false} key={signal.type}>
              <EuiBadge color="hollow" data-test-subj={`nightshiftSeenChip-${signal.type}`}>
                {SIGNAL_LABELS[signal.type] ?? signal.type}
              </EuiBadge>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      ) : (
        '—'
      ),
  };
  const ownerColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'owner',
    name: i18n.translate('xpack.nightshift.servicesList.owner', { defaultMessage: 'Owner' }),
    render: (_owner: unknown, row: ServiceRow) =>
      row.owner ? (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <TeamLink slug={row.owner.team} name={row.owner.name} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <OwnershipStateBadge
              state={row.owner.status === 'suggested' ? 'suggested' : 'confirmed'}
              lastSet={row.service.meta?.owner?.last_set}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <FreshnessDot value={row.owner.name} meta={row.service.meta?.owner} />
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
  const wikiColumn: EuiBasicTableColumn<ServiceRow> = {
    field: 'wikiCount',
    name: WIKI_FILTER_LABEL,
    width: '120px',
    align: 'right',
    render: (_count: unknown, row: ServiceRow) =>
      row.noRecord ? (
        '—'
      ) : (
        <WikiCountCell
          count={row.wikiCount}
          byType={row.wikiByType}
          filter={{ service: row.name }}
        />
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
    name: i18n.translate('xpack.nightshift.servicesList.telemetry', {
      defaultMessage: 'Telemetry',
    }),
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
    name: i18n.translate('xpack.nightshift.servicesList.toReview', {
      defaultMessage: 'To review',
    }),
    width: '340px',
    render: (_count: number, row: ServiceRow) => (
      <ReviewCell
        items={row.reviewItems}
        canManage={canManage}
        onAccept={(reason) => acceptService.mutate({ id: row.name, team: reason.team })}
        onOpen={() => set({ [SERVICE_FLYOUT_PARAM]: row.name })}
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
    width: '200px',
    render: (row: ServiceRow) =>
      canManage ? (
        <SuggestionRowActions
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

  const columns =
    view === 'known'
      ? [
          serviceColumn,
          stateColumn,
          seenInColumn,
          kindColumn,
          ownerColumn,
          telemetryColumn,
          wikiColumn,
          toReviewColumn,
          setOwnerColumn,
        ]
      : [serviceColumn, stateColumn, ownerColumn, telemetryColumn, wikiColumn, decideColumn];

  // Inside a group the column it is grouped by is left out.
  const columnsIn = columns.filter(
    (column) =>
      !(groupBy === 'team' && column === ownerColumn) &&
      !(groupBy === 'state' && column === stateColumn)
  );
  const tableFor = (items: ServiceRow[], testSubject: string) => (
    <EuiBasicTable<ServiceRow>
      key={`${view}-${testSubject}`}
      tableCaption={i18n.translate('xpack.nightshift.servicesList.caption', {
        defaultMessage: 'Services',
      })}
      items={items}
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
    />
  );

  return (
    <div data-test-subj="nightshiftServicesList">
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
              <ManageWithApiButton target={{ entity: 'service' }} />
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
              {
                key: 'wiki',
                label: WIKI_FILTER_LABEL,
                value: filters.wiki,
                options: WIKI_FILTER_OPTIONS,
              },
              {
                key: 'source',
                label: i18n.translate('xpack.nightshift.servicesList.source', {
                  defaultMessage: 'Source',
                }),
                value: filters.source,
                options: optionsFor(inThisView),
              },
            ]}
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
      <ServiceFlyoutFromUrl />
    </div>
  );
};
