/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiFieldSearch,
  EuiFilterGroup,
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
import { BulkEditTagsModal } from '../../components/ui/bulk_edit_tags_modal';
import { TagBadges } from '../../components/ui/tag_badges';
import { useUpdateInvestigationTags } from '../../data/investigations/use_update_investigation_tags';
import { ServiceLink } from '../../components/ui/service_link';
import { TagsFilter } from '../../components/ui/tags_filter';
import { TeamCell } from '../../components/ui/team_cell';
import { TeamFilter } from '../../components/ui/team_filter';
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
import { useFetchInvestigations } from '../../data/investigations/use_fetch_investigations';
import { useKibana } from '../../hooks/use_kibana';
import { InvestigationsActivity, useActivityView } from './investigations_activity';
import { InvestigationsHeatmap } from './investigations_heatmap';
import { InvestigationsHistogram } from './investigations_histogram';
import { buildHeatmapSeries } from './investigations_heatmap_series';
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

/** Enough rows for the Investigations table so the time picker can filter client-side. */
const INVESTIGATIONS_PAGE_FETCH_SIZE = 100;

export function InvestigationsPage(): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const { agentBuilder } = useKibana().services;
  const { updateTags, bulkUpdateTags, setTeam } = useUpdateInvestigationTags();
  const [selectedRows, setSelectedRows] = useState<InvestigationSummary[]>([]);
  const [isBulkTagsOpen, setIsBulkTagsOpen] = useState(false);
  const history = useHistory();
  const { search } = useLocation();
  const urlState = useMemo(() => parseInvestigationsSearch(search), [search]);
  const [draftQuery, setDraftQuery] = useState(urlState.query);
  const [chartType, setChartTypeState] = useActivityView();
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

  // Newest-by-update first; severity/state/time (last update) filtered client-side for the demo.
  const openList = useFetchInvestigations({
    inProgress: false,
    status: 'open',
    query: urlState.query || undefined,
    tags: urlState.tag,
    teams: urlState.team,
    services: urlState.service,
    sortField: 'updated_at',
    perPage: INVESTIGATIONS_PAGE_FETCH_SIZE,
  });
  const closedList = useFetchInvestigations({
    inProgress: false,
    status: 'closed',
    query: urlState.query || undefined,
    tags: urlState.tag,
    teams: urlState.team,
    services: urlState.service,
    sortField: 'updated_at',
    perPage: INVESTIGATIONS_PAGE_FETCH_SIZE,
  });
  const inProgressList = useFetchInvestigations({
    inProgress: true,
    status: 'open',
    query: urlState.query || undefined,
    tags: urlState.tag,
    teams: urlState.team,
    services: urlState.service,
    sortField: 'updated_at',
  });

  const filteredByAttributes = useMemo(() => {
    const seen = new Set<string>();
    const combined: InvestigationSummary[] = [];
    for (const list of [inProgressList, openList, closedList]) {
      for (const investigation of list.investigations) {
        if (seen.has(investigation.id)) {
          continue;
        }
        seen.add(investigation.id);
        combined.push(investigation);
      }
    }
    return combined.filter(
      (investigation) =>
        matchesSeverity(investigation, urlState.severity) &&
        matchesState(investigation, urlState.state)
    );
  }, [
    closedList.investigations,
    inProgressList.investigations,
    openList.investigations,
    urlState.severity,
    urlState.state,
  ]);

  const heatmapSeries = useMemo(
    () =>
      buildHeatmapSeries({
        investigations: filteredByAttributes,
        rangeFrom: urlState.rangeFrom,
        rangeTo: urlState.rangeTo,
        rows: 'severity',
      }),
    [filteredByAttributes, urlState.rangeFrom, urlState.rangeTo]
  );

  const rows = useMemo(() => {
    const inRange = filteredByAttributes.filter((investigation) =>
      matchesInvestigationUpdatedAtRange(investigation, urlState.rangeFrom, urlState.rangeTo)
    );
    return sortInvestigationsForTable(inRange, sort);
  }, [filteredByAttributes, sort, urlState.rangeFrom, urlState.rangeTo]);

  const stateOf = useCallback(
    (investigation: InvestigationSummary) => investigationState(investigation),
    []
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

  const columns: Array<EuiBasicTableColumn<InvestigationSummary>> = [
    {
      field: 'title',
      name: i18n.translate('xpack.nightshift.investigationsPage.nameColumn', {
        defaultMessage: 'Name',
      }),
      // Match detections: title + subdued summary, truncated when the flyout narrows the page.
      truncateText: true,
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
            {investigation.metadata.services?.length ? (
              <EuiText size="xs" data-test-subj="nightshiftInvestigationsPageServices">
                {investigation.metadata.services.map((service, index) => (
                  <React.Fragment key={service}>
                    {index > 0 ? ', ' : null}
                    <ServiceLink service={service} size="xs" />
                  </React.Fragment>
                ))}
              </EuiText>
            ) : null}
          </div>
        );
      },
    },
    {
      field: 'state',
      name: i18n.translate('xpack.nightshift.investigationsPage.stateColumn', {
        defaultMessage: 'State',
      }),
      width: '120px',
      sortable: true,
      // Synthetic field for sorting — value comes from demo archive + status, not the API row.
      render: (_value: unknown, investigation: InvestigationSummary) => {
        const state = stateLabel(investigationState(investigation));
        return <EuiBadge color={state.color}>{state.label}</EuiBadge>;
      },
    },
    {
      field: 'severity',
      name: i18n.translate('xpack.nightshift.investigationsPage.severityColumn', {
        defaultMessage: 'Severity',
      }),
      width: '100px',
      sortable: true,
      render: (_value: unknown, investigation: InvestigationSummary) => (
        <SeverityBadge severity={investigation.metadata.severity} textSize="s" />
      ),
    },
    {
      field: 'metadata',
      name: i18n.translate('xpack.nightshift.investigationsPage.teamColumn', {
        defaultMessage: 'Team',
      }),
      width: '160px',
      render: (_value: unknown, investigation: InvestigationSummary) => (
        <TeamCell
          metadata={investigation.metadata}
          onAccept={(team) => void setTeam(investigation.id, team)}
        />
      ),
    },
    {
      field: 'metadata',
      name: i18n.translate('xpack.nightshift.investigationsPage.tagsColumn', {
        defaultMessage: 'Tags',
      }),
      width: '240px',
      render: (_value: unknown, investigation: InvestigationSummary) => (
        <TagBadges
          tags={investigation.metadata.tags}
          suggestedTags={investigation.metadata.suggested_tags}
          evidence={investigation.metadata.tag_evidence}
          onConfirm={(tag) => void updateTags(investigation.id, { add: [tag] })}
          onDismiss={(tag) => void updateTags(investigation.id, { remove: [tag] })}
        />
      ),
    },
    {
      field: 'updated_at',
      name: i18n.translate('xpack.nightshift.investigationsPage.updatedColumn', {
        defaultMessage: 'Last updated',
      }),
      width: '140px',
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
            compressed
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFilterGroup compressed>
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
            <TeamFilter
              selected={urlState.team ?? []}
              onChange={(team) => replaceUrl({ ...urlState, team })}
              testSubject="nightshiftInvestigationsPageTeam"
            />
            <TagsFilter
              selected={urlState.tag ?? []}
              onChange={(tag) => replaceUrl({ ...urlState, tag })}
              testSubject="nightshiftInvestigationsPageTags"
            />
          </EuiFilterGroup>
        </EuiFlexItem>
        {(urlState.service ?? []).map((service) => (
          <EuiFlexItem grow={false} key={service}>
            <EuiBadge
              color="hollow"
              iconType="cross"
              iconSide="right"
              iconOnClick={() =>
                replaceUrl({
                  ...urlState,
                  service: (urlState.service ?? []).filter((candidate) => candidate !== service),
                })
              }
              iconOnClickAriaLabel={i18n.translate(
                'xpack.nightshift.investigationsPage.removeServiceFilter',
                { defaultMessage: 'Remove service filter {service}', values: { service } }
              )}
              data-test-subj={`nightshiftInvestigationsPageService-${service}`}
            >
              {i18n.translate('xpack.nightshift.investigationsPage.serviceFilter', {
                defaultMessage: 'Service: {service}',
                values: { service },
              })}
            </EuiBadge>
          </EuiFlexItem>
        ))}
        <EuiFlexItem grow={false}>
          <NightshiftTimeRangePicker
            start={urlState.rangeFrom}
            end={urlState.rangeTo}
            onChange={({ start, end }) =>
              replaceUrl({ ...urlState, rangeFrom: start, rangeTo: end })
            }
            data-test-subj="nightshiftInvestigationsPageTimePicker"
          />
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="s" />

      <InvestigationsActivity
        view={chartType}
        onViewChange={setChartTypeState}
        heatmap={
          <InvestigationsHeatmap
            series={heatmapSeries}
            // A square sets the page's own filters, Severity and the time range, like dragging
            // across the bar chart, so the filter bar always says what the list shows.
            onSelect={(selection) => {
              if (!selection) {
                return;
              }
              replaceUrl({
                ...urlState,
                severity: [selection.rowKey as InvestigationsSeverityFilter],
                rangeFrom: new Date(selection.start).toISOString(),
                rangeTo: new Date(selection.end).toISOString(),
              });
            }}
          />
        }
        bar={
          <InvestigationsHistogram
            investigations={filteredByAttributes}
            rangeFrom={urlState.rangeFrom}
            rangeTo={urlState.rangeTo}
            breakdown="severity"
            onTimeRangeChange={({ from, to }) =>
              replaceUrl({ ...urlState, rangeFrom: from, rangeTo: to })
            }
            onSeverityFilter={(severity) => replaceUrl({ ...urlState, severity: [severity] })}
            onStateFilter={(state) => replaceUrl({ ...urlState, state: [state] })}
            stateOf={stateOf}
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
            <EuiButton
              size="s"
              iconType="tag"
              onClick={() => setIsBulkTagsOpen(true)}
              data-test-subj="nightshiftInvestigationsBulkEditTags"
            >
              {i18n.translate('xpack.nightshift.investigationsPage.editTags', {
                defaultMessage: 'Edit tags',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
      {isBulkTagsOpen ? (
        <BulkEditTagsModal
          count={selectedRows.length}
          onApply={(change) =>
            bulkUpdateTags(
              selectedRows.map(({ id }) => id),
              change
            )
          }
          onClose={() => setIsBulkTagsOpen(false)}
        />
      ) : null}

      <div
        css={css`
          /* Let the table shrink beside the flyout instead of overflowing the page. */
          width: 100%;
          min-width: 0;
          overflow: hidden;
        `}
      >
        <EuiBasicTable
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
              // Selecting a row or acting on a tag is not opening the investigation.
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
