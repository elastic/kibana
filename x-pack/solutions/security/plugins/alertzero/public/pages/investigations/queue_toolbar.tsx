/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiToolTip,
  useIsWithinBreakpoints,
} from '@elastic/eui';
import type { InvestigationFacets } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import {
  getAssigneeOptions,
  getEntityOptions,
  getPendingProposalOptions,
  getPendingProposalSelection,
  getSeverityOptions,
  getStatusOptions,
  toAssigneeSelection,
  toPendingProposalFilters,
  type AssigneeProfile,
} from './filter_options';
import { MultiSelectFilter, type FilterOptionsListProps } from './multi_select_filter';
import { QUEUE_STATUSES, SEVERITY_FILTER_VALUES, type QueueFilters } from './queue_state';
import { QueueTimeRangePicker } from './queue_time_range_picker';
import { FILTERS } from './translations';

export interface QueueToolbarProps {
  filters: QueueFilters;
  facets?: InvestigationFacets;
  /** Profiles of the users the assignee filter lists. */
  assigneeProfiles: readonly AssigneeProfile[];
  currentUser?: AssigneeProfile;
  onChange: (filters: Partial<QueueFilters>) => void;
  onSaveView: () => void;
}

/**
 * The search box keeps at least this width; past it, the controls after it wrap onto the next line,
 * like Kibana's search bar.
 */
const SEARCH_MIN_WIDTH = 240;

/**
 * Save view keeps to the end of its row, apart from the time controls when they wrap with it, like
 * Refresh in Kibana's search bar. On a single row the search box takes the free space first.
 */
const SAVE_VIEW_ITEM_CSS = { marginInlineStart: 'auto' } as const;

type ToolbarFilter = FilterOptionsListProps & { id: string };

/** The queue's search box, filters, creation-time range and Save view button, on one row. */
export const QueueToolbar: React.FC<QueueToolbarProps> = ({
  filters,
  facets,
  assigneeProfiles,
  currentUser,
  onChange,
  onSaveView,
}) => {
  // The box holds what is being typed; the URL holds what was searched. A view or Back changes
  // the URL under the box, which then follows it.
  const [searchText, setSearchText] = useState(filters.query);
  useEffect(() => setSearchText(filters.query), [filters.query]);
  const onSearch = useCallback((value: string) => onChange({ query: value.trim() }), [onChange]);

  const assigneeSelection = useMemo(
    () => toAssigneeSelection(filters.assignee, currentUser?.uid),
    [currentUser?.uid, filters.assignee]
  );

  const toolbarFilters = useMemo(
    (): ToolbarFilter[] => [
      {
        id: 'status',
        label: FILTERS.status,
        options: getStatusOptions(facets),
        selected: filters.status,
        onChange: (selected) =>
          onChange({ status: QUEUE_STATUSES.filter((status) => selected.includes(status)) }),
        'data-test-subj': 'alertzeroInvestigationsStatusFilter',
      },
      {
        id: 'scope',
        label: FILTERS.scope,
        options: getEntityOptions(filters.entity, facets),
        selected: filters.entity,
        onChange: (selected) => onChange({ entity: selected }),
        searchPlaceholder: FILTERS.searchEntities,
        'data-test-subj': 'alertzeroInvestigationsEntityFilter',
      },
      {
        id: 'severity',
        label: FILTERS.severity,
        options: getSeverityOptions(facets),
        selected: filters.severity,
        onChange: (selected) =>
          onChange({
            severity: SEVERITY_FILTER_VALUES.filter((severity) => selected.includes(severity)),
          }),
        'data-test-subj': 'alertzeroInvestigationsSeverityFilter',
      },
      {
        id: 'pendingProposals',
        label: FILTERS.pendingProposals,
        options: getPendingProposalOptions(filters.proposalCategory, facets),
        selected: getPendingProposalSelection(filters),
        onChange: (selected) => onChange(toPendingProposalFilters(selected, filters)),
        'data-test-subj': 'alertzeroInvestigationsPendingProposalsFilter',
      },
      {
        id: 'assignee',
        label: FILTERS.assignee,
        options: getAssigneeOptions({
          selected: assigneeSelection,
          facets,
          profiles: assigneeProfiles,
          currentUser,
        }),
        selected: assigneeSelection,
        onChange: (selected) => onChange({ assignee: selected }),
        searchPlaceholder: FILTERS.searchUsers,
        'data-test-subj': 'alertzeroInvestigationsAssigneeFilter',
      },
    ],
    [assigneeProfiles, assigneeSelection, currentUser, facets, filters, onChange]
  );

  // Kibana's search bar: on small screens the range shows its short form and the action its icon.
  const isSmallScreen = useIsWithinBreakpoints(['xs', 's']);

  const onTimeChange = useCallback(
    (createdFrom: string, createdTo: string) => onChange({ createdFrom, createdTo }),
    [onChange]
  );

  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      wrap
      data-test-subj="alertzeroInvestigationsToolbar"
    >
      <EuiFlexItem css={{ minWidth: SEARCH_MIN_WIDTH }}>
        <EuiFieldSearch
          fullWidth
          compressed
          placeholder={FILTERS.searchPlaceholder}
          aria-label={FILTERS.searchPlaceholder}
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          onSearch={onSearch}
          isClearable
          maxLength={256}
          data-test-subj="alertzeroInvestigationsSearch"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFilterGroup compressed>
          {toolbarFilters.map(({ id, ...filter }) => (
            <MultiSelectFilter key={id} {...filter} />
          ))}
        </EuiFilterGroup>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <QueueTimeRangePicker
          from={filters.createdFrom}
          to={filters.createdTo}
          collapsed={isSmallScreen}
          onChange={onTimeChange}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={SAVE_VIEW_ITEM_CSS}>
        {isSmallScreen ? (
          <EuiToolTip content={FILTERS.saveView} disableScreenReaderOutput>
            <EuiButtonIcon
              display="base"
              size="s"
              iconType="save"
              aria-label={FILTERS.saveView}
              onClick={onSaveView}
              data-test-subj="alertzeroInvestigationsSaveView"
            />
          </EuiToolTip>
        ) : (
          <EuiButton size="s" onClick={onSaveView} data-test-subj="alertzeroInvestigationsSaveView">
            {FILTERS.saveView}
          </EuiButton>
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
