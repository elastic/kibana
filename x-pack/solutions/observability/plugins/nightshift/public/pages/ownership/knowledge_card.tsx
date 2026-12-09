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
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { wikiFilterPath } from '../../common/ownership_urls';
import { useInAppClick } from '../../components/ui/service_link';
import { useTeams } from '../../data/ownership/use_ownership';
import { useKibana } from '../../hooks/use_kibana';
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
import { FlyoutSection, ItemRow, oneLine } from './flyout_section';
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
export const MAX_KNOWLEDGE_ENTRIES = 5;

/** Teams and services are Related, not knowledge, so they are not listed as entries. */
const NOT_ENTRIES: ReadonlySet<KnowledgeNodeKind> = new Set(['team', 'service']);

const RANK: Partial<Record<KnowledgeNodeKind, number>> = { runbook: 0, alert: 1 };

/**
 * The wiki entries about a team or a service, by the wiki's own filter rules: runbooks first, then
 * alerts, then the rest newest first.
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
  const rank = (node: KnowledgeNode) => RANK[node.kind] ?? 2;
  return matching
    .filter((node) => node.id !== self && !NOT_ENTRIES.has(node.kind))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') ||
        a.label.localeCompare(b.label)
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

const EntryRow = ({ node }: { node: KnowledgeNode }) => {
  const open = useOpenObject();
  const colors = useKindColors();
  return (
    <ItemRow
      testSubject={`nightshiftKnowledgeEntry-${node.id}`}
      icon={
        <EuiIcon
          type={KIND_ICONS[node.kind]}
          color={colors[node.kind]}
          aria-label={getKindLabel(node.kind)}
        />
      }
      name={
        <EuiLink
          onClick={() => open({ kind: 'entry', id: node.id })}
          title={node.label}
          css={oneLine}
          data-test-subj={`nightshiftKnowledgeEntryOpen-${node.id}`}
        >
          {node.label}
        </EuiLink>
      }
      trailing={[
        <ConfidenceMeter key="confidence" level={confidenceOf(node).level} />,
        node.updatedAt ? (
          <EuiToolTip
            key="time"
            content={i18n.translate('xpack.nightshift.ownershipPages.knowledge.updated', {
              defaultMessage: 'Updated {when}',
              values: { when: relativeTime(node.updatedAt) },
            })}
          >
            <EuiText
              size="xs"
              color="subdued"
              tabIndex={0}
              css={{ whiteSpace: 'nowrap' }}
              data-test-subj="nightshiftKnowledgeEntryTime"
            >
              {shortAgo(node.updatedAt)}
            </EuiText>
          </EuiToolTip>
        ) : null,
      ]}
    />
  );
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
 * "Knowledge (N)", open: type chips that narrow the list, up to five entries that replace the
 * flyout when opened, and "View all N in the wiki" with the same filter. Empty, it offers "Find knowledge",
 * which asks the agent to explore the connected sources.
 */
export const KnowledgeSection = ({ filter, name }: { filter: KnowledgeFilter; name: string }) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const askMessage = useAskNightshiftMessage();
  const { data } = useWikiPages();
  const { data: ownership } = useTeams();
  const [type, setType] = useState<KnowledgeNodeKind>();
  const team = 'team' in filter ? filter.team : undefined;
  const service = 'service' in filter ? filter.service : undefined;
  const entries = useMemo(() => {
    const teams = ownership?.teams ?? [];
    const graph = buildKnowledgeGraph({ pages: data?.pages ?? [], teams, serviceCounts: [] });
    return knowledgeEntries(
      graph,
      buildFacetIndex(graph, teams),
      team !== undefined ? { team } : { service: service ?? '' }
    );
  }, [data, ownership, team, service]);
  const counts = entryTypeCounts(entries);
  const shown = type ? entries.filter(({ kind }) => kind === type) : entries;
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: wikiFilterPath(filter, type, 'type'),
  });

  return (
    <FlyoutSection
      title={i18n.translate('xpack.nightshift.ownershipPages.knowledge.heading', {
        defaultMessage: 'Knowledge',
      })}
      count={entries.length}
      testSubject="nightshiftKnowledgeSection"
    >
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
          {shown.slice(0, MAX_KNOWLEDGE_ENTRIES).map((node) => (
            <EntryRow key={node.id} node={node} />
          ))}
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
    </FlyoutSection>
  );
};
