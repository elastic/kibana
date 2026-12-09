/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiInMemoryTable,
  EuiLink,
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import type { Dimension } from './facets';
import {
  serviceNodeId,
  teamNodeId,
  type KnowledgeGraph,
  type KnowledgeNode,
} from './knowledge_graph';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { confidenceOf } from './confidence';
import { ConfidenceIndicator } from './confidence_indicator';
import { SourceLogos } from './sources';
import { investigationLabel, useInvestigationInfo } from './use_investigation_infos';
import { useElementWidth } from './use_element_width';
import { FilterByEntryButton, type EntryFilterActions } from './entry_filter';
import { EntryState } from './entry_state';
import { useRunView, type RunView } from './run_view';
import { isConfirmable } from './run_view_model';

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

export type ColumnKey =
  | 'title'
  | 'type'
  | 'confidence'
  | 'sources'
  | 'foundIn'
  | 'updated'
  | 'related';

export const COLUMN_WIDTH = {
  /** The title never gets less than this; columns drop out before it shrinks. */
  title: 280,
  type: 140,
  confidence: 120,
  sources: 110,
  foundIn: 90,
  updated: 130,
  related: 170,
};

export interface ColumnLayout {
  columns: ColumnKey[];
  /** Type and confidence move under the title when they do not fit as columns. */
  compact: boolean;
}

/**
 * Which columns fit in a table `width` pixels wide. Columns are added in order of importance until
 * the title would have less than its minimum: type and confidence, sources, then updated and
 * related. Below that, type and confidence go under the title.
 */
export const columnLayout = (width: number, hidden: readonly ColumnKey[] = []): ColumnLayout => {
  const columns: ColumnKey[] = ['title'];
  let budget = width - COLUMN_WIDTH.title;
  const add = (key: ColumnKey, size: number) => {
    if (!hidden.includes(key) && budget >= size) {
      columns.push(key);
      budget -= size;
    }
  };
  // A column the list is grouped by is said once, in the group header, so its width goes to the
  // title and the rest.
  const lead = (['type', 'confidence'] as const).filter((key) => !hidden.includes(key));
  const compact = lead.length > 0 && budget < lead.reduce((sum, key) => sum + COLUMN_WIDTH[key], 0);
  if (!compact) {
    add('type', COLUMN_WIDTH.type);
    add('confidence', COLUMN_WIDTH.confidence);
    add('sources', COLUMN_WIDTH.sources);
    add('foundIn', COLUMN_WIDTH.foundIn);
    add('updated', COLUMN_WIDTH.updated);
    add('related', COLUMN_WIDTH.related);
  }
  return { columns, compact };
};

/** The column that repeats what a group header already says. */
export const COLUMN_FOR_GROUP: Partial<Record<Dimension, ColumnKey>> = {
  type: 'type',
  confidence: 'confidence',
  source: 'sources',
  learned_in: 'foundIn',
};

/** The columns left inside a group of the given dimension. */
export const columnsForGroup = (width: number, dimension?: Dimension): ColumnKey[] =>
  columnLayout(
    width,
    dimension && COLUMN_FOR_GROUP[dimension] ? [COLUMN_FOR_GROUP[dimension]!] : []
  ).columns;

export interface KnowledgeListProps {
  graph: KnowledgeGraph;
  nodes: KnowledgeNode[];
  onOpen: (node: KnowledgeNode) => void;
  /** Page the table; off inside an accordion, which has its own "Show more". */
  paginated?: boolean;
  /** Filters the wiki by the investigation that found a row's entry. */
  onFilterInvestigation?: (id: string) => void;
  /** Set inside a group: what the group is, so its column and its own team or service are left out. */
  groupedBy?: { dimension: Dimension; value: string };
  /** The one-click "filter by this entry" icon at the end of each title; shown on row hover. */
  onFilterEntry?: EntryFilterActions;
}

/**
 * What a scan did to a row, when the wiki is looking at what the scan found: New or Updated, a
 * service nobody owns, and a tick and a cross for what it suggested.
 */
const RunMarks = ({ node, view }: { node: KnowledgeNode; view: RunView }) => {
  const change = view.change(node);
  return (
    <span
      data-test-subj={`nightshiftRunMarks-${node.id}`}
      className={css`
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-inline-start: 6px;
        vertical-align: middle;
      `}
    >
      {change ? (
        <EuiBadge
          color={change === 'created' ? 'success' : 'hollow'}
          data-test-subj={`nightshiftRunChange-${node.id}`}
        >
          {change === 'created'
            ? i18n.translate('xpack.nightshift.runView.new', { defaultMessage: 'New' })
            : i18n.translate('xpack.nightshift.runView.updated', { defaultMessage: 'Updated' })}
        </EuiBadge>
      ) : null}
      {view.needsOwner(node) ? (
        <EuiBadge color="warning" data-test-subj={`nightshiftNeedsOwner-${node.id}`}>
          {i18n.translate('xpack.nightshift.runView.needsOwner', {
            defaultMessage: 'Needs an owner',
          })}
        </EuiBadge>
      ) : null}
      {view.canManage && isConfirmable(node) ? (
        <>
          <EuiButtonIcon
            iconType="check"
            size="xs"
            color="success"
            aria-label={i18n.translate('xpack.nightshift.runView.confirmOne', {
              defaultMessage: 'Confirm {name}',
              values: { name: node.label },
            })}
            onClick={() => view.decide(node, true)}
            data-test-subj={`nightshiftRunConfirm-${node.id}`}
          />
          <EuiButtonIcon
            iconType="cross"
            size="xs"
            color="danger"
            aria-label={i18n.translate('xpack.nightshift.runView.dismissOne', {
              defaultMessage: 'Dismiss {name}',
              values: { name: node.label },
            })}
            onClick={() => view.decide(node, false)}
            data-test-subj={`nightshiftRunDismiss-${node.id}`}
          />
        </>
      ) : null}
    </span>
  );
};

/** A small button on a row: "Found in <title> — filter the wiki by it". */
const InvestigationFilterButton = ({
  id,
  count,
  onFilter,
}: {
  id: string;
  /** How many investigations found the entry. */
  count: number;
  onFilter?: (id: string) => void;
}) => {
  const title = investigationLabel(useInvestigationInfo(id), id);
  const label = i18n.translate('xpack.nightshift.knowledge.list.foundInTooltip', {
    defaultMessage:
      '{count, plural, one {Found in {title}} other {Found in {title} and # more}}. Click to filter the wiki by it',
    values: { title, count },
  });
  return (
    <EuiToolTip content={label}>
      <EuiButtonEmpty
        size="xs"
        iconType="search"
        color="text"
        isDisabled={!onFilter}
        aria-label={label}
        onClick={() => onFilter?.(id)}
        data-test-subj={`nightshiftKnowledgeRowInvestigation-${id}`}
      >
        {count}
      </EuiButtonEmpty>
    </EuiToolTip>
  );
};

/** Every entry matching the filters, as a table to browse and open. */
export const KnowledgeList = ({
  graph,
  nodes,
  onOpen,
  paginated = true,
  onFilterInvestigation,
  groupedBy,
  onFilterEntry,
}: KnowledgeListProps) => {
  const runView = useRunView();
  // Newest first; the table's own sorting only applies once someone clicks a header.
  const rows = useMemo(() => {
    const own =
      groupedBy?.dimension === 'team'
        ? teamNodeId(groupedBy.value)
        : groupedBy?.dimension === 'service'
          ? serviceNodeId(groupedBy.value)
          : undefined;
    return sortByUpdated(buildRows(graph, nodes)).map((row) =>
      own ? { ...row, related: row.related.filter((node) => node.id !== own) } : row
    );
  }, [graph, nodes, groupedBy]);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const width = useElementWidth(container);
  const hidden = groupedBy && COLUMN_FOR_GROUP[groupedBy.dimension];
  const layout = columnLayout(width ?? 1200, hidden ? [hidden] : []);

  const all: Record<ColumnKey, EuiBasicTableColumn<KnowledgeRow>> = {
    title: {
      field: 'title',
      name: i18n.translate('xpack.nightshift.knowledge.list.title', { defaultMessage: 'Title' }),
      sortable: true,
      render: (title: string, row: KnowledgeRow) => (
        <div
          className={css`
            min-inline-size: 0;
            overflow-wrap: break-word;
            word-break: normal;
            /* The filter icon appears on hover or focus, and always where there is no hover. */
            .nightshiftKnowledgeRowFilter {
              opacity: 0;
              margin-inline-start: 4px;
            }
            &:hover .nightshiftKnowledgeRowFilter,
            .nightshiftKnowledgeRowFilter:focus-visible,
            .nightshiftKnowledgeRowFilter[aria-pressed='true'] {
              opacity: 1;
            }
            @media (hover: none) {
              .nightshiftKnowledgeRowFilter {
                opacity: 1;
              }
            }
          `}
        >
          <span className="nightshiftKnowledgeTitleCell">
            {row.node.state ? (
              <span
                className={css`
                  display: inline-flex;
                  vertical-align: middle;
                  margin-inline-end: 4px;
                `}
              >
                <EntryState node={row.node} filter={onFilterEntry?.state} />
              </span>
            ) : null}
            <EuiLink
              onClick={() => onOpen(row.node)}
              data-test-subj={`nightshiftKnowledgeListOpen-${row.id}`}
            >
              {title}
            </EuiLink>
            {runView ? <RunMarks node={row.node} view={runView} /> : null}
            {onFilterEntry ? (
              <FilterByEntryButton
                node={row.node}
                active={onFilterEntry.isActive(row.node)}
                onToggle={() => onFilterEntry.toggle(row.node)}
                className="nightshiftKnowledgeRowFilter"
              />
            ) : null}
          </span>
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
          {layout.compact ? (
            // Too narrow for columns: what the columns would say sits under the title.
            <EuiFlexGroup
              gutterSize="s"
              alignItems="center"
              responsive={false}
              wrap
              data-test-subj="nightshiftKnowledgeListCompact"
              className={css`
                margin-block-start: 2px;
              `}
            >
              {hidden !== 'type' ? (
                <EuiFlexItem grow={false}>
                  <KindLabel node={row.node} />
                </EuiFlexItem>
              ) : null}
              {hidden !== 'confidence' ? (
                <EuiFlexItem grow={false}>
                  <ConfidenceIndicator node={row.node} />
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          ) : null}
        </div>
      ),
    },
    type: {
      field: 'type',
      name: i18n.translate('xpack.nightshift.knowledge.list.type', { defaultMessage: 'Type' }),
      sortable: true,
      width: `${COLUMN_WIDTH.type}px`,
      render: (_type: string, row: KnowledgeRow) => <KindLabel node={row.node} />,
    },
    confidence: {
      field: 'confidence',
      name: i18n.translate('xpack.nightshift.knowledge.list.confidence', {
        defaultMessage: 'Confidence',
      }),
      sortable: true,
      width: `${COLUMN_WIDTH.confidence}px`,
      render: (_confidence: number, row: KnowledgeRow) => <ConfidenceIndicator node={row.node} />,
    },
    sources: {
      field: 'sources',
      name: i18n.translate('xpack.nightshift.knowledge.list.sources', {
        defaultMessage: 'Sources',
      }),
      width: `${COLUMN_WIDTH.sources}px`,
      render: (_sources: unknown, row: KnowledgeRow) => (
        <SourceLogos sources={row.node.sources} size="s" />
      ),
    },
    foundIn: {
      name: i18n.translate('xpack.nightshift.knowledge.list.foundIn', {
        defaultMessage: 'Found in',
      }),
      width: `${COLUMN_WIDTH.foundIn}px`,
      render: (row: KnowledgeRow) =>
        row.node.foundIn?.[0] ? (
          <InvestigationFilterButton
            id={row.node.foundIn[0]}
            count={row.node.foundIn.length}
            onFilter={onFilterInvestigation}
          />
        ) : null,
    },
    updated: {
      field: 'updated',
      name: i18n.translate('xpack.nightshift.knowledge.list.updated', {
        defaultMessage: 'Updated',
      }),
      sortable: true,
      width: `${COLUMN_WIDTH.updated}px`,
      render: (updated: string) =>
        updated ? (
          <EuiText size="s" color="subdued">
            <FormattedRelative value={updated} />
          </EuiText>
        ) : null,
    },
    related: {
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
  };
  const columns = layout.columns.map((key) => all[key]);

  return (
    <div ref={setContainer} data-test-subj="nightshiftKnowledgeListContainer">
      <EuiInMemoryTable<KnowledgeRow>
        items={rows}
        itemId="id"
        columns={columns}
        tableLayout="fixed"
        pagination={paginated ? { initialPageSize: 25, pageSizeOptions: [25, 50, 100] } : false}
        sorting={true}
        noItemsMessage={i18n.translate('xpack.nightshift.knowledge.list.empty', {
          defaultMessage: 'Nothing matches these filters',
        })}
        tableCaption={i18n.translate('xpack.nightshift.knowledge.list.caption', {
          defaultMessage: 'Wiki entries',
        })}
        data-test-subj="nightshiftKnowledgeList"
      />
    </div>
  );
};
