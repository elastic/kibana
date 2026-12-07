/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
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
}: {
  graph: KnowledgeGraph;
  nodes: KnowledgeNode[];
  onOpen: (node: KnowledgeNode) => void;
}) => {
  const rows = useMemo(() => buildRows(graph, nodes), [graph, nodes]);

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
