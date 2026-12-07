/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiInMemoryTable,
  EuiLink,
  EuiText,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import type { KnowledgeGraph, KnowledgeNode } from './knowledge_graph';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { confidenceOf } from './confidence';
import { ConfidenceIndicator } from './confidence_indicator';
import { SourceLogos } from './sources';
import { useOwnershipActions } from '../../../data/ownership/use_ownership';
import { useInvestigationUrl } from './details_panel';
import type { WikiTabId } from './facets';
import type { AskIntent } from './use_ask_nightshift';
import { nameKey } from './knowledge_graph';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';

const MAX_RELATED = 3;

export interface KnowledgeRow {
  id: string;
  node: KnowledgeNode;
  title: string;
  type: string;
  /** The confidence score, so the column sorts from most to least sure. */
  confidence: number;
  /** Rows nobody wrote (services with no page) sort after everything else. */
  updated: string;
  related: KnowledgeNode[];
}

/** Teams and services first, so "Related" names who owns or is affected. */
export const relatedOf = (graph: KnowledgeGraph, node: KnowledgeNode): KnowledgeNode[] =>
  [...(graph.neighbours.get(node.id) ?? [])]
    .map((id) => graph.byId.get(id))
    .filter((candidate): candidate is KnowledgeNode => candidate !== undefined)
    .sort(
      (a, b) =>
        Number(b.kind === 'team') - Number(a.kind === 'team') ||
        Number(b.kind === 'service') - Number(a.kind === 'service') ||
        a.label.localeCompare(b.label)
    );

export const buildRows = (graph: KnowledgeGraph, nodes: KnowledgeNode[]): KnowledgeRow[] =>
  nodes.map((node) => ({
    id: node.id,
    node,
    title: node.label,
    type: getKindLabel(node.kind),
    confidence: confidenceOf(node).score,
    updated: node.updatedAt ?? '',
    related: relatedOf(graph, node),
  }));

/** The order the list shows by default, which prev/next in the reader also follows. */
export const sortByUpdated = (rows: KnowledgeRow[]): KnowledgeRow[] =>
  [...rows].sort((a, b) => b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title));

export const KindLabel = ({ node, plural = false }: { node: KnowledgeNode; plural?: boolean }) => {
  const colors = useKindColors();
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type={KIND_ICONS[node.kind]} color={colors[node.kind]} aria-hidden />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s">
          {plural ? getKindLabel(node.kind) : getKindSingularLabel(node.kind)}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/** Every entry matching the filters, as a table to browse and open. */
export const KnowledgeList = ({
  graph,
  nodes,
  onOpen,
  mode = 'all',
  teams = [],
  canManage = false,
  onAsk,
}: {
  graph: KnowledgeGraph;
  nodes: KnowledgeNode[];
  onOpen: (node: KnowledgeNode) => void;
  /** Needs review adds actions to each row; New this week adds how it was learned. */
  mode?: WikiTabId;
  teams?: Team[];
  canManage?: boolean;
  onAsk?: (node: KnowledgeNode, intent?: AskIntent) => void;
}) => {
  const rows = useMemo(() => buildRows(graph, nodes), [graph, nodes]);
  const { confirmService, updateTeam } = useOwnershipActions();
  const investigationUrl = useInvestigationUrl();

  /** The ownership a person can confirm from the row: a suggested team, or a suggested owner. */
  const confirmFor = (node: KnowledgeNode): (() => void) | undefined => {
    if (!canManage) {
      return undefined;
    }
    if (node.kind === 'team' && node.teamSlug && node.certainty !== 'confirmed') {
      const slug = node.teamSlug;
      return () => updateTeam.mutate({ slug, body: { status: 'confirmed' } });
    }
    if (node.kind === 'service' && node.certainty !== 'confirmed') {
      const owner = teams.find((team) =>
        team.services.some(
          (owned) =>
            owned.status === 'suggested' &&
            nameKey(owned.name) === nameKey(node.service ?? node.label)
        )
      );
      const owned = owner?.services.find(
        (candidate) => nameKey(candidate.name) === nameKey(node.service ?? node.label)
      );
      return owner && owned
        ? () => confirmService.mutate({ team: owner.slug, service: owned.name })
        : undefined;
    }
    return undefined;
  };

  const columns: Array<EuiBasicTableColumn<KnowledgeRow>> = [
    {
      field: 'title',
      name: i18n.translate('xpack.nightshift.knowledge.list.title', { defaultMessage: 'Title' }),
      sortable: true,
      width: '34%',
      render: (title: string, row: KnowledgeRow) => (
        <div
          className={css`
            min-width: 0;
          `}
        >
          <EuiLink
            onClick={() => onOpen(row.node)}
            data-test-subj={`nightshiftKnowledgeListOpen-${row.id}`}
          >
            {title}
          </EuiLink>
          {row.node.description ? (
            <EuiText
              size="xs"
              color="subdued"
              className={css`
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
              `}
            >
              {row.node.description}
            </EuiText>
          ) : null}
        </div>
      ),
    },
    {
      field: 'type',
      name: i18n.translate('xpack.nightshift.knowledge.list.type', { defaultMessage: 'Type' }),
      sortable: true,
      width: '140px',
      render: (_type: string, row: KnowledgeRow) => <KindLabel node={row.node} />,
    },
    {
      field: 'confidence',
      name: i18n.translate('xpack.nightshift.knowledge.list.confidence', {
        defaultMessage: 'Confidence',
      }),
      sortable: true,
      width: '120px',
      render: (_confidence: number, row: KnowledgeRow) => <ConfidenceIndicator node={row.node} />,
    },
    {
      field: 'related',
      name: i18n.translate('xpack.nightshift.knowledge.list.related', {
        defaultMessage: 'Related',
      }),
      render: (related: KnowledgeNode[]) =>
        related.length === 0 ? null : (
          <EuiText
            size="s"
            className={css`
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
            `}
          >
            {related.slice(0, MAX_RELATED).map((node, index) => (
              <React.Fragment key={node.id}>
                {index > 0 ? ', ' : null}
                <EuiLink onClick={() => onOpen(node)}>{node.label}</EuiLink>
              </React.Fragment>
            ))}
            {related.length > MAX_RELATED ? (
              <EuiText size="xs" color="subdued" component="span">
                {' '}
                {i18n.translate('xpack.nightshift.knowledge.list.relatedMore', {
                  defaultMessage: '+{count}',
                  values: { count: related.length - MAX_RELATED },
                })}
              </EuiText>
            ) : null}
          </EuiText>
        ),
    },
    {
      field: 'sources',
      name: i18n.translate('xpack.nightshift.knowledge.list.sources', {
        defaultMessage: 'Sources',
      }),
      width: '110px',
      render: (_sources: unknown, row: KnowledgeRow) => (
        <SourceLogos sources={row.node.sources} size="s" />
      ),
    },
    {
      field: 'updated',
      name: i18n.translate('xpack.nightshift.knowledge.list.updated', {
        defaultMessage: 'Updated',
      }),
      sortable: true,
      width: '130px',
      render: (updated: string) =>
        updated ? (
          <EuiText size="s" color="subdued">
            <FormattedRelative value={updated} />
          </EuiText>
        ) : null,
    },
  ];

  if (mode === 'review') {
    columns.push({
      name: i18n.translate('xpack.nightshift.knowledge.list.actions', {
        defaultMessage: 'Actions',
      }),
      width: '200px',
      render: (row: KnowledgeRow) => {
        const confirm = confirmFor(row.node);
        return (
          <EuiFlexGroup gutterSize="xs" responsive={false} wrap>
            {confirm ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  iconType="check"
                  onClick={confirm}
                  data-test-subj={`nightshiftKnowledgeRowConfirm-${row.id}`}
                >
                  {i18n.translate('xpack.nightshift.knowledge.list.confirm', {
                    defaultMessage: 'Confirm',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
            {onAsk ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  iconType="sparkles"
                  onClick={() => onAsk(row.node, 'corroborate')}
                  data-test-subj={`nightshiftKnowledgeRowAsk-${row.id}`}
                >
                  {i18n.translate('xpack.nightshift.knowledge.list.ask', {
                    defaultMessage: 'Ask Nightshift',
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        );
      },
    });
  }
  if (mode === 'new') {
    columns.splice(columns.length - 1, 0, {
      name: i18n.translate('xpack.nightshift.knowledge.list.learned', {
        defaultMessage: 'How it was learned',
      }),
      width: '170px',
      render: (row: KnowledgeRow) =>
        row.node.conversationId ? (
          <EuiLink href={investigationUrl(row.node.conversationId)}>
            {i18n.translate('xpack.nightshift.knowledge.list.inInvestigation', {
              defaultMessage: 'In an investigation',
            })}
          </EuiLink>
        ) : (
          <EuiText size="s" color="subdued">
            {row.node.kind === 'memory'
              ? i18n.translate('xpack.nightshift.knowledge.list.byOptimizer', {
                  defaultMessage: 'By the memory optimizer',
                })
              : (row.node.source ??
                i18n.translate('xpack.nightshift.knowledge.list.written', {
                  defaultMessage: 'Written to the wiki',
                }))}
          </EuiText>
        ),
    });
  }

  return (
    <EuiInMemoryTable<KnowledgeRow>
      items={rows}
      itemId="id"
      columns={columns}
      tableLayout="fixed"
      pagination={{ initialPageSize: 25, pageSizeOptions: [25, 50, 100] }}
      sorting={{ sort: { field: 'updated', direction: 'desc' } }}
      noItemsMessage={i18n.translate('xpack.nightshift.knowledge.list.empty', {
        defaultMessage: 'Nothing matches these filters',
      })}
      tableCaption={i18n.translate('xpack.nightshift.knowledge.list.caption', {
        defaultMessage: 'Wiki entries',
      })}
      data-test-subj="nightshiftKnowledgeList"
    />
  );
};
