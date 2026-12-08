/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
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
  type KnowledgeNodeKind,
} from '../knowledge/wiki/knowledge_graph';
import { getKindLabel } from '../knowledge/wiki/kind_labels';
import { useWikiPages } from '../knowledge/wiki/use_wiki';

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

/** The Knowledge card on a team page or service flyout: counts per type, each a wiki link. */
export const KnowledgeCard = ({ filter }: { filter: KnowledgeFilter }) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const { data } = useWikiPages();
  const { data: ownership } = useTeams();
  const counts = useMemo(() => {
    const teams = ownership?.teams ?? [];
    const graph = buildKnowledgeGraph({ pages: data?.pages ?? [], teams, serviceCounts: [] });
    return knowledgeCounts(graph, buildFacetIndex(graph, teams), filter);
  }, [data, ownership, filter]);
  const href = (type?: string) =>
    application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: wikiFilterPath(filter, type) });

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="nightshiftKnowledgeCard">
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('xpack.nightshift.ownershipPages.knowledge.title', {
            defaultMessage: 'Knowledge',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {counts.length === 0 ? (
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.nightshift.ownershipPages.knowledge.none', {
            defaultMessage: 'Nothing in the wiki yet',
          })}
        </EuiText>
      ) : (
        <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
          {counts.map(({ kind, count }) => (
            <EuiFlexItem grow={false} key={kind}>
              <EuiLink
                href={href(kind)}
                onClick={inAppClick(href(kind))}
                data-test-subj={`nightshiftKnowledgeCount-${kind}`}
              >
                <EuiBadge color="hollow">{`${getKindLabel(kind)} ${count}`}</EuiBadge>
              </EuiLink>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      )}
      <EuiSpacer size="s" />
      <EuiLink
        href={href()}
        onClick={inAppClick(href())}
        data-test-subj="nightshiftKnowledgeViewInWiki"
      >
        {i18n.translate('xpack.nightshift.ownershipPages.knowledge.viewInWiki', {
          defaultMessage: 'View in wiki →',
        })}
      </EuiLink>
    </EuiPanel>
  );
};
