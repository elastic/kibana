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
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { wikiFilterPath } from '../../common/ownership_urls';
import { useInAppClick } from '../../components/ui/service_link';
import { useTeams } from '../../data/ownership/use_ownership';
import { useOwnershipServices } from '../../data/ownership/use_ownership_api';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import { useKibana } from '../../hooks/use_kibana';
import { useDecisionTrees } from '../knowledge/decision_trees/use_decision_trees';
import { useAllMemoryPages } from '../knowledge/wiki/use_all_knowledge';
import { buildFacetIndex, createFacets, type FacetIndex } from '../knowledge/wiki/facets';
import {
  buildKnowledgeGraph,
  serviceNodeId,
  teamNodeId,
  type KnowledgeGraph,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from '../knowledge/wiki/knowledge_graph';
import { confidenceOf } from '../knowledge/wiki/confidence';
import { ConfidenceMeter } from '../knowledge/wiki/confidence_indicator';
import { getKindLabel } from '../knowledge/wiki/kind_labels';
import { KIND_ICONS, useKindColors } from '../knowledge/wiki/kind_style';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import { useWikiPages } from '../knowledge/wiki/use_wiki';
import { askFindKnowledge } from './ask_missing';
import { useOpenObject } from './object_flyout';
import { relativeTime, shortAgo } from './seen_in_data';

export type KnowledgeFilter = { team: string } | { service: string };

/**
 * How many wiki entries of each type belong to a team or a service, by the same rules the wiki's
 * own filter uses, so "View in wiki" shows the same numbers. The record's own entry is left out;
 * zero counts are not listed. Biggest first.
 */
export const knowledgeCounts = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  filter: KnowledgeFilter
): Array<{ kind: KnowledgeNodeKind; count: number }> => {
  const self = 'team' in filter ? teamNodeId(filter.team) : serviceNodeId(filter.service);
  const { matching } = createFacets(
    graph,
    index,
    'team' in filter ? { team: [filter.team] } : { service: [filter.service] },
    { showEmpty: false }
  );
  const counts = new Map<KnowledgeNodeKind, number>();
  for (const node of matching) {
    if (node.id !== self) {
      counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([kind, count]) => ({ kind, count }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
};

/** At most this many entries are listed in a flyout; the rest are a click away in the wiki. */
export const MAX_KNOWLEDGE_ENTRIES = 10;

/** Teams and services are Related, not knowledge, so they are not listed as entries. */
const NOT_ENTRIES: ReadonlySet<KnowledgeNodeKind> = new Set(['team', 'service']);

/**
 * The wiki entries about a team or a service, by the wiki's own filter rules, newest first.
 */
export const knowledgeEntries = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  filter: KnowledgeFilter
): KnowledgeNode[] => {
  const self = 'team' in filter ? teamNodeId(filter.team) : serviceNodeId(filter.service);
  const { matching } = createFacets(
    graph,
    index,
    'team' in filter ? { team: [filter.team] } : { service: [filter.service] },
    { showEmpty: false }
  );
  return matching
    .filter((node) => node.id !== self && !NOT_ENTRIES.has(node.kind))
    .sort(
      (a, b) =>
        (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.label.localeCompare(b.label)
    );
};

/** Entries per type, biggest first, for the chips; zero counts are left out. */
export const entryTypeCounts = (
  entries: readonly KnowledgeNode[]
): Array<{ kind: KnowledgeNodeKind; count: number }> => {
  const counts = new Map<KnowledgeNodeKind, number>();
  for (const { kind } of entries) {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
};

/** A type filter button: the type's icon and its count; the name is in the tooltip and label. */
const TypeChip = ({
  label,
  count,
  icon,
  isSelected,
  onClick,
  testSubject,
}: {
  label: string;
  count: number;
  icon?: string;
  isSelected: boolean;
  onClick: () => void;
  testSubject: string;
}) => {
  const name = i18n.translate('xpack.nightshift.ownershipPages.knowledge.chipLabel', {
    defaultMessage: '{label}: {count}',
    values: { label, count },
  });
  return (
    <EuiToolTip content={name} disableScreenReaderOutput>
      <EuiButtonEmpty
        size="xs"
        iconType={icon}
        color={isSelected ? 'primary' : 'text'}
        isSelected={isSelected}
        aria-pressed={isSelected}
        aria-label={name}
        onClick={onClick}
        data-test-subj={testSubject}
      >
        {icon ? String(count) : `${label} ${count}`}
      </EuiButtonEmpty>
    </EuiToolTip>
  );
};

/**
 * Knowledge tab for a team or service flyout: type chips, up to ten newest entries as a table,
 * and "View all N in the wiki". Empty, it offers "Find knowledge".
 */
export const KnowledgeSection = ({ filter, name }: { filter: KnowledgeFilter; name: string }) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const askMessage = useAskNightshiftMessage();
  const open = useOpenObject();
  const colors = useKindColors();
  const { data } = useWikiPages();
  const { data: ownership } = useTeams();
  // The same inputs the wiki page builds its graph from (shared query cache), so the Team and
  // Service filters match the same entries there: memories, decision trees and service records.
  const { data: serviceRecords } = useOwnershipServices();
  const { services: serviceCounts } = useFetchInvestigationServices();
  const { memories } = useAllMemoryPages();
  const { data: treeData } = useDecisionTrees();
  const [type, setType] = useState<KnowledgeNodeKind>();
  const team = 'team' in filter ? filter.team : undefined;
  const service = 'service' in filter ? filter.service : undefined;
  const entries = useMemo(() => {
    const teams = ownership?.teams ?? [];
    const graph = buildKnowledgeGraph({
      pages: data?.pages ?? [],
      teams,
      serviceCounts,
      memories,
      trees: treeData?.trees ?? [],
      services: serviceRecords?.services ?? [],
    });
    return knowledgeEntries(
      graph,
      buildFacetIndex(graph, teams),
      team !== undefined ? { team } : { service: service ?? '' }
    );
  }, [data, ownership, serviceCounts, memories, treeData, serviceRecords, team, service]);
  const counts = entryTypeCounts(entries);
  const shown = type ? entries.filter(({ kind }) => kind === type) : entries;
  const rows = shown.slice(0, MAX_KNOWLEDGE_ENTRIES);
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: wikiFilterPath(filter, type, 'type'),
  });
  const columns: Array<EuiBasicTableColumn<KnowledgeNode>> = [
    {
      field: 'label',
      name: i18n.translate('xpack.nightshift.ownershipPages.knowledge.columnTitle', {
        defaultMessage: 'Title',
      }),
      truncateText: true,
      render: (label: string, node) => (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon
              type={KIND_ICONS[node.kind]}
              color={colors[node.kind]}
              aria-label={getKindLabel(node.kind)}
            />
          </EuiFlexItem>
          <EuiFlexItem css={{ minInlineSize: 0 }}>
            <EuiLink
              onClick={() => open({ kind: 'entry', id: node.id })}
              title={label}
              data-test-subj={`nightshiftKnowledgeEntryOpen-${node.id}`}
            >
              {label}
            </EuiLink>
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
    },
    {
      name: i18n.translate('xpack.nightshift.ownershipPages.knowledge.columnConfidence', {
        defaultMessage: 'Confidence',
      }),
      width: '100px',
      render: (node: KnowledgeNode) => <ConfidenceMeter level={confidenceOf(node).level} />,
    },
    {
      field: 'updatedAt',
      name: i18n.translate('xpack.nightshift.ownershipPages.knowledge.columnUpdated', {
        defaultMessage: 'Updated',
      }),
      width: '80px',
      render: (updatedAt: string | undefined) =>
        updatedAt ? (
          <EuiToolTip
            content={i18n.translate('xpack.nightshift.ownershipPages.knowledge.updated', {
              defaultMessage: 'Updated {when}',
              values: { when: relativeTime(updatedAt) },
            })}
          >
            <EuiText
              size="xs"
              color="subdued"
              tabIndex={0}
              css={{ whiteSpace: 'nowrap' }}
              data-test-subj="nightshiftKnowledgeEntryTime"
            >
              {shortAgo(updatedAt)}
            </EuiText>
          </EuiToolTip>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <div data-test-subj="nightshiftKnowledgeSection">
      {entries.length === 0 ? (
        <div data-test-subj="nightshiftKnowledgeEmpty">
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.nightshift.ownershipPages.knowledge.empty', {
              defaultMessage: 'Nothing in the wiki about {name} yet',
              values: { name },
            })}
          </EuiText>
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center" wrap>
            {askMessage ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  flush="left"
                  iconType="sparkles"
                  onClick={() => askMessage(askFindKnowledge(team ? 'team' : 'service', name))}
                  data-test-subj="nightshiftKnowledgeFindKnowledge"
                >
                  {i18n.translate('xpack.nightshift.ownershipPages.knowledge.find', {
                    defaultMessage: 'Find knowledge',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                <EuiLink
                  href={href}
                  onClick={inAppClick(href)}
                  data-test-subj="nightshiftKnowledgeViewInWiki"
                >
                  {i18n.translate('xpack.nightshift.ownershipPages.knowledge.openWiki', {
                    defaultMessage: 'Open the wiki →',
                  })}
                </EuiLink>
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>
      ) : (
        <>
          <EuiFlexGroup
            gutterSize="xs"
            responsive={false}
            wrap
            role="group"
            aria-label={i18n.translate('xpack.nightshift.ownershipPages.knowledge.typeFilter', {
              defaultMessage: 'Filter by type',
            })}
            data-test-subj="nightshiftKnowledgeTypes"
          >
            <EuiFlexItem grow={false}>
              <TypeChip
                label={i18n.translate('xpack.nightshift.ownershipPages.knowledge.all', {
                  defaultMessage: 'All',
                })}
                count={entries.length}
                isSelected={type === undefined}
                onClick={() => setType(undefined)}
                testSubject="nightshiftKnowledgeChip-all"
              />
            </EuiFlexItem>
            {counts.map(({ kind, count }) => (
              <EuiFlexItem grow={false} key={kind}>
                <TypeChip
                  label={getKindLabel(kind)}
                  count={count}
                  icon={KIND_ICONS[kind]}
                  isSelected={type === kind}
                  onClick={() => setType(type === kind ? undefined : kind)}
                  testSubject={`nightshiftKnowledgeChip-${kind}`}
                />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
          <EuiSpacer size="s" />
          <EuiBasicTable<KnowledgeNode>
            items={rows}
            itemId="id"
            columns={columns}
            tableCaption={i18n.translate('xpack.nightshift.ownershipPages.knowledge.tableCaption', {
              defaultMessage: 'Knowledge entries, newest first',
            })}
            rowProps={(node) => ({
              'data-test-subj': `nightshiftKnowledgeEntry-${node.id}`,
            })}
          />
          <EuiSpacer size="s" />
          <EuiText size="s">
            <EuiLink
              href={href}
              onClick={inAppClick(href)}
              data-test-subj="nightshiftKnowledgeViewInWiki"
            >
              {i18n.translate('xpack.nightshift.ownershipPages.knowledge.viewAll', {
                defaultMessage: 'View all {count} in the wiki →',
                values: { count: shown.length },
              })}
            </EuiLink>
          </EuiText>
        </>
      )}
    </div>
  );
};

/** Count of knowledge entries for a team/service (for the tab badge). */
export const useKnowledgeEntryCount = (filter: KnowledgeFilter): number => {
  const { data } = useWikiPages();
  const { data: ownership } = useTeams();
  const { data: serviceRecords } = useOwnershipServices();
  const { services: serviceCounts } = useFetchInvestigationServices();
  const { memories } = useAllMemoryPages();
  const { data: treeData } = useDecisionTrees();
  const team = 'team' in filter ? filter.team : undefined;
  const service = 'service' in filter ? filter.service : undefined;
  return useMemo(() => {
    const teams = ownership?.teams ?? [];
    const graph = buildKnowledgeGraph({
      pages: data?.pages ?? [],
      teams,
      serviceCounts,
      memories,
      trees: treeData?.trees ?? [],
      services: serviceRecords?.services ?? [],
    });
    return knowledgeEntries(
      graph,
      buildFacetIndex(graph, teams),
      team !== undefined ? { team } : { service: service ?? '' }
    ).length;
  }, [data, ownership, serviceCounts, memories, treeData, serviceRecords, team, service]);
};
