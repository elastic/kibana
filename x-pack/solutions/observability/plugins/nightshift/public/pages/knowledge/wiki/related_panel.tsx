/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { ConfidenceMeter } from './confidence_indicator';
import { confidenceOf } from './confidence';
import { EvidenceSection } from './evidence_section';
import { SourceChip, type FilterActions } from './filter_chips';
import { FilterByEntryButton, type EntryFilterActions } from './entry_filter';
import { useInvestigationUrl } from './details_panel';
import { investigationLabel, useInvestigationInfo } from './use_investigation_infos';
import type { KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import type { WikiEvidence } from './types';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { SECTION_LIMIT, type RelatedItem, type RelatedSectionsData } from './related_sections';

/** A section's small-caps title with its count. */
const SectionHeader = ({ title, count }: { title: string; count?: number }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          <strong
            className={css`
              text-transform: uppercase;
              letter-spacing: 0.04em;
            `}
          >
            {title}
          </strong>
        </EuiText>
      </EuiFlexItem>
      {count !== undefined ? (
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">{count}</EuiBadge>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem
        className={css`
          border-block-end: ${euiTheme.border.thin};
          align-self: center;
        `}
      />
    </EuiFlexGroup>
  );
};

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

/** "Runbooks 2 · Alerts 1 · Queries 4 · Postmortems 0": click a type to open its items. */
const KnowledgeStrip = ({
  data,
  onOpen,
  onFilterType,
  onAskGap,
  subject,
}: {
  data: NonNullable<RelatedSectionsData['knowledge']>;
  onOpen: (node: KnowledgeNode) => void;
  onFilterType?: (kind: KnowledgeNodeKind) => void;
  onAskGap?: (kind: KnowledgeNodeKind) => void;
  subject: string;
}) => {
  const [open, setOpen] = useState<KnowledgeNodeKind | undefined>();
  const colors = useKindColors();
  const kinds = [...data.byKind.keys()];
  const shown = open ? (data.byKind.get(open) ?? []) : [];
  return (
    <div data-test-subj="nightshiftKnowledgeAbout">
      <EuiFlexGroup gutterSize="s" wrap responsive={false}>
        {kinds.map((kind) => {
          const count = data.byKind.get(kind)?.length ?? 0;
          return (
            <EuiFlexItem grow={false} key={kind}>
              <EuiBadge
                color={open === kind ? 'primary' : 'hollow'}
                iconType={KIND_ICONS[kind]}
                onClick={() => setOpen(open === kind ? undefined : kind)}
                onClickAriaLabel={i18n.translate('xpack.nightshift.knowledge.related.showType', {
                  defaultMessage: 'Show {type} about {subject}',
                  values: { type: getKindLabel(kind), subject },
                })}
                data-test-subj={`nightshiftKnowledgeAbout-${kind}`}
                style={{ borderColor: count === 0 ? undefined : colors[kind] }}
              >
                {getKindLabel(kind)} {count}
              </EuiBadge>
            </EuiFlexItem>
          );
        })}
        {onFilterType && open ? (
          <EuiFlexItem grow={false}>
            <EuiLink
              onClick={() => onFilterType(open)}
              data-test-subj="nightshiftKnowledgeAboutFilter"
            >
              {i18n.translate('xpack.nightshift.knowledge.related.filterType', {
                defaultMessage: 'Filter the list by {type}',
                values: { type: getKindLabel(open).toLowerCase() },
              })}
            </EuiLink>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {open && shown.length > 0 ? (
        <ItemList
          items={shown}
          onOpen={onOpen}
          testSubj="nightshiftKnowledgeAboutItems"
          limit={5}
        />
      ) : null}
      {open && shown.length === 0 ? (
        <EuiText size="xs" color="subdued" data-test-subj="nightshiftKnowledgeAboutGap">
          {i18n.translate('xpack.nightshift.knowledge.related.gap', {
            defaultMessage: 'No {type} yet',
            values: { type: getKindSingularLabel(open).toLowerCase() },
          })}
          {onAskGap ? (
            <>
              {' · '}
              <EuiLink onClick={() => onAskGap(open)}>
                {i18n.translate('xpack.nightshift.knowledge.related.askGap', {
                  defaultMessage: 'Ask Nightshift',
                })}
              </EuiLink>
            </>
          ) : null}
        </EuiText>
      ) : null}
    </div>
  );
};

const SEVERITY_COLORS: Record<string, 'danger' | 'warning' | 'primary'> = {
  critical: 'danger',
  high: 'danger',
  medium: 'warning',
  low: 'primary',
};

/**
 * An investigation that found the entry: a severity dot, its title (which opens it), its state and
 * when it ran, and a button that filters the wiki to what it found.
 */
export const InvestigationRow = ({ id, filters }: { id: string; filters: FilterActions }) => {
  const { euiTheme } = useEuiTheme();
  const info = useInvestigationInfo(id);
  const investigationUrl = useInvestigationUrl();
  const title = investigationLabel(info, id);
  const active = filters.isActive('investigation', id);
  const dot = SEVERITY_COLORS[info?.severity ?? ''];
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      data-test-subj={`nightshiftKnowledgeFoundIn-${id}`}
      className={css`
        min-block-size: 28px;
      `}
    >
      <EuiFlexItem grow={false}>
        <EuiIcon
          type="dot"
          color={dot ? euiTheme.colors[dot] : euiTheme.colors.mediumShade}
          aria-label={info?.severity ?? ''}
        />
      </EuiFlexItem>
      <EuiFlexItem
        className={css`
          min-width: 0;
        `}
      >
        <EuiLink
          href={investigationUrl(id)}
          title={title}
          className={css`
            display: block;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          `}
          data-test-subj={`nightshiftKnowledgeFoundInLink-${id}`}
        >
          {title}
        </EuiLink>
      </EuiFlexItem>
      {info?.status ? (
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">{info.status}</EuiBadge>
        </EuiFlexItem>
      ) : null}
      {info?.createdAt ? (
        <EuiFlexItem grow={false}>
          <EuiText
            size="xs"
            color="subdued"
            className={css`
              white-space: nowrap;
            `}
          >
            <FormattedRelative value={info.createdAt} />
          </EuiText>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem grow={false}>
        <EuiToolTip
          content={i18n.translate('xpack.nightshift.knowledge.foundIn.filter', {
            defaultMessage: 'Filter the wiki by this investigation',
          })}
        >
          <EuiButtonIcon
            iconType="filter"
            size="xs"
            color={active ? 'primary' : 'text'}
            aria-pressed={active}
            aria-label={i18n.translate('xpack.nightshift.knowledge.foundIn.filterLabel', {
              defaultMessage: 'Filter the wiki by the investigation {title}',
              values: { title },
            })}
            onClick={() => filters.toggle('investigation', id)}
            data-test-subj={`nightshiftKnowledgeFoundInFilter-${id}`}
          />
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export interface RelatedPanelProps {
  data: RelatedSectionsData;
  node: KnowledgeNode;
  onOpen: (node: KnowledgeNode) => void;
  filters?: FilterActions;
  /** Where the entry was read from, shown with the investigations under "Learned from". */
  sources?: string[];
  /** What was read to write the entry, with links to it in the source's own UI. */
  evidence?: WikiEvidence[];
  onFilterType?: (kind: KnowledgeNodeKind) => void;
  onAskGap?: (message: string) => void;
  /** Filter by a related entry in one click. */
  entryFilter?: EntryFilterActions;
}

/**
 * Everything an entry links to, in sections that say how: owned by, applies to, what is known about
 * it, what to use with it, where it was learned, and, collapsed at the bottom, name matches.
 */
export const RelatedPanel = ({
  data,
  node,
  onOpen,
  filters,
  sources = [],
  evidence = [],
  onFilterType,
  onAskGap,
  entryFilter,
}: RelatedPanelProps) => {
  const [showPossibly, setShowPossibly] = useState(false);
  const section = (title: string, count: number | undefined, body: React.ReactNode, id: string) => (
    <section
      key={id}
      data-test-subj={`nightshiftKnowledgeRelatedSection-${id}`}
      className={css`
        margin-block-end: 16px;
      `}
    >
      <SectionHeader title={title} count={count} />
      {body}
    </section>
  );
  return (
    <div data-test-subj="nightshiftKnowledgeRelated">
      {/* A service's owner is in its own header and owner panel, so it is not repeated here. */}
      {data.ownedBy.length > 0 && node.kind !== 'service'
        ? section(
            i18n.translate('xpack.nightshift.knowledge.related.ownedBy', {
              defaultMessage: 'Owned by',
            }),
            undefined,
            <ItemList
              items={data.ownedBy}
              onOpen={onOpen}
              entryFilter={entryFilter}
              testSubj="nightshiftKnowledgeOwnedBy"
            />,
            'ownedBy'
          )
        : null}
      {data.appliesTo.length > 0
        ? section(
            i18n.translate('xpack.nightshift.knowledge.related.appliesTo', {
              defaultMessage: 'Applies to',
            }),
            data.appliesTo.length,
            <ItemList
              items={data.appliesTo}
              onOpen={onOpen}
              testSubj="nightshiftKnowledgeAppliesTo"
            />,
            'appliesTo'
          )
        : null}
      {data.knowledge
        ? section(
            i18n.translate('xpack.nightshift.knowledge.related.knowledge', {
              defaultMessage: 'Knowledge about this',
            }),
            data.knowledge.total,
            <KnowledgeStrip
              data={data.knowledge}
              onOpen={onOpen}
              onFilterType={onFilterType}
              subject={node.label}
              onAskGap={
                onAskGap
                  ? (kind) =>
                      onAskGap(
                        i18n.translate('xpack.nightshift.knowledge.related.askGapMessage', {
                          defaultMessage:
                            'Write a {type} for "{subject}", based on what past investigations found.',
                          values: {
                            type: getKindSingularLabel(kind).toLowerCase(),
                            subject: node.label,
                          },
                        })
                      )
                  : undefined
              }
            />,
            'knowledge'
          )
        : null}
      {data.useWith.length > 0
        ? section(
            i18n.translate('xpack.nightshift.knowledge.related.useWith', {
              defaultMessage: 'Use with',
            }),
            data.useWith.length,
            <ItemList
              items={data.useWith}
              onOpen={onOpen}
              entryFilter={entryFilter}
              testSubj="nightshiftKnowledgeUseWith"
            />,
            'useWith'
          )
        : null}
      {data.learnedFrom.length > 0 && filters
        ? section(
            i18n.translate('xpack.nightshift.knowledge.related.foundIn', {
              defaultMessage: 'Found in',
            }),
            data.learnedFrom.length,
            <div data-test-subj="nightshiftKnowledgeFoundIn">
              {data.learnedFrom.map((id) => (
                <InvestigationRow key={id} id={id} filters={filters} />
              ))}
            </div>,
            'foundIn'
          )
        : null}
      {sources.length > 0 && filters
        ? section(
            i18n.translate('xpack.nightshift.knowledge.related.sources', {
              defaultMessage: 'Sources',
            }),
            sources.length,
            <>
              <EuiText size="xs" color="subdued">
                {i18n.translate('xpack.nightshift.knowledge.related.sourcesCaption', {
                  defaultMessage: 'Context read from these systems',
                })}
              </EuiText>
              <EuiFlexGroup
                gutterSize="s"
                wrap
                responsive={false}
                alignItems="center"
                data-test-subj="nightshiftKnowledgeSources"
                className={css`
                  margin-block-start: 4px;
                `}
              >
                {sources.map((id) => (
                  <EuiFlexItem grow={false} key={id}>
                    <SourceChip id={id} filters={filters} />
                  </EuiFlexItem>
                ))}
              </EuiFlexGroup>
            </>,
            'sources'
          )
        : null}
      <EvidenceSection sources={sources} evidence={evidence} filters={filters} />
      {data.possibly.length > 0 ? (
        <section data-test-subj="nightshiftKnowledgeRelatedSection-possibly">
          <EuiButtonEmpty
            size="xs"
            flush="left"
            iconType={showPossibly ? 'chevronSingleDown' : 'chevronSingleRight'}
            onClick={() => setShowPossibly((value) => !value)}
            aria-expanded={showPossibly}
            data-test-subj="nightshiftKnowledgePossiblyToggle"
          >
            {i18n.translate('xpack.nightshift.knowledge.related.possibly', {
              defaultMessage: 'Possibly related ({count})',
              values: { count: data.possibly.length },
            })}
          </EuiButtonEmpty>
          {showPossibly ? (
            <ItemList
              items={data.possibly}
              onOpen={onOpen}
              entryFilter={entryFilter}
              testSubj="nightshiftKnowledgePossibly"
            />
          ) : null}
        </section>
      ) : null}
    </div>
  );
};
