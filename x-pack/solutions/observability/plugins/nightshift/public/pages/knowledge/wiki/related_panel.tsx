/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { StateMark } from '../../ownership/state_badge';
import { ConfidenceMeter } from './confidence_indicator';
import { confidenceOf } from './confidence';
import { FilterByEntryButton, type EntryFilterActions } from './entry_filter';
import type { KnowledgeGraph, KnowledgeNode } from './knowledge_graph';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import {
  SECTION_LIMIT,
  relatedTabData,
  type RelatedItem,
  type RelatedSectionsData,
} from './related_sections';

/** One compact row: icon, title, confidence, updated, and why it is related. */
export const RelatedRow = ({
  item,
  onOpen,
  entryFilter,
}: {
  item: RelatedItem;
  onOpen: (node: KnowledgeNode) => void;
  /** The one-click "filter by this entry" icon at the end of the row. */
  entryFilter?: EntryFilterActions;
}) => {
  const colors = useKindColors();
  const { node } = item;
  const level = confidenceOf(node).level;
  return (
    <EuiToolTip
      content={node.description ?? getKindSingularLabel(node.kind)}
      position="left"
      display="block"
    >
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        data-test-subj={`nightshiftKnowledgeRelatedRow-${node.id}`}
        className={css`
          min-block-size: 28px;
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiIcon type={KIND_ICONS[node.kind]} color={colors[node.kind]} aria-hidden />
        </EuiFlexItem>
        {node.kind === 'team' || node.kind === 'service' ? (
          <EuiFlexItem grow={false}>
            <StateMark
              state={
                node.record === 'accepted'
                  ? 'confirmed'
                  : node.record === 'suggested'
                    ? 'suggested'
                    : 'known'
              }
              testSubject={`nightshiftKnowledgeRelatedState-${node.id}`}
            />
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem
          className={css`
            min-width: 0;
          `}
        >
          <EuiLink
            onClick={() => onOpen(node)}
            title={node.label}
            className={css`
              display: block;
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
            `}
            data-test-subj={`nightshiftKnowledgeRelated-${node.id}`}
          >
            {node.label}
          </EuiLink>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <ConfidenceMeter level={level} />
        </EuiFlexItem>
        {node.updatedAt ? (
          <EuiFlexItem grow={false}>
            <EuiText
              size="xs"
              color="subdued"
              className={css`
                white-space: nowrap;
              `}
            >
              <FormattedRelative value={node.updatedAt} />
            </EuiText>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem
          grow={false}
          className={css`
            max-inline-size: 140px;
          `}
        >
          <EuiText
            size="xs"
            color="subdued"
            className={css`
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
            `}
          >
            {item.reason}
          </EuiText>
        </EuiFlexItem>
        {entryFilter ? (
          <EuiFlexItem grow={false}>
            <FilterByEntryButton
              node={node}
              active={entryFilter.isActive(node)}
              onToggle={() => entryFilter.toggle(node)}
            />
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
    </EuiToolTip>
  );
};

const ItemList = ({
  items,
  onOpen,
  limit = SECTION_LIMIT,
  testSubj,
  entryFilter,
}: {
  items: RelatedItem[];
  onOpen: (node: KnowledgeNode) => void;
  limit?: number;
  testSubj: string;
  entryFilter?: EntryFilterActions;
}) => {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, limit);
  return (
    <div data-test-subj={testSubj}>
      {shown.map((item) => (
        <RelatedRow key={item.node.id} item={item} onOpen={onOpen} entryFilter={entryFilter} />
      ))}
      {items.length > limit ? (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          onClick={() => setExpanded((value) => !value)}
          data-test-subj={`${testSubj}-more`}
        >
          {expanded
            ? i18n.translate('xpack.nightshift.knowledge.related.fewer', {
                defaultMessage: 'Show fewer',
              })
            : i18n.translate('xpack.nightshift.knowledge.related.more', {
                defaultMessage: 'Show {count} more',
                values: { count: items.length - limit },
              })}
        </EuiButtonEmpty>
      ) : null}
    </div>
  );
};

export interface RelatedPanelProps {
  data: RelatedSectionsData;
  node: KnowledgeNode;
  /** To find the team that owns a service the entry names. */
  graph?: KnowledgeGraph;
  onOpen: (node: KnowledgeNode) => void;
  /** Filter by a related entry in one click. */
  entryFilter?: EntryFilterActions;
}

/**
 * The Related tab: everything related grouped by type, Teams and Services first, each group an
 * accordion headed by its icon, name and count, with one-line rows (a muted reason on each).
 */
export const RelatedPanel = ({ data, node, graph, onOpen, entryFilter }: RelatedPanelProps) => {
  const colors = useKindColors();
  const { byKind } = relatedTabData(data, node, graph);
  if (byKind.size === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="nightshiftKnowledgeRelatedEmpty">
        {i18n.translate('xpack.nightshift.knowledge.related.empty', {
          defaultMessage: 'Nothing related yet',
        })}
      </EuiText>
    );
  }
  return (
    <div data-test-subj="nightshiftKnowledgeRelated">
      {[...byKind.entries()].map(([kind, items], index) => (
        <EuiAccordion
          key={kind}
          id={`nightshiftKnowledgeRelatedGroup-${kind}`}
          initialIsOpen={index < 3 || byKind.size <= 3}
          paddingSize="xs"
          data-test-subj={`nightshiftKnowledgeRelatedGroup-${kind}`}
          className={css`
            margin-block-end: 8px;
          `}
          buttonContent={
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type={KIND_ICONS[kind]} color={colors[kind]} aria-hidden />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s">
                  <strong>{getKindLabel(kind)}</strong>
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiBadge color="hollow">{items.length}</EuiBadge>
              </EuiFlexItem>
            </EuiFlexGroup>
          }
        >
          <ItemList
            items={items}
            onOpen={onOpen}
            entryFilter={entryFilter}
            testSubj={`nightshiftKnowledgeRelatedItems-${kind}`}
          />
        </EuiAccordion>
      ))}
    </div>
  );
};
