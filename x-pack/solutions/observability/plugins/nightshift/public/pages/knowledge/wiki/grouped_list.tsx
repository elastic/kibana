/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { ConfidenceLevel } from './confidence';
import { ConfidenceMeter } from './confidence_indicator';
import { ConfidenceBar } from './filter_list';
import type { Dimension, FacetIndex } from './facets';
import { OTHER_GROUP, defaultOpen, groupNodes, type EntryGroup } from './grouping';
import type { KnowledgeNode } from './knowledge_graph';
import { KnowledgeList, type KnowledgeListProps } from './knowledge_list';

/** Rows an accordion shows before "Show N more". */
export const GROUP_PAGE = 10;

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
}

const GroupHeader = ({
  group,
  description,
  dimension,
}: {
  group: EntryGroup;
  description: GroupDescription;
  dimension: Dimension;
}) => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
    <EuiFlexItem grow={false}>
      {dimension === 'confidence' && group.value !== OTHER_GROUP ? (
        <ConfidenceMeter level={group.value as ConfidenceLevel} />
      ) : description.icon ? (
        <EuiIcon type={description.icon} color={description.iconColor} aria-hidden />
      ) : null}
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="s">
        <strong>{description.label}</strong>
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiBadge color="hollow">{group.nodes.length}</EuiBadge>
    </EuiFlexItem>
    <EuiFlexItem
      grow={false}
      className={css`
        inline-size: 96px;
      `}
    >
      <ConfidenceBar breakdown={group.breakdown} height={4} />
    </EuiFlexItem>
  </EuiFlexGroup>
);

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
  ...tableProps
}: GroupedListProps) => {
  const { euiTheme } = useEuiTheme();
  const groups = useMemo(() => groupNodes(nodes, dimension, index), [nodes, dimension, index]);
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const [lastSignal, setLastSignal] = useState(0);
  const keyOf = (group: EntryGroup) => `${dimension}:${group.value}`;
  const isOpen = (group: EntryGroup) => overrides.get(keyOf(group)) ?? defaultOpen(groups.length);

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
                label: i18n.translate('xpack.nightshift.knowledge.group.other', {
                  defaultMessage: 'Other',
                }),
              }
            : describe(group.value);
        return (
          <EuiPanel
            key={key}
            hasBorder
            hasShadow={false}
            paddingSize="s"
            className={css`
              margin-block-end: ${euiTheme.size.s};
            `}
            data-test-subj={`nightshiftKnowledgeGroup-${group.value}`}
          >
            <EuiAccordion
              id={`wiki-group-${key}`}
              forceState={isOpen(group) ? 'open' : 'closed'}
              onToggle={(open) => setOverrides((current) => new Map(current).set(key, open))}
              arrowProps={{ 'data-test-subj': `nightshiftKnowledgeGroupToggle-${group.value}` }}
              buttonContent={
                <GroupHeader group={group} description={description} dimension={dimension} />
              }
              paddingSize="none"
            >
              {isOpen(group) ? (
                <>
                  <EuiSpacer size="s" />
                  <KnowledgeList
                    {...tableProps}
                    nodes={shown}
                    paginated={false}
                    groupedBy={{ dimension, value: group.value }}
                  />
                </>
              ) : null}
              {isOpen(group) && group.nodes.length > GROUP_PAGE ? (
                <EuiButtonEmpty
                  size="xs"
                  onClick={() =>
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
                  data-test-subj={`nightshiftKnowledgeGroupMore-${group.value}`}
                >
                  {expanded
                    ? i18n.translate('xpack.nightshift.knowledge.group.fewer', {
                        defaultMessage: 'Show fewer',
                      })
                    : i18n.translate('xpack.nightshift.knowledge.group.more', {
                        defaultMessage: 'Show {count} more',
                        values: { count: group.nodes.length - GROUP_PAGE },
                      })}
                </EuiButtonEmpty>
              ) : null}
            </EuiAccordion>
          </EuiPanel>
        );
      })}
    </div>
  );
};
