/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiBreadcrumbs,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiMarkdownFormat,
  EuiPopover,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';
import { pageMarkdownCss } from '../page_markdown';
import type { KnowledgeGraph, KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { ConfidenceIndicator } from './confidence_indicator';
import { relatedOf } from './knowledge_list';
import { useInvestigationUrl } from './details_panel';
import { SourceBadges } from './sources';

/** Items per related group before "+N more". */
const RELATED_PER_GROUP = 8;

const WIKI = i18n.translate('xpack.nightshift.knowledge.entry.wiki', { defaultMessage: 'Wiki' });

export interface EntryAction {
  key: string;
  label: string;
  icon: string;
  color?: 'danger';
  onClick: () => void;
}

export interface EntryDetail {
  key: string;
  label: string;
  value: NonNullable<React.ReactNode>;
}

export interface EntryLayoutProps {
  graph: KnowledgeGraph;
  node: KnowledgeNode;
  previous?: KnowledgeNode;
  next?: KnowledgeNode;
  onClose: () => void;
  onOpenKind: (kind: KnowledgeNodeKind) => void;
  onOpen: (node: KnowledgeNode) => void;
  onAsk?: (node: KnowledgeNode) => void;
  summary?: string;
  /** Markdown, with any heading that repeats the title already removed. */
  content?: string;
  isLoading?: boolean;
  /** Investigations the entry came from, newest first. */
  investigations: string[];
  /** Systems it was read from, e.g. PagerDuty, when only a name is known. */
  connectors: string[];
  /** Source ids the store recorded: connector ids, `slack`, `pagerduty-import`, `person`. */
  sources?: string[];
  /** Narrows the wiki to this entry and what it links to. */
  onShowRelated?: (node: KnowledgeNode) => void;
  details: EntryDetail[];
  /** Controls that belong to the entry's facts, such as confirming an owner. */
  detailsExtra?: React.ReactNode;
  actions: EntryAction[];
}

/** Drops a first heading: the flyout header already names the entry. */
export const withoutLeadingTitle = (content: string): string =>
  content.replace(/^\s*#\s+[^\n]*\n+/, '');

const SectionTitle = ({ children, id }: { children: React.ReactNode; id?: string }) => (
  <EuiTitle size="xxs">
    <h3
      id={id}
      className={css`
        text-transform: uppercase;
        letter-spacing: 0.04em;
      `}
    >
      {children}
    </h3>
  </EuiTitle>
);

const Section = ({
  title,
  testSubj,
  children,
}: {
  title: string;
  testSubj: string;
  children: React.ReactNode;
}) => (
  <section data-test-subj={testSubj}>
    <SectionTitle>{title}</SectionTitle>
    <EuiSpacer size="s" />
    {children}
    <EuiSpacer size="l" />
  </section>
);

const RelatedGroups = ({
  related,
  onOpen,
}: {
  related: KnowledgeNode[];
  onOpen: (node: KnowledgeNode) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const [expanded, setExpanded] = useState<Set<KnowledgeNodeKind>>(new Set());
  const groups = new Map<KnowledgeNodeKind, KnowledgeNode[]>();
  for (const node of related) {
    groups.set(node.kind, [...(groups.get(node.kind) ?? []), node]);
  }
  return (
    <EuiFlexGroup direction="column" gutterSize="m">
      {[...groups.entries()].map(([kind, nodes]) => {
        const isExpanded = expanded.has(kind);
        const shown = isExpanded ? nodes : nodes.slice(0, RELATED_PER_GROUP);
        return (
          <EuiFlexItem key={kind} data-test-subj={`nightshiftKnowledgeRelatedGroup-${kind}`}>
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
                <EuiBadge color="hollow">{nodes.length}</EuiBadge>
              </EuiFlexItem>
            </EuiFlexGroup>
            <div
              className={css`
                display: flex;
                flex-wrap: wrap;
                gap: ${euiTheme.size.xs} ${euiTheme.size.m};
                padding-inline-start: ${euiTheme.size.l};
                margin-block-start: ${euiTheme.size.xs};
              `}
            >
              {shown.map((node) => (
                <EuiLink
                  key={node.id}
                  onClick={() => onOpen(node)}
                  data-test-subj={`nightshiftKnowledgeRelated-${node.id}`}
                >
                  {node.label}
                </EuiLink>
              ))}
              {nodes.length > RELATED_PER_GROUP ? (
                <EuiButtonEmpty
                  size="xs"
                  flush="left"
                  onClick={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(kind)) {
                        next.delete(kind);
                      } else {
                        next.add(kind);
                      }
                      return next;
                    })
                  }
                >
                  {isExpanded
                    ? i18n.translate('xpack.nightshift.knowledge.entry.relatedFewer', {
                        defaultMessage: 'Show fewer',
                      })
                    : i18n.translate('xpack.nightshift.knowledge.entry.relatedMore', {
                        defaultMessage: '+{count} more',
                        values: { count: nodes.length - RELATED_PER_GROUP },
                      })}
                </EuiButtonEmpty>
              ) : null}
            </div>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};

/**
 * One layout for every wiki entry, whatever its kind: who and what it is, how sure we are, how
 * fresh it is, what it says, what it relates to, where it came from, and its kind's own facts.
 */
export const EntryLayout = ({
  graph,
  node,
  previous,
  next,
  onClose,
  onOpenKind,
  onOpen,
  onAsk,
  summary,
  content,
  isLoading = false,
  investigations,
  connectors,
  sources = [],
  onShowRelated,
  details,
  detailsExtra,
  actions,
}: EntryLayoutProps) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const investigationUrl = useInvestigationUrl();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const related = relatedOf(graph, node);

  const step = (target: KnowledgeNode | undefined, direction: 'previous' | 'next') => {
    const label =
      direction === 'previous'
        ? i18n.translate('xpack.nightshift.knowledge.entry.previous', {
            defaultMessage: 'Previous: {title}',
            values: { title: target?.label ?? '' },
          })
        : i18n.translate('xpack.nightshift.knowledge.entry.next', {
            defaultMessage: 'Next: {title}',
            values: { title: target?.label ?? '' },
          });
    return (
      <EuiToolTip content={target ? label : undefined} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType={direction === 'previous' ? 'sortLeft' : 'sortRight'}
          size="s"
          isDisabled={!target}
          aria-label={label}
          onClick={() => target && onOpen(target)}
          data-test-subj={`nightshiftKnowledgeReader-${direction}`}
        />
      </EuiToolTip>
    );
  };

  return (
    <>
      <EuiFlyoutHeader hasBorder data-test-subj="nightshiftKnowledgeEntryHeader">
        <EuiFlexGroup
          gutterSize="xs"
          alignItems="center"
          responsive={false}
          className={css`
            padding-inline-end: ${euiTheme.size.xl};
          `}
        >
          <EuiFlexItem
            className={css`
              min-width: 0;
            `}
          >
            <EuiBreadcrumbs
              truncate
              max={3}
              breadcrumbs={[
                { text: WIKI, onClick: onClose, 'data-test-subj': 'nightshiftKnowledgeBack' },
                {
                  text: getKindLabel(node.kind),
                  onClick: () => onOpenKind(node.kind),
                  'data-test-subj': 'nightshiftKnowledgeReaderKind',
                },
                { text: node.label },
              ]}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{step(previous, 'previous')}</EuiFlexItem>
          <EuiFlexItem grow={false}>{step(next, 'next')}</EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false} wrap>
          <EuiFlexItem
            className={css`
              min-width: min(100%, 280px);
            `}
          >
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type={KIND_ICONS[node.kind]} color={colors[node.kind]} aria-hidden />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued" data-test-subj="nightshiftKnowledgeEntryType">
                  {getKindSingularLabel(node.kind)}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiTitle size="s">
              <h2 data-test-subj="nightshiftKnowledgeEntryTitle">{node.label}</h2>
            </EuiTitle>
          </EuiFlexItem>
          {onShowRelated ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                iconType="graphApp"
                onClick={() => onShowRelated(node)}
                data-test-subj="nightshiftKnowledgeShowRelated"
              >
                {i18n.translate('xpack.nightshift.knowledge.entry.showRelated', {
                  defaultMessage: 'Show related',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}
          {onAsk ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                fill
                iconType="sparkles"
                onClick={() => onAsk(node)}
                data-test-subj="nightshiftKnowledgeArticleAsk"
              >
                {i18n.translate('xpack.nightshift.knowledge.articleAsk', {
                  defaultMessage: 'Ask Nightshift to update',
                })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
          {actions.length > 0 ? (
            <EuiFlexItem grow={false}>
              <EuiPopover
                isOpen={isMenuOpen}
                closePopover={() => setIsMenuOpen(false)}
                panelPaddingSize="none"
                anchorPosition="downRight"
                button={
                  <EuiButtonIcon
                    iconType="boxesVertical"
                    display="base"
                    size="m"
                    aria-label={i18n.translate('xpack.nightshift.knowledge.entry.more', {
                      defaultMessage: 'More actions',
                    })}
                    onClick={() => setIsMenuOpen((open) => !open)}
                    data-test-subj="nightshiftKnowledgeEntryMore"
                  />
                }
              >
                <EuiContextMenuPanel
                  items={actions.map((action) => (
                    <EuiContextMenuItem
                      key={action.key}
                      icon={action.icon}
                      className={
                        action.color === 'danger'
                          ? css`
                              color: ${euiTheme.colors.danger};
                            `
                          : undefined
                      }
                      onClick={() => {
                        setIsMenuOpen(false);
                        action.onClick();
                      }}
                      data-test-subj={`nightshiftKnowledgeEntryAction-${action.key}`}
                    >
                      {action.label}
                    </EuiContextMenuItem>
                  ))}
                />
              </EuiPopover>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <EuiFlexGroup
          gutterSize="m"
          alignItems="center"
          responsive={false}
          wrap
          data-test-subj="nightshiftKnowledgeEntryMeta"
        >
          <EuiFlexItem grow={false}>
            <ConfidenceIndicator node={node} />
          </EuiFlexItem>
          {node.updatedAt ? (
            <EuiFlexItem grow={false}>
              <EuiText size="s" color="subdued">
                <FormattedMessage
                  id="xpack.nightshift.knowledge.entry.updated"
                  defaultMessage="Updated {when}"
                  values={{ when: <FormattedRelative value={node.updatedAt} /> }}
                />
              </EuiText>
            </EuiFlexItem>
          ) : null}
          {investigations.length > 0 ? (
            <EuiFlexItem grow={false}>
              <EuiText size="s" color="subdued">
                <FormattedMessage
                  id="xpack.nightshift.knowledge.entry.learnedIn"
                  defaultMessage="Learned in {link}"
                  values={{
                    link: (
                      <EuiLink href={investigationUrl(investigations[0])}>
                        {i18n.translate('xpack.nightshift.knowledge.entry.anInvestigation', {
                          defaultMessage: 'an investigation',
                        })}
                      </EuiLink>
                    ),
                  }}
                />
              </EuiText>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        {summary ? (
          <>
            <EuiSpacer size="s" />
            <EuiText size="s" color="subdued" data-test-subj="nightshiftKnowledgeEntrySummary">
              <p>{summary}</p>
            </EuiText>
          </>
        ) : null}
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <Section
          title={i18n.translate('xpack.nightshift.knowledge.entry.content', {
            defaultMessage: 'Content',
          })}
          testSubj="nightshiftKnowledgeEntryContent"
        >
          {isLoading ? (
            <EuiLoadingSpinner size="m" />
          ) : content && content.trim().length > 0 ? (
            <div className={pageMarkdownCss}>
              <EuiMarkdownFormat textSize="s">{content}</EuiMarkdownFormat>
            </div>
          ) : (
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.nightshift.knowledge.entry.noContent', {
                defaultMessage: 'Nothing written yet.',
              })}
            </EuiText>
          )}
        </Section>
        {related.length > 0 ? (
          <Section
            title={i18n.translate('xpack.nightshift.knowledge.entry.related', {
              defaultMessage: 'Related',
            })}
            testSubj="nightshiftKnowledgeRelated"
          >
            <RelatedGroups related={related} onOpen={onOpen} />
          </Section>
        ) : null}
        <Section
          title={i18n.translate('xpack.nightshift.knowledge.entry.sources', {
            defaultMessage: 'Sources',
          })}
          testSubj="nightshiftKnowledgeEntrySources"
        >
          {investigations.length === 0 && connectors.length === 0 && sources.length === 0 ? (
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.nightshift.knowledge.entry.noSources', {
                defaultMessage: 'None recorded',
              })}
            </EuiText>
          ) : (
            <EuiFlexGroup gutterSize="s" wrap responsive={false} alignItems="center">
              {investigations.map((id) => (
                <EuiFlexItem grow={false} key={id}>
                  <EuiBadge
                    color="hollow"
                    iconType="search"
                    href={investigationUrl(id)}
                    data-test-subj="nightshiftKnowledgeEntrySourceInvestigation"
                  >
                    {i18n.translate('xpack.nightshift.knowledge.entry.investigation', {
                      defaultMessage: 'Investigation {id}',
                      values: { id: id.slice(0, 8) },
                    })}
                  </EuiBadge>
                </EuiFlexItem>
              ))}
              {sources.length > 0 ? (
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="s" wrap responsive={false}>
                    <SourceBadges sources={sources} />
                  </EuiFlexGroup>
                </EuiFlexItem>
              ) : null}
              {connectors.map((connector) => (
                <EuiFlexItem grow={false} key={connector}>
                  <EuiBadge color="hollow" iconType="plugs">
                    {connector}
                  </EuiBadge>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          )}
        </Section>
        {details.length > 0 || detailsExtra ? (
          <Section
            title={i18n.translate('xpack.nightshift.knowledge.entry.details', {
              defaultMessage: 'Details',
            })}
            testSubj="nightshiftKnowledgeEntryDetails"
          >
            {details.length > 0 ? (
              <EuiDescriptionList
                type="column"
                compressed
                columnWidths={[1, 3]}
                listItems={details.map((detail) => ({
                  title: detail.label,
                  description: detail.value ?? '—',
                }))}
              />
            ) : null}
            {details.length > 0 && detailsExtra ? <EuiSpacer size="m" /> : null}
            {detailsExtra}
          </Section>
        ) : null}
      </EuiFlyoutBody>
    </>
  );
};
