/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  EuiBadge,
  EuiBasicTable,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiSpacer,
  EuiText,
  EuiTextBlockTruncate,
  useEuiTheme,
  type Criteria,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import {
  buildNightshiftInvestigationFlyoutShareUrl,
  clearNightshiftInvestigationIdParam,
  getNightshiftInvestigationIdFromSearch,
  setNightshiftInvestigationIdParam,
} from '../../common/url_params';
import { InvestigationCardActions } from '../../components/entities/investigation/investigation_card_actions';
import { FilterPopover } from '../../components/ui/filter_popover';
import { useOwnershipServices, useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { NO_TEAM_VALUE } from '../../components/ui/team_filter';
import { SetTeamButton } from '../../components/ui/set_team_button';
import { useUpdateInvestigationTeam } from '../../data/investigations/use_update_investigation_team';
import { ServicesCell } from '../../components/ui/service_link';
import type { InvestigationServiceRole } from '../../components/ui/investigation_services';
import type { InvestigationTeamRole } from '../../components/ui/investigation_teams';
import { TeamCell } from '../../components/ui/team_cell';
import { getCausalServices, getImpactedServices } from '../../components/ui/investigation_services';
import {
  InvestigationServiceFilter,
  InvestigationTeamFilter,
  matchesServiceFilter,
  matchesTeamFilter,
} from './investigation_filters';
import { ResizableHeader, useColumnWidths } from './resizable_columns';

/** The lists stay fresh five minutes and do not refetch on every refocus. */
const LIST_CACHE = { staleTimeMs: 5 * 60_000, refetchOnWindowFocus: false } as const;
const COLUMN_WIDTHS_KEY = 'nightshift.investigations.columnWidths';
/** Name is the column that matters: it is never narrower than this. */
const NAME_MIN_WIDTH = 320;
import { useFlyoutShareUrlCustomAction } from '../../components/ui/flyout_share_url_button';
import { SeverityBadge, SIGNIFICANT_EVENT_SEVERITY } from '../../components/ui/severity_badge';
import { NightshiftTimeRangePicker } from '../../components/ui/time_range_picker';
import { matchesInvestigationUpdatedAtRange } from '../../data/investigations/investigation_time_range';
import {
  buildInvestigationsSearch,
  INVESTIGATIONS_SEVERITY_OPTIONS,
  INVESTIGATIONS_STATE_OPTIONS,
  parseInvestigationsSearch,
  type InvestigationsSeverityFilter,
  type InvestigationsStateFilter,
  type InvestigationsUrlState,
} from '../../data/investigations/investigations_url';
import { useFetchAllInvestigations } from '../../data/investigations/use_fetch_investigations';
import { useKibana } from '../../hooks/use_kibana';
import { InvestigationsActivity } from './investigations_activity';
import { InvestigationsHeatmap } from './investigations_heatmap';
import {
  buildHeatmapSeries,
  NO_SERVICE_ROW,
  OTHER_ROW,
  teamServiceRowKeys,
} from './investigations_heatmap_series';
import {
  DEFAULT_INVESTIGATIONS_TABLE_SORT,
  isInvestigationsTableSortField,
  sortInvestigationsForTable,
  type InvestigationsTableSort,
} from './investigations_table_sort';

const SEVERITY_FILTER_LABEL = i18n.translate(
  'xpack.nightshift.investigationsPage.severityFilterLabel',
  { defaultMessage: 'Severity' }
);

const STATE_FILTER_LABEL = i18n.translate('xpack.nightshift.investigationsPage.stateFilterLabel', {
  defaultMessage: 'State',
});

const TEAM_ROLE_LABEL = i18n.translate('xpack.nightshift.investigationsPage.teamRoleLabel', {
  defaultMessage: 'Team column',
});
const SERVICE_ROLE_LABEL = i18n.translate('xpack.nightshift.investigationsPage.serviceRoleLabel', {
  defaultMessage: 'Service column',
});
const TEAM_ROLE_LABELS: Record<InvestigationTeamRole, string> = {
  responsible: i18n.translate('xpack.nightshift.investigationsPage.teamRoleResponsible', {
    defaultMessage: 'Responsible',
  }),
  impacted: i18n.translate('xpack.nightshift.investigationsPage.teamRoleImpacted', {
    defaultMessage: 'Impacted',
  }),
};
const SERVICE_ROLE_LABELS: Record<InvestigationServiceRole, string> = {
  causal: i18n.translate('xpack.nightshift.investigationsPage.serviceRoleCausal', {
    defaultMessage: 'Causal',
  }),
  impacted: i18n.translate('xpack.nightshift.investigationsPage.serviceRoleImpacted', {
    defaultMessage: 'Impacted',
  }),
};
const TEAM_ROLES: readonly InvestigationTeamRole[] = ['responsible', 'impacted'];
const SERVICE_ROLES: readonly InvestigationServiceRole[] = ['causal', 'impacted'];

const STATE_FILTER_LABELS: Record<InvestigationsStateFilter, string> = {
  open: i18n.translate('xpack.nightshift.investigationsPage.stateOpen', {
    defaultMessage: 'Open',
  }),
  closed: i18n.translate('xpack.nightshift.investigationsPage.stateClosed', {
    defaultMessage: 'Closed',
  }),
};

/** List state only — `in_progress` is a Home label; those rows are Open here. */
const investigationState = (investigation: InvestigationSummary): InvestigationsStateFilter => {
  if (investigation.metadata.status === 'closed') {
    return 'closed';
  }
  return 'open';
};

/** Same badge colors as the State column in the table. */
const stateLabel = (
  state: InvestigationsStateFilter
): { label: string; color: 'default' | 'success' } => {
  switch (state) {
    case 'closed':
      return { label: 'Closed', color: 'success' };
    case 'open':
      return { label: 'Open', color: 'default' };
  }
};

const matchesSeverity = (
  investigation: InvestigationSummary,
  severity: InvestigationsSeverityFilter[]
): boolean => {
  if (severity.length === 0) {
    return true;
  }
  const value: InvestigationsSeverityFilter = investigation.metadata.severity ?? 'none';
  return severity.includes(value);
};

const matchesState = (
  investigation: InvestigationSummary,
  state: InvestigationsStateFilter[]
): boolean => {
  if (state.length === 0) {
    return true;
  }
  return state.includes(investigationState(investigation));
};

/**
 * Rows of every status in the one list call, so the time picker can filter client-side. The
 * server caps a page at MAX_INVESTIGATIONS_PAGE_SIZE (100).
 */
const INVESTIGATIONS_PAGE_FETCH_SIZE = 100;

const NO_TEAM_RECORDS: Array<{ slug: string; name: string }> = [];

export function InvestigationsPage(): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const { agentBuilder } = useKibana().services;
  const { setTeam } = useUpdateInvestigationTeam();
  const [selectedRows, setSelectedRows] = useState<InvestigationSummary[]>([]);
  const tableRef = useRef<EuiBasicTable<InvestigationSummary>>(null);
  const history = useHistory();
  const { search } = useLocation();
  const urlState = useMemo(() => parseInvestigationsSearch(search), [search]);
  const [draftQuery, setDraftQuery] = useState(urlState.query);
  const [sort, setSort] = useState<InvestigationsTableSort>(DEFAULT_INVESTIGATIONS_TABLE_SORT);
  const selectedInvestigationId = useMemo(
    () => getNightshiftInvestigationIdFromSearch(search),
    [search]
  );

  // Each filter change is its own history entry, so Back returns to the previous query. Opening
  // and closing the flyout replace the entry instead, so they do not crowd that history.
  const replaceUrl = useCallback(
    (next: InvestigationsUrlState) => {
      const params = new URLSearchParams(buildInvestigationsSearch(next).replace(/^\?/, ''));
      // Keep an open flyout across filter changes.
      if (selectedInvestigationId) {
        setNightshiftInvestigationIdParam(params, selectedInvestigationId);
      }
      const nextSearch = params.toString();
      if (nextSearch === new URLSearchParams(history.location.search).toString()) {
        return;
      }
      history.push({ search: nextSearch });
    },
    [history, selectedInvestigationId]
  );

  // Back and Forward change the URL without the search box knowing.
  useEffect(() => {
    setDraftQuery(urlState.query);
  }, [urlState.query]);

  // One request for every status, newest update first; the groups are split client-side, and
  // severity/state/time (last update) are filtered client-side too.
  const list = useFetchAllInvestigations({
    query: urlState.query || undefined,
    // With a column picked the match is made here, in that column; the server knows the whole list.
    services: urlState.serviceRole?.length ? undefined : urlState.service,
    sortField: 'updated_at',
    perPage: INVESTIGATIONS_PAGE_FETCH_SIZE,
    ...LIST_CACHE,
  });

  const allListed = useMemo(
    () => [...list.inProgress, ...list.open, ...list.closed],
    [list.closed, list.inProgress, list.open]
  );
  const { data: ownershipTeamData } = useOwnershipTeams({
    enabled: (urlState.team?.length ?? 0) > 0,
  });
  const ownershipTeams = ownershipTeamData?.teams ?? NO_TEAM_RECORDS;
  const filteredByAttributes = useMemo(
    () =>
      allListed.filter(
        (investigation) =>
          matchesSeverity(investigation, urlState.severity) &&
          matchesState(investigation, urlState.state) &&
          // Responsible OR affected, so it is matched here: the list API's team filter only
          // knows the responsible teams. Like the rest, it covers the rows listed (capped).
          matchesTeamFilter(
            investigation.metadata,
            urlState.team,
            ownershipTeams,
            urlState.teamRole
          ) &&
          matchesServiceFilter(investigation.metadata, urlState.service, urlState.serviceRole)
      ),
    [
      allListed,
      urlState.severity,
      urlState.state,
      urlState.team,
      urlState.teamRole,
      urlState.service,
      urlState.serviceRole,
      ownershipTeams,
    ]
  );

  // With a team picked and the chart grouped by service, the rows are that team's known and
  // confirmed services, even those with no investigations, ten at a time (or fifty).
  const pickedTeams = useMemo(
    () => (urlState.team ?? []).filter((team) => team !== NO_TEAM_VALUE),
    [urlState.team]
  );
  const teamServices = urlState.groupBy === 'service' && pickedTeams.length > 0;
  const { data: ownershipServiceData } = useOwnershipServices({ enabled: teamServices });
  const [rowPage, setRowPage] = useState({ offset: 0, size: 10 });
  const pagingKey = `${urlState.groupBy}|${pickedTeams.join(',')}|${(urlState.service ?? []).join(',')}`;
  useEffect(() => setRowPage((page) => ({ ...page, offset: 0 })), [pagingKey]);
  const fixedKeys = useMemo(
    () =>
      teamServices
        ? teamServiceRowKeys({
            services: ownershipServiceData?.services ?? [],
            teams: pickedTeams,
            investigations: filteredByAttributes,
          })
        : undefined,
    [teamServices, ownershipServiceData?.services, pickedTeams, filteredByAttributes]
  );

  const heatmapSeries = useMemo(
    () =>
      buildHeatmapSeries({
        investigations: filteredByAttributes,
        rangeFrom: urlState.rangeFrom,
        rangeTo: urlState.rangeTo,
        rows: urlState.groupBy === 'service' ? 'service' : 'severity',
        ...(fixedKeys
          ? { fixedRows: { keys: fixedKeys, offset: rowPage.offset, limit: rowPage.size } }
          : {}),
      }),
    [
      filteredByAttributes,
      fixedKeys,
      rowPage,
      urlState.groupBy,
      urlState.rangeFrom,
      urlState.rangeTo,
    ]
  );
  const total = heatmapSeries.totalRows ?? 0;

  const rows = useMemo(() => {
    const inRange = filteredByAttributes.filter((investigation) =>
      matchesInvestigationUpdatedAtRange(investigation, urlState.rangeFrom, urlState.rangeTo)
    );
    return sortInvestigationsForTable(inRange, sort);
  }, [filteredByAttributes, sort, urlState.rangeFrom, urlState.rangeTo]);

  // One bulk action per investigation, using the same call as setting a team on one.
  const setTeamOnSelected = useCallback(
    async (team: string) => {
      const targets = selectedRows;
      for (const investigation of targets) {
        await setTeam(investigation.id, team);
      }
      tableRef.current?.clearSelection();
      setSelectedRows([]);
    },
    [selectedRows, setTeam]
  );

  const handleTableChange = useCallback(({ sort: nextSort }: Criteria<InvestigationSummary>) => {
    if (!nextSort || !isInvestigationsTableSortField(nextSort.field)) {
      return;
    }
    setSort({ field: nextSort.field, direction: nextSort.direction });
  }, []);

  const openInvestigation = useCallback(
    (investigation: InvestigationSummary) => {
      const params = new URLSearchParams(history.location.search);
      setNightshiftInvestigationIdParam(params, investigation.id);
      history.replace({ search: params.toString() });
    },
    [history]
  );

  const handleFlyoutClose = useCallback(() => {
    const params = new URLSearchParams(history.location.search);
    clearNightshiftInvestigationIdParam(params);
    history.replace({ search: params.toString() });
  }, [history]);

  const getInvestigationShareUrl = useCallback(
    () =>
      selectedInvestigationId
        ? buildNightshiftInvestigationFlyoutShareUrl(selectedInvestigationId)
        : window.location.href,
    [selectedInvestigationId]
  );
  const shareInvestigationAction = useFlyoutShareUrlCustomAction(getInvestigationShareUrl);

  // Same as Home: `?investigationId=` opens the Agent Builder conversation details flyout.
  useEffect(() => {
    if (!selectedInvestigationId || !agentBuilder) {
      return;
    }
    let closeFlyout: (() => void) | undefined;
    let isCancelled = false;
    void agentBuilder
      .openConversationDetails({
        conversationId: selectedInvestigationId,
        trailingActions: [shareInvestigationAction],
        onClose: () => {
          if (!isCancelled) {
            handleFlyoutClose();
          }
        },
      })
      .then((close) => {
        if (isCancelled) {
          close();
        } else {
          closeFlyout = close;
        }
      });
    return () => {
      isCancelled = true;
      closeFlyout?.();
    };
  }, [agentBuilder, handleFlyoutClose, selectedInvestigationId, shareInvestigationAction]);

  const { widths, setWidth, reset, isCustomized } = useColumnWidths(COLUMN_WIDTHS_KEY);
  // A dragged width wins; otherwise the column sizes to its content.
  const widthOf = (id: string, fallback: number) => `${widths[id] ?? fallback}px`;
  const resizable = (id: string, label: string) => (
    <ResizableHeader id={id} label={label} onResize={setWidth} />
  );
  const columns: Array<EuiBasicTableColumn<InvestigationSummary>> = [
    {
      field: 'title',
      name: resizable(
        'name',
        i18n.translate('xpack.nightshift.investigationsPage.nameColumn', {
          defaultMessage: 'Name',
        })
      ),
      // The most important column: it takes the room the others leave, never under 320px, and
      // cuts with an ellipsis only at the end of its two lines.
      ...(widths.name ? { width: `${widths.name}px` } : {}),
      minWidth: `${NAME_MIN_WIDTH}px`,
      sortable: true,
      render: (title: string, investigation: InvestigationSummary) => {
        const label = title || investigation.id;
        const summary = investigation.metadata.summary;
        return (
          <div
            data-test-subj={`nightshiftInvestigationsPageOpen-${investigation.id}`}
            css={css`
              padding-block: ${euiTheme.size.s};
              min-width: 0;
            `}
          >
            <EuiText size="s">
              <EuiTextBlockTruncate lines={2} cloneElement>
                <strong title={label}>{label}</strong>
              </EuiTextBlockTruncate>
            </EuiText>
            {summary ? (
              <EuiText size="xs" color="subdued">
                <EuiTextBlockTruncate lines={2} title={summary}>
                  {summary}
                </EuiTextBlockTruncate>
              </EuiText>
            ) : null}
          </div>
        );
      },
    },
    {
      field: 'state',
      name: resizable(
        'state',
        i18n.translate('xpack.nightshift.investigationsPage.stateColumn', {
          defaultMessage: 'State',
        })
      ),
      width: widthOf('state', 100),
      sortable: true,
      // Synthetic field for sorting — value comes from demo archive + status, not the API row.
      render: (_value: unknown, investigation: InvestigationSummary) => {
        const state = stateLabel(investigationState(investigation));
        return <EuiBadge color={state.color}>{state.label}</EuiBadge>;
      },
    },
    {
      field: 'severity',
      name: resizable(
        'severity',
        i18n.translate('xpack.nightshift.investigationsPage.severityColumn', {
          defaultMessage: 'Severity',
        })
      ),
      width: widthOf('severity', 110),
      sortable: true,
      render: (_value: unknown, investigation: InvestigationSummary) => (
        <SeverityBadge severity={investigation.metadata.severity} textSize="s" />
      ),
    },
    ...(['responsible', 'impacted'] as const).map(
      (role): EuiBasicTableColumn<InvestigationSummary> => ({
        field: 'metadata',
        name: resizable(
          `${role}Teams`,
          role === 'responsible'
            ? i18n.translate('xpack.nightshift.investigationsPage.responsibleTeamsColumn', {
                defaultMessage: 'Responsible teams',
              })
            : i18n.translate('xpack.nightshift.investigationsPage.impactedTeamsColumn', {
                defaultMessage: 'Impacted teams',
              })
        ),
        width: widthOf(`${role}Teams`, 150),
        truncateText: true,
        render: (_value: unknown, investigation: InvestigationSummary) => (
          <TeamCell metadata={investigation.metadata} role={role} />
        ),
      })
    ),
    ...(['causal', 'impacted'] as const).map((role): EuiBasicTableColumn<InvestigationSummary> => ({
      name: resizable(
        `${role}Services`,
        role === 'causal'
          ? i18n.translate('xpack.nightshift.investigationsPage.causalServicesColumn', {
              defaultMessage: 'Causal services',
            })
          : i18n.translate('xpack.nightshift.investigationsPage.impactedServicesColumn', {
              defaultMessage: 'Impacted services',
            })
      ),
      width: widthOf(`${role}Services`, 170),
      truncateText: true,
      render: (investigation: InvestigationSummary) => {
        const services =
          role === 'causal'
            ? getCausalServices(investigation.metadata)
            : getImpactedServices(investigation.metadata);
        return services.length ? <ServicesCell services={services} /> : null;
      },
    })),
    {
      field: 'updated_at',
      name: resizable(
        'updated',
        i18n.translate('xpack.nightshift.investigationsPage.updatedColumn', {
          defaultMessage: 'Last updated',
        })
      ),
      width: widthOf('updated', 120),
      sortable: true,
      render: (updatedAt: string) => <FormattedRelative value={updatedAt} />,
    },
    {
      name: '',
      width: '100px',
      render: (investigation: InvestigationSummary) => (
        <div onClick={(event) => event.stopPropagation()} role="presentation">
          <InvestigationCardActions investigation={investigation} />
        </div>
      ),
    },
  ];

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      responsive={false}
      css={css`
        margin-top: ${euiTheme.size.s};
        padding-bottom: calc(${euiTheme.size.xxl} * 1.5);
        width: 100%;
        min-width: 0;
      `}
    >
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={2}>
          <EuiFieldSearch
            data-test-subj="nightshiftInvestigationsPageSearch"
            placeholder={i18n.translate('xpack.nightshift.investigationsPage.searchPlaceholder', {
              defaultMessage: 'Search',
            })}
            value={draftQuery}
            onChange={(event) => setDraftQuery(event.target.value)}
            onSearch={(value) => replaceUrl({ ...urlState, query: value })}
            isClearable
            fullWidth
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFilterGroup>
            <FilterPopover
              label={SEVERITY_FILTER_LABEL}
              options={INVESTIGATIONS_SEVERITY_OPTIONS}
              selected={urlState.severity}
              counts={undefined}
              getLabel={(value) =>
                value === 'none'
                  ? i18n.translate('xpack.nightshift.investigationsPage.severityNone', {
                      defaultMessage: 'None',
                    })
                  : SIGNIFICANT_EVENT_SEVERITY[value].label
              }
              // Same as Observability alerts: colored severity badge, not a text icon.
              getPrepend={(value) =>
                value === 'none' ? (
                  <EuiHealth color={euiTheme.colors.textSubdued} />
                ) : (
                  <EuiBadge color={SIGNIFICANT_EVENT_SEVERITY[value].color} aria-hidden />
                )
              }
              onChange={(severity) => replaceUrl({ ...urlState, severity })}
              testSubject="nightshiftInvestigationsPageSeverity"
            />
            <FilterPopover
              label={STATE_FILTER_LABEL}
              options={INVESTIGATIONS_STATE_OPTIONS}
              selected={urlState.state}
              counts={undefined}
              getLabel={(value) => STATE_FILTER_LABELS[value]}
              getPrepend={(value) => <EuiBadge color={stateLabel(value).color} aria-hidden />}
              onChange={(state) => replaceUrl({ ...urlState, state })}
              testSubject="nightshiftInvestigationsPageState"
            />
          </EuiFilterGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFilterGroup>
            <InvestigationTeamFilter
              bare
              selected={urlState.team ?? []}
              onChange={(team) => replaceUrl({ ...urlState, team })}
              testSubject="nightshiftInvestigationsPageTeam"
            />
            <FilterPopover
              label={TEAM_ROLE_LABEL}
              options={TEAM_ROLES}
              selected={urlState.teamRole ?? []}
              counts={undefined}
              getLabel={(value) => TEAM_ROLE_LABELS[value]}
              onChange={(teamRole) => replaceUrl({ ...urlState, teamRole })}
              testSubject="nightshiftInvestigationsPageTeamRole"
            />
            <InvestigationServiceFilter
              bare
              selected={urlState.service ?? []}
              onChange={(service) => replaceUrl({ ...urlState, service })}
              testSubject="nightshiftInvestigationsPageService"
            />
            <FilterPopover
              label={SERVICE_ROLE_LABEL}
              options={SERVICE_ROLES}
              selected={urlState.serviceRole ?? []}
              counts={undefined}
              getLabel={(value) => SERVICE_ROLE_LABELS[value]}
              onChange={(serviceRole) => replaceUrl({ ...urlState, serviceRole })}
              testSubject="nightshiftInvestigationsPageServiceRole"
            />
          </EuiFilterGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <NightshiftTimeRangePicker
            start={urlState.rangeFrom}
            end={urlState.rangeTo}
            onChange={({ start, end }) =>
              replaceUrl({ ...urlState, rangeFrom: start, rangeTo: end })
            }
            showRefreshButton
            data-test-subj="nightshiftInvestigationsPageTimePicker"
          />
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="s" />

      <InvestigationsActivity
        groupBy={urlState.groupBy ?? 'severity'}
        onGroupByChange={(groupBy) =>
          replaceUrl({ ...urlState, groupBy: groupBy === 'service' ? 'service' : undefined })
        }
        heatmap={
          <InvestigationsHeatmap
            series={heatmapSeries}
            groupBy={urlState.groupBy ?? 'severity'}
            paging={
              fixedKeys
                ? {
                    offset: rowPage.offset,
                    size: rowPage.size,
                    total,
                    onNext: () =>
                      setRowPage((page) => ({
                        ...page,
                        offset: page.offset + page.size >= total ? 0 : page.offset + page.size,
                      })),
                    onPrevious: () =>
                      setRowPage((page) => ({
                        ...page,
                        offset: Math.max(0, page.offset - page.size),
                      })),
                    onSizeChange: (size) => setRowPage({ offset: 0, size }),
                  }
                : undefined
            }
            // A square sets the page's own filters and the time range, so the filter bar always
            // says what the list shows: Severity when grouped by severity, Service when by service.
            onSelect={(selection) => {
              if (!selection) {
                return;
              }
              const range = {
                rangeFrom: new Date(selection.start).toISOString(),
                rangeTo: new Date(selection.end).toISOString(),
              };
              replaceUrl(
                urlState.groupBy === 'service'
                  ? {
                      ...urlState,
                      ...(selection.rowKey === NO_SERVICE_ROW || selection.rowKey === OTHER_ROW
                        ? {}
                        : { service: [selection.rowKey] }),
                      ...range,
                    }
                  : {
                      ...urlState,
                      severity: [selection.rowKey as InvestigationsSeverityFilter],
                      ...range,
                    }
              );
            }}
          />
        }
      />

      <EuiSpacer size="s" />

      {selectedRows.length > 0 ? (
        <EuiFlexGroup
          gutterSize="m"
          alignItems="center"
          responsive={false}
          data-test-subj="nightshiftInvestigationsBulkBar"
        >
          <EuiFlexItem grow={false}>
            <EuiText size="s">
              {i18n.translate('xpack.nightshift.investigationsPage.selectedCount', {
                defaultMessage: '{count} selected',
                values: { count: selectedRows.length },
              })}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <SetTeamButton
              onSelect={(team) => void setTeamOnSelected(team)}
              testSubject="nightshiftInvestigationsBulkSetTeam"
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}

      {isCustomized ? (
        <EuiFlexGroup justifyContent="flexEnd" responsive={false} gutterSize="none">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="refresh"
              onClick={reset}
              data-test-subj="nightshiftInvestigationsResetWidths"
            >
              {i18n.translate('xpack.nightshift.investigationsPage.resetWidths', {
                defaultMessage: 'Reset column widths',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}

      <div
        css={css`
          /* Beside the flyout the table scrolls sideways rather than squeezing Name. */
          width: 100%;
          min-width: 0;
          overflow-x: auto;
          th {
            position: relative;
          }
        `}
      >
        <EuiBasicTable
          ref={tableRef}
          data-test-subj="nightshiftInvestigationsPageTable"
          itemId="id"
          selection={{
            onSelectionChange: setSelectedRows,
            selectable: () => true,
            selectableMessage: () => '',
          }}
          items={rows}
          columns={columns}
          tableLayout="fixed"
          sorting={{
            sort: sort as unknown as {
              field: keyof InvestigationSummary;
              direction: 'asc' | 'desc';
            },
          }}
          onChange={handleTableChange}
          rowProps={(investigation) => ({
            isSelected: investigation.id === selectedInvestigationId,
            'data-test-subj': `nightshiftInvestigationsPageRow-${investigation.id}`,
            onClick: (event: React.MouseEvent) => {
              // Selecting a row or acting on a team is not opening the investigation.
              if ((event.target as HTMLElement).closest('input, button, label, .euiBadge')) {
                return;
              }
              openInvestigation(investigation);
            },
          })}
          noItemsMessage={i18n.translate('xpack.nightshift.investigationsPage.empty', {
            defaultMessage: 'No investigations match these filters',
          })}
        />
      </div>
    </EuiFlexGroup>
  );
}
