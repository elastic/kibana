/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiButtonEmpty,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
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
import { useOpenObject } from './object_flyout';
import { relativeTime } from './seen_in_data';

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
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      wrap={false}
      data-test-subj={`nightshiftKnowledgeEntry-${node.id}`}
    >
      <EuiFlexItem grow={false}>
        <EuiIcon type={KIND_ICONS[node.kind]} color={colors[node.kind]} aria-hidden />
      </EuiFlexItem>
      <EuiFlexItem style={{ minWidth: 0 }}>
        <EuiLink
          onClick={() => open({ kind: 'entry', id: node.id })}
          style={{
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            display: 'block',
          }}
          data-test-subj={`nightshiftKnowledgeEntryOpen-${node.id}`}
        >
          {node.label}
        </EuiLink>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <ConfidenceMeter level={confidenceOf(node).level} />
      </EuiFlexItem>
      {node.updatedAt ? (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" style={{ whiteSpace: 'nowrap' }}>
            {i18n.translate('xpack.nightshift.ownershipPages.knowledge.updated', {
              defaultMessage: 'updated {when}',
              values: { when: relativeTime(node.updatedAt) },
            })}
          </EuiText>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};

/**
 * "Knowledge (N)", open: type chips that narrow the list, up to five entries you can open beside
 * the flyout, and "View all N in the wiki" with the same filter. Empty, it offers to ask for a
 * runbook.
 */
export const KnowledgeSection = ({ filter, name }: { filter: KnowledgeFilter; name: string }) => {
  const id = useGeneratedHtmlId({ prefix: 'nightshiftKnowledge' });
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
    <EuiAccordion
      id={id}
      initialIsOpen
      paddingSize="s"
      buttonContent={
        <EuiTitle size="xxs">
          <h3>
            {i18n.translate('xpack.nightshift.ownershipPages.knowledge.sectionTitle', {
              defaultMessage: 'Knowledge ({count})',
              values: { count: entries.length },
            })}
          </h3>
        </EuiTitle>
      }
      data-test-subj="nightshiftKnowledgeSection"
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
                  iconType="sparkles"
                  onClick={() =>
                    askMessage(
                      i18n.translate('xpack.nightshift.ownershipPages.knowledge.askMessage', {
                        defaultMessage: 'Write a runbook for {name}.',
                        values: { name },
                      })
                    )
                  }
                  data-test-subj="nightshiftKnowledgeAskRunbook"
                >
                  {i18n.translate('xpack.nightshift.ownershipPages.knowledge.ask', {
                    defaultMessage: 'Ask Nightshift to write a runbook',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <EuiLink
                href={href}
                onClick={inAppClick(href)}
                data-test-subj="nightshiftKnowledgeViewInWiki"
              >
                {i18n.translate('xpack.nightshift.ownershipPages.knowledge.openWiki', {
                  defaultMessage: 'Open the wiki →',
                })}
              </EuiLink>
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>
      ) : (
        <>
          <EuiFilterGroup compressed>
            <EuiFilterButton
              isToggle
              isSelected={type === undefined}
              hasActiveFilters={type === undefined}
              numFilters={entries.length}
              onClick={() => setType(undefined)}
              data-test-subj="nightshiftKnowledgeChip-all"
            >
              {i18n.translate('xpack.nightshift.ownershipPages.knowledge.all', {
                defaultMessage: 'All',
              })}
            </EuiFilterButton>
            {counts.map(({ kind, count }) => (
              <EuiFilterButton
                key={kind}
                isToggle
                isSelected={type === kind}
                hasActiveFilters={type === kind}
                numFilters={count}
                iconType={KIND_ICONS[kind]}
                iconSide="left"
                onClick={() => setType(type === kind ? undefined : kind)}
                data-test-subj={`nightshiftKnowledgeChip-${kind}`}
              >
                {getKindLabel(kind)}
              </EuiFilterButton>
            ))}
          </EuiFilterGroup>
          <EuiSpacer size="s" />
          {shown.slice(0, MAX_KNOWLEDGE_ENTRIES).map((node) => (
            <EntryRow key={node.id} node={node} />
          ))}
          <EuiSpacer size="s" />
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
        </>
      )}
    </EuiAccordion>
  );
};
