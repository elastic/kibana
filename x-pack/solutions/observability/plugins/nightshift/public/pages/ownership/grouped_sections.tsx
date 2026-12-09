/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { GROUP_PAGE_SIZE, GroupCard, StackedBar } from '../../components/ui/group_accordion';
import { PopoverSelect } from '../knowledge/popover_select';
import type { GroupBy, GroupableRow, RowGroup } from './grouping';
import type { KnownState } from './ownership_model';
import { ConfidenceMeter } from '../knowledge/wiki/confidence_indicator';
import type { RecordConfidenceLevel } from './confidence';
import { STATE_LABELS, StateMark } from './state_badge';

const OPTION_LABELS: Record<GroupBy, string> = {
  none: i18n.translate('xpack.nightshift.grouping.none', { defaultMessage: 'None' }),
  team: i18n.translate('xpack.nightshift.grouping.team', { defaultMessage: 'Team' }),
  source: i18n.translate('xpack.nightshift.grouping.source', { defaultMessage: 'Source' }),
  state: i18n.translate('xpack.nightshift.grouping.state', { defaultMessage: 'State' }),
  confidence: i18n.translate('xpack.nightshift.grouping.confidence', {
    defaultMessage: 'Confidence',
  }),
};

/** "Group by: Team", with how many values each option would make over the rows shown. */
export const GroupByMenu = ({
  value,
  options,
  counts,
  onChange,
  testSubject,
}: {
  value: GroupBy;
  options: readonly GroupBy[];
  counts: Record<GroupBy, number>;
  onChange: (value: GroupBy) => void;
  testSubject: string;
}) => (
  <PopoverSelect<GroupBy>
    label={i18n.translate('xpack.nightshift.grouping.groupBy', { defaultMessage: 'Group by' })}
    options={options.map((option) => ({
      value: option,
      label: OPTION_LABELS[option],
      // The number of values is a small badge, not words in the label.
      badge: option === 'none' ? undefined : counts[option],
    }))}
    value={value}
    onChange={onChange}
    testSubject={testSubject}
  />
);

export const groupKey = <Row extends GroupableRow>(group: RowGroup<Row>) =>
  group.value ?? '__none__';
const STATES: KnownState[] = ['confirmed', 'known', 'suggested'];

const STATE_ICONS: Record<KnownState, string> = {
  confirmed: 'checkCircleFill',
  known: 'checkCircle',
  suggested: 'dashedCircle',
};

/**
 * Rows in a card per group, closed until opened, in the wiki's group look. The group's name
 * filters the list to that value. `renderTable` draws one group's rows (ten, then "Show N more").
 */
export const GroupedSections = <Row extends GroupableRow>({
  groups,
  groupBy,
  renderTable,
  onFilter,
  onOpenEntry,
  onFilterState,
  sourceIcon,
  open,
  setOpen,
  testSubject,
}: {
  groups: Array<RowGroup<Row>>;
  groupBy: GroupBy;
  renderTable: (group: RowGroup<Row>, rows: Row[]) => React.ReactNode;
  onFilter: (value: string) => void;
  /** Teams have a page of their own: a group by team gets an "Open team" icon. */
  onOpenEntry?: (value: string) => void;
  /** A state count on a group row: that value and that state, together. */
  onFilterState?: (value: string, state: KnownState) => void;
  sourceIcon: (id: string) => React.ReactNode;
  open: Set<string>;
  setOpen: React.Dispatch<React.SetStateAction<Set<string>>>;
  testSubject: string;
}) => {
  const { euiTheme } = useEuiTheme();
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const colors: Record<KnownState, string> = {
    confirmed: euiTheme.colors.success,
    known: euiTheme.colors.primary,
    suggested: euiTheme.colors.borderBaseProminent,
  };
  const toggle = (key: string, isOpen: boolean) =>
    setOpen((current) => {
      const next = new Set(current);
      if (isOpen) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  return (
    <div data-test-subj={`${testSubject}Groups`}>
      {groups.map((group) => {
        const key = groupKey(group);
        const expanded = showAll.has(key);
        const rows = expanded ? group.rows : group.rows.slice(0, GROUP_PAGE_SIZE);
        const icon =
          groupBy === 'source' && group.value ? (
            sourceIcon(group.value)
          ) : groupBy === 'team' && group.value ? (
            <EuiIcon type="users" aria-hidden />
          ) : groupBy === 'state' && group.value ? (
            <StateMark state={group.value as KnownState} />
          ) : groupBy === 'confidence' && group.value ? (
            <ConfidenceMeter level={group.value as RecordConfidenceLevel} />
          ) : undefined;
        const items =
          groupBy === 'state' || groupBy === 'confidence'
            ? []
            : STATES.filter((state) => (group.states[state] ?? 0) > 0).map((state) => ({
                key: state,
                icon: STATE_ICONS[state],
                label: `${group.states[state]} ${STATE_LABELS[state].toLowerCase()}`,
                count: group.states[state] ?? 0,
                onClick:
                  group.value && onFilterState
                    ? () => onFilterState(group.value!, state)
                    : undefined,
                testSubject: `${testSubject}Chip-${key}-${state}`,
              }));
        return (
          <GroupCard
            key={key}
            id={`${testSubject}Group-${key}`}
            testSubject={`${testSubject}Group`}
            value={key}
            isOpen={open.has(key)}
            onToggle={(isOpen) => toggle(key, isOpen)}
            icon={icon}
            label={group.label}
            count={group.rows.length}
            filterLabel={
              group.value
                ? i18n.translate('xpack.nightshift.grouping.filterTo', {
                    defaultMessage: 'Filter to {value}',
                    values: { value: group.label },
                  })
                : group.label
            }
            onFilter={group.value ? () => onFilter(group.value!) : undefined}
            onOpenEntry={
              groupBy === 'team' && group.value && onOpenEntry
                ? () => onOpenEntry(group.value!)
                : undefined
            }
            openEntryLabel={i18n.translate('xpack.nightshift.grouping.openTeam', {
              defaultMessage: 'Open team: {value}',
              values: { value: group.label },
            })}
            items={items}
            summary={items.map(({ label }) => label).join(', ') || undefined}
            bar={
              groupBy === 'state' || groupBy === 'confidence' ? undefined : (
                <StackedBar
                  label={items.map(({ label }) => label).join(', ')}
                  segments={STATES.map((state) => ({
                    key: state,
                    count: group.states[state] ?? 0,
                    color: colors[state],
                  }))}
                />
              )
            }
            total={group.rows.length}
            expanded={expanded}
            onShowMore={() =>
              setShowAll((current) => {
                const next = new Set(current);
                if (next.has(key)) {
                  next.delete(key);
                } else {
                  next.add(key);
                }
                return next;
              })
            }
          >
            {renderTable(group, rows)}
          </GroupCard>
        );
      })}
    </div>
  );
};

/**
 * The row above a table: "Showing 14 services" on the left; on the right Expand all and Collapse
 * all (only when grouped) and the Group by menu. Filters stay in the search row above it.
 */
export const ResultsToolbar = ({
  summary,
  groupBy,
  options,
  counts,
  onChange,
  onExpandAll,
  onCollapseAll,
  testSubject,
  bulk,
}: {
  summary: string;
  groupBy: GroupBy;
  options: readonly GroupBy[];
  counts: Record<GroupBy, number>;
  onChange: (value: GroupBy) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  testSubject: string;
  /** The bulk bar, on this row beside the total, while rows are selected. */
  bulk?: React.ReactNode;
}) => (
  <EuiFlexGroup
    gutterSize="s"
    alignItems="center"
    justifyContent="spaceBetween"
    responsive={false}
    wrap
    // The legend measures this row, not the window, as a flyout narrows the list.
    css={{ containerType: 'inline-size' }}
    data-test-subj={`${testSubject}ResultsToolbar`}
  >
    <EuiFlexItem grow={false}>
      <EuiFlexGroup gutterSize="l" alignItems="center" responsive={false} wrap={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj={`${testSubject}Showing`}>
            {summary}
          </EuiText>
        </EuiFlexItem>
        {bulk ? <EuiFlexItem grow={false}>{bulk}</EuiFlexItem> : null}
      </EuiFlexGroup>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        {groupBy !== 'none' ? (
          <>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                onClick={onExpandAll}
                data-test-subj={`${testSubject}ExpandAll`}
              >
                {i18n.translate('xpack.nightshift.grouping.expandAll', {
                  defaultMessage: 'Expand all',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                onClick={onCollapseAll}
                data-test-subj={`${testSubject}CollapseAll`}
              >
                {i18n.translate('xpack.nightshift.grouping.collapseAll', {
                  defaultMessage: 'Collapse all',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </>
        ) : null}
        <EuiFlexItem grow={false}>
          <GroupByMenu
            value={groupBy}
            options={options}
            counts={counts}
            onChange={onChange}
            testSubject={`${testSubject}GroupBy`}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiFlexItem>
  </EuiFlexGroup>
);

export const SourceIcon = ({ type }: { type: IconType }) => (
  <EuiIcon type={type} size="s" aria-hidden />
);
