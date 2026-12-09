/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { EuiButtonEmpty, EuiIcon, EuiLink, EuiSpacer, type IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ConfidenceLevel } from './confidence';
import { ConfidenceMeter } from './confidence_indicator';
import { ConfidenceBar } from './confidence_bar';
import type { Dimension, FacetIndex } from './facets';
import { OTHER_GROUP, defaultOpen, groupNodes, type EntryGroup } from './grouping';
import type { KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import { getKindLabel } from './kind_labels';
import { KIND_ICONS } from './kind_style';
import { KnowledgeList, type KnowledgeListProps } from './knowledge_list';
import { confirmAllLabel } from './learned_in';
import { isConfirmable } from './run_view_model';
import { useRunView } from './run_view';
import {
  GROUP_PAGE_SIZE,
  GroupCard,
  MAX_GROUP_ITEMS,
} from '../../../components/ui/group_accordion';

/** Rows an accordion shows before "Show N more". */
export const GROUP_PAGE = GROUP_PAGE_SIZE;

export interface GroupDescription {
  label: string;
  icon?: IconType;
  iconColor?: string;
}

export interface GroupedListProps extends Omit<KnowledgeListProps, 'nodes' | 'paginated'> {
  nodes: KnowledgeNode[];
  dimension: Dimension;
  index: FacetIndex;
  describe: (value: string) => GroupDescription;
  /** Set when the select is elsewhere and the buttons are driven from here. */
  expandSignal?: { open: boolean; at: number };
  /** Open this group and scroll to it, e.g. after its tile in the overview was clicked. */
  reveal?: { value: string; at: number };
  /** The group that starts open: the last value filtered to. */
  initialOpen?: string;
  /** The values filtered to on this dimension: only they make groups. */
  selectedValues?: string[];
  /** What the grouping is called, for "Filter by Team: Resilience". */
  dimensionLabel?: string;
  /** Clicking a group's name or count: toggles that value as a filter. */
  onFilterGroup?: (value: string) => void;
  /** Groups that are entries (team, service) get an "Open entry" button. */
  onOpenGroupEntry?: (value: string) => void;
  /** A type chip on a group row: that value and that type, together. */
  onFilterGroupType?: (value: string, kind: KnowledgeNodeKind) => void;
  /** What the group of entries with no value is called; "Other" unless the grouping says. */
  otherLabel?: string;
}

/** Types shown on a group row before "+N". */
export const MAX_TYPE_CHIPS = MAX_GROUP_ITEMS;

/**
 * The same table, in an accordion per group. Which groups are open is kept here, so it survives
 * filter changes for groups that are still there.
 */
export const GroupedList = ({
  nodes,
  dimension,
  index,
  describe,
  expandSignal,
  reveal,
  initialOpen,
  selectedValues = [],
  dimensionLabel = '',
  onFilterGroup,
  onOpenGroupEntry,
  onFilterGroupType,
  otherLabel,
  ...tableProps
}: GroupedListProps) => {
  const runView = useRunView();
  const selectedKey = selectedValues.join('\u0000');
  const groups = useMemo(
    () => groupNodes(nodes, dimension, index, selectedKey ? selectedKey.split('\u0000') : []),
    [nodes, dimension, index, selectedKey]
  );
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const [lastSignal, setLastSignal] = useState(0);
  const keyOf = (group: EntryGroup) => `${dimension}:${group.value}`;
  const isOpen = (group: EntryGroup) =>
    overrides.get(keyOf(group)) ??
    (defaultOpen(groups.length) || (initialOpen !== undefined && group.value === initialOpen));

  // "Expand all" and "Collapse all" set every group at once.
  if (expandSignal && expandSignal.at !== lastSignal) {
    setLastSignal(expandSignal.at);
    setOverrides(new Map(groups.map((group) => [keyOf(group), expandSignal.open])));
  }

  const [lastReveal, setLastReveal] = useState(0);
  if (reveal && reveal.at !== lastReveal) {
    setLastReveal(reveal.at);
    setOverrides((current) => new Map(current).set(`${dimension}:${reveal.value}`, true));
  }
  useEffect(() => {
    if (reveal) {
      const target = `nightshiftKnowledgeGroup-${reveal.value}`;
      [...document.querySelectorAll('[data-test-subj^="nightshiftKnowledgeGroup-"]')]
        .find((element) => element.getAttribute('data-test-subj') === target)
        ?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }
    // Only a new click scrolls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.at]);

  return (
    <div data-test-subj="nightshiftKnowledgeGroupedList">
      {groups.map((group) => {
        const key = keyOf(group);
        const expanded = showAll.has(key);
        const shown = expanded ? group.nodes : group.nodes.slice(0, GROUP_PAGE);
        const description =
          group.value === OTHER_GROUP
            ? {
                label:
                  otherLabel ??
                  i18n.translate('xpack.nightshift.knowledge.group.other', {
                    defaultMessage: 'Other',
                  }),
              }
            : describe(group.value);
        const isFiltered = selectedValues.includes(group.value);
        const filterLabel = i18n.translate('xpack.nightshift.knowledge.group.filterBy', {
          defaultMessage:
            '{isFiltered, select, true {Remove the filter} other {Filter by}} {field}: {value}',
          values: { isFiltered, field: dimensionLabel, value: description.label },
        });
        // Looking at what a scan found: Teams and Services groups can confirm what it suggested,
        // and Services can ask for owners for those nobody owns.
        const groupActions = (entries: EntryGroup) => {
          if (!runView || dimension !== 'type' || !['team', 'service'].includes(entries.value)) {
            return undefined;
          }
          const confirmable = entries.nodes.filter(isConfirmable);
          const unowned = entries.nodes.filter(runView.needsOwner);
          return confirmable.length > 0 || (unowned.length > 0 && runView.findOwners) ? (
            <>
              {confirmable.length > 0 && runView.canManage ? (
                <EuiButtonEmpty
                  size="xs"
                  iconType="check"
                  onClick={() => runView.confirmAll(confirmable)}
                  data-test-subj={`nightshiftConfirmAll-${entries.value}`}
                >
                  {confirmAllLabel(confirmable.length)}
                </EuiButtonEmpty>
              ) : null}
              {unowned.length > 0 && runView.findOwners ? (
                <EuiLink
                  onClick={() => runView.findOwners?.(unowned)}
                  data-test-subj="nightshiftHelpFindOwners"
                >
                  {i18n.translate('xpack.nightshift.runView.helpFindOwners', {
                    defaultMessage: 'Help me find owners for {count}',
                    values: { count: unowned.length },
                  })}
                </EuiLink>
              ) : null}
            </>
          ) : undefined;
        };
        const typeItems =
          dimension === 'type'
            ? []
            : group.types.map(({ kind, count }) => ({
                key: kind,
                icon: KIND_ICONS[kind],
                label: `${count} ${getKindLabel(kind).toLowerCase()}`,
                count,
                onClick: () => onFilterGroupType?.(group.value, kind),
                testSubject: `nightshiftKnowledgeGroupType-${group.value}-${kind}`,
              }));
        return (
          <GroupCard
            key={key}
            id={`wiki-group-${key}`}
            testSubject="nightshiftKnowledgeGroup"
            value={group.value}
            isOpen={isOpen(group)}
            onToggle={(open) => setOverrides((current) => new Map(current).set(key, open))}
            icon={
              dimension === 'confidence' && group.value !== OTHER_GROUP ? (
                <ConfidenceMeter level={group.value as ConfidenceLevel} />
              ) : description.icon ? (
                <EuiIcon type={description.icon} color={description.iconColor} aria-hidden />
              ) : undefined
            }
            label={description.label}
            count={group.nodes.length}
            filterLabel={filterLabel}
            isFiltered={isFiltered}
            onFilter={() => onFilterGroup?.(group.value)}
            openEntryLabel={i18n.translate('xpack.nightshift.knowledge.group.openEntry', {
              defaultMessage: 'Open entry: {value}',
              values: { value: description.label },
            })}
            onOpenEntry={
              onOpenGroupEntry &&
              (dimension === 'team' || dimension === 'service') &&
              group.value !== OTHER_GROUP
                ? () => onOpenGroupEntry(group.value)
                : undefined
            }
            actions={groupActions(group)}
            items={typeItems}
            summary={typeItems.map(({ label }) => label).join(', ') || undefined}
            bar={<ConfidenceBar breakdown={group.breakdown} height={4} />}
            total={group.nodes.length}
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
            <EuiSpacer size="s" />
            <KnowledgeList
              {...tableProps}
              nodes={shown}
              paginated={false}
              groupedBy={{ dimension, value: group.value }}
            />
          </GroupCard>
        );
      })}
    </div>
  );
};
