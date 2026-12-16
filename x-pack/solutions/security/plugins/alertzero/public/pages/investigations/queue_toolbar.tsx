/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { OnTimeChangeProps } from '@elastic/eui';
import {
  EuiButton,
  EuiButtonIcon,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSuperDatePicker,
  EuiToolTip,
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
import { MultiSelectFilter } from './multi_select_filter';
import { QUEUE_STATUSES, SEVERITY_FILTER_VALUES, type QueueFilters } from './queue_state';
import { isAtNow, moveTimeRange, resolveTimeRange, type TimeRangeMove } from './time_range';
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

const SEARCH_MIN_WIDTH = 160;

const TIME_CONTROLS: ReadonlyArray<{ move: TimeRangeMove; iconType: string; label: string }> = [
  { move: 'previous', iconType: 'chevronSingleLeft', label: FILTERS.previousRange },
  { move: 'zoomOut', iconType: 'magnifyMinus', label: FILTERS.zoomOut },
  { move: 'next', iconType: 'chevronSingleRight', label: FILTERS.nextRange },
];

/** The queue's search box, filters, creation-time range and Save view button. */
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

  const statusOptions = useMemo(() => getStatusOptions(facets), [facets]);
  const severityOptions = useMemo(() => getSeverityOptions(facets), [facets]);
  const pendingOptions = useMemo(
    () => getPendingProposalOptions(filters.proposalCategory, facets),
    [facets, filters.proposalCategory]
  );
  const pendingSelection = useMemo(() => getPendingProposalSelection(filters), [filters]);
  const entityOptions = useMemo(
    () => getEntityOptions(filters.entity, facets),
    [facets, filters.entity]
  );
  const assigneeSelection = useMemo(
    () => toAssigneeSelection(filters.assignee, currentUser?.uid),
    [currentUser?.uid, filters.assignee]
  );
  const assigneeOptions = useMemo(
    () =>
      getAssigneeOptions({
        selected: assigneeSelection,
        facets,
        profiles: assigneeProfiles,
        currentUser,
      }),
    [assigneeProfiles, assigneeSelection, currentUser, facets]
  );

  const onTimeChange = useCallback(
    ({ start, end, isInvalid }: OnTimeChangeProps) => {
      if (!isInvalid) {
        onChange({ createdFrom: start, createdTo: end });
      }
    },
    [onChange]
  );

  const onMoveTimeRange = useCallback(
    (move: TimeRangeMove) => {
      const range = resolveTimeRange(filters.createdFrom, filters.createdTo);
      if (range) {
        onChange(moveTimeRange(range, move));
      }
    },
    [filters.createdFrom, filters.createdTo, onChange]
  );
  // Nothing is later than now, so a window that reaches it has no next one.
  const isNextDisabled = useMemo(() => {
    const range = resolveTimeRange(filters.createdFrom, filters.createdTo);
    return !range || isAtNow(range);
  }, [filters.createdFrom, filters.createdTo]);

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
      <EuiFlexItem css={{ minWidth: SEARCH_MIN_WIDTH }}>
        <EuiFieldSearch
          fullWidth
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
        <EuiFilterGroup>
          <MultiSelectFilter
            label={FILTERS.status}
            options={statusOptions}
            selected={filters.status}
            onChange={(selected) =>
              onChange({ status: QUEUE_STATUSES.filter((status) => selected.includes(status)) })
            }
            data-test-subj="alertzeroInvestigationsStatusFilter"
          />
          <MultiSelectFilter
            label={FILTERS.severity}
            options={severityOptions}
            selected={filters.severity}
            onChange={(selected) =>
              onChange({
                severity: SEVERITY_FILTER_VALUES.filter((severity) => selected.includes(severity)),
              })
            }
            data-test-subj="alertzeroInvestigationsSeverityFilter"
          />
          <MultiSelectFilter
            label={FILTERS.scope}
            options={entityOptions}
            selected={filters.entity}
            onChange={(selected) => onChange({ entity: selected })}
            searchPlaceholder={FILTERS.searchEntities}
            data-test-subj="alertzeroInvestigationsEntityFilter"
          />
          <MultiSelectFilter
            label={FILTERS.pendingProposals}
            options={pendingOptions}
            selected={pendingSelection}
            onChange={(selected) => onChange(toPendingProposalFilters(selected, filters))}
            data-test-subj="alertzeroInvestigationsPendingProposalsFilter"
          />
          <MultiSelectFilter
            label={FILTERS.assignee}
            options={assigneeOptions}
            selected={assigneeSelection}
            onChange={(selected) => onChange({ assignee: selected })}
            searchPlaceholder={FILTERS.searchUsers}
            data-test-subj="alertzeroInvestigationsAssigneeFilter"
          />
        </EuiFilterGroup>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiSuperDatePicker
          start={filters.createdFrom}
          end={filters.createdTo}
          onTimeChange={onTimeChange}
          showUpdateButton={false}
          width="auto"
          data-test-subj="alertzeroInvestigationsCreatedRange"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFlexGroup
          gutterSize="xs"
          alignItems="center"
          responsive={false}
          role="group"
          aria-label={FILTERS.timeControls}
        >
          {TIME_CONTROLS.map(({ move, iconType, label }) => (
            <EuiFlexItem key={move} grow={false}>
              <EuiToolTip content={label} disableScreenReaderOutput>
                <EuiButtonIcon
                  display="base"
                  size="m"
                  color="text"
                  iconType={iconType}
                  aria-label={label}
                  onClick={() => onMoveTimeRange(move)}
                  isDisabled={move === 'next' && isNextDisabled}
                  data-test-subj={`alertzeroInvestigationsTimeRange-${move}`}
                />
              </EuiToolTip>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          iconType="save"
          onClick={onSaveView}
          data-test-subj="alertzeroInvestigationsSaveView"
        >
          {FILTERS.saveView}
        </EuiButton>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
