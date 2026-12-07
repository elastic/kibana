/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiMarkdownFormat,
  EuiPopover,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  EuiTitle,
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
import { SourceBadges, SourceLogos } from './sources';

/** Items per related group before "Show all". */
const RELATED_PER_GROUP = 5;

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
  onOpen: (node: KnowledgeNode) => void;
  onAsk?: (node: KnowledgeNode) => void;
  /** Narrows the wiki to this entry and what it links to. */
  onShowRelated?: (node: KnowledgeNode) => void;
  summary?: string;
  /** Markdown, with any heading that repeats the title already removed. */
  content?: string;
  isLoading?: boolean;
  /** Investigations the entry came from, newest first. */
  investigations: string[];
  /** The title of the first one, when known. */
  investigationTitle?: string;
  /** Systems it was read from, e.g. PagerDuty, when only a name is known. */
  connectors: string[];
  /** Source ids the store recorded: connector ids, `slack`, `pagerduty-import`, `person`. */
  sources?: string[];
  /** What this kind of entry is about, shown before Related: owners, owned services and so on. */
  kindBody?: React.ReactNode;
  details: EntryDetail[];
  actions: EntryAction[];
  /** "This is correct"; absent when there is nothing a person can confirm. */
  onConfirm?: () => void;
  isConfirming?: boolean;
  /** Withdraws the viewer's own confirmation. */
  onWithdraw?: () => void;
  /** "Something's wrong": sends the note to Nightshift. */
  onReport?: (note: string) => void;
}

/** Drops a first heading: the flyout header already names the entry. */
export const withoutLeadingTitle = (content: string): string =>
  content.replace(/^\s*#\s+[^\n]*\n+/, '');

const SectionTitle = ({ children }: { children: React.ReactNode }) => (
  <EuiTitle size="xxs">
    <h3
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
  title?: string;
  testSubj: string;
  children: React.ReactNode;
}) => (
  <section data-test-subj={testSubj}>
    {title ? (
      <>
        <SectionTitle>{title}</SectionTitle>
        <EuiSpacer size="s" />
      </>
    ) : null}
    {children}
    <EuiSpacer size="l" />
  </section>
);

export const RelatedGroups = ({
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
            <ul
              className={css`
                padding-inline-start: ${euiTheme.size.l};
                margin-block-start: ${euiTheme.size.xs};
              `}
            >
              {shown.map((node) => (
                <li
                  key={node.id}
                  className={css`
                    padding: 2px 0;
                  `}
                >
                  <EuiLink
                    onClick={() => onOpen(node)}
                    data-test-subj={`nightshiftKnowledgeRelated-${node.id}`}
                  >
                    {node.label}
                  </EuiLink>
                </li>
              ))}
            </ul>
            {nodes.length > RELATED_PER_GROUP ? (
              <EuiButtonEmpty
                size="xs"
                className={css`
                  margin-inline-start: ${euiTheme.size.m};
                `}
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
                  : i18n.translate('xpack.nightshift.knowledge.entry.relatedAll', {
                      defaultMessage: 'Show all {count}',
                      values: { count: nodes.length },
                    })}
              </EuiButtonEmpty>
            ) : null}
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};

/**
 * One layout for every wiki entry, whatever its kind: what it is, how sure we are and how fresh it
 * is up top; what it says and what it relates to in the body; and a way to say it is right or wrong.
 */
export const EntryLayout = ({
  graph,
  node,
  onOpen,
  onAsk,
  onShowRelated,
  summary,
  content,
  isLoading = false,
  investigations,
  investigationTitle,
  connectors,
  sources = [],
  kindBody,
  details,
  actions,
  onConfirm,
  isConfirming = false,
  onWithdraw,
  onReport,
}: EntryLayoutProps) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const investigationUrl = useInvestigationUrl();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isReporting, setIsReporting] = useState(false);
  const [note, setNote] = useState('');
  const related = relatedOf(graph, node);
  const confirmation = node.confirmedBy?.[node.confirmedBy.length - 1];
  // Headings in the content sit below the entry's own title.
  const markdownCss = css`
    .euiMarkdownFormat h1,
    .euiMarkdownFormat h2 {
      font-size: ${euiTheme.size.base};
      line-height: 1.4;
      margin-block: ${euiTheme.size.m} ${euiTheme.size.xs};
    }
    .euiMarkdownFormat h3,
    .euiMarkdownFormat h4 {
      font-size: ${euiTheme.font.scale.s * euiTheme.base}px;
      margin-block: ${euiTheme.size.s} ${euiTheme.size.xs};
    }
  `;

  return (
    <>
      <EuiFlyoutHeader hasBorder data-test-subj="nightshiftKnowledgeEntryHeader">
        {/* Row 1: what it is. The close button sits to the right. */}
        <EuiFlexGroup
          gutterSize="xs"
          alignItems="center"
          responsive={false}
          className={css`
            padding-inline-end: ${euiTheme.size.xl};
          `}
        >
          <EuiFlexItem grow={false}>
            <EuiIcon type={KIND_ICONS[node.kind]} color={colors[node.kind]} aria-hidden />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="xs" color="subdued" data-test-subj="nightshiftKnowledgeEntryType">
              {getKindSingularLabel(node.kind)}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
        {/* Row 2: the name, on its own line. */}
        <EuiSpacer size="xs" />
        <EuiTitle size="s">
          <h2
            data-test-subj="nightshiftKnowledgeEntryTitle"
            className={css`
              overflow-wrap: anywhere;
            `}
          >
            {node.label}
          </h2>
        </EuiTitle>
        {/* Row 3: how sure, how fresh, where from. */}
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
          {confirmation ? (
            <EuiFlexItem grow={false}>
              <EuiText size="s" color="success" data-test-subj="nightshiftKnowledgeConfirmedBy">
                <EuiIcon type="check" size="s" aria-hidden />{' '}
                <FormattedMessage
                  id="xpack.nightshift.knowledge.entry.confirmedBy"
                  defaultMessage="Confirmed by {user}"
                  values={{ user: confirmation.user }}
                />
              </EuiText>
            </EuiFlexItem>
          ) : null}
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
            <EuiFlexItem
              grow={false}
              className={css`
                min-width: 0;
                max-inline-size: 100%;
              `}
            >
              <EuiText
                size="s"
                color="subdued"
                className={css`
                  overflow: hidden;
                  text-overflow: ellipsis;
                  white-space: nowrap;
                `}
              >
                <FormattedMessage
                  id="xpack.nightshift.knowledge.entry.learnedIn"
                  defaultMessage="Learned in {link}"
                  values={{
                    link: (
                      <EuiLink
                        href={investigationUrl(investigations[0])}
                        data-test-subj="nightshiftKnowledgeLearnedIn"
                      >
                        {investigationTitle ??
                          i18n.translate('xpack.nightshift.knowledge.entry.anInvestigation', {
                            defaultMessage: 'an investigation',
                          })}
                      </EuiLink>
                    ),
                  }}
                />
              </EuiText>
            </EuiFlexItem>
          ) : null}
          {sources.length > 0 ? (
            <EuiFlexItem grow={false}>
              <SourceLogos sources={sources} size="s" />
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        {/* Row 4: what you can do. */}
        <EuiSpacer size="m" />
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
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
          {onShowRelated ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color="text"
                iconType="graphApp"
                onClick={() => onShowRelated(node)}
                data-test-subj="nightshiftKnowledgeShowRelated"
              >
                {i18n.translate('xpack.nightshift.knowledge.entry.showRelated', {
                  defaultMessage: 'Show related',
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
                anchorPosition="downLeft"
                button={
                  <EuiButtonIcon
                    iconType="boxesVertical"
                    display="base"
                    size="s"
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
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {summary ? (
          <>
            <EuiText size="s" color="subdued" data-test-subj="nightshiftKnowledgeEntrySummary">
              <p>{summary}</p>
            </EuiText>
            <EuiSpacer size="m" />
          </>
        ) : null}
        {isLoading ? (
          <>
            <EuiLoadingSpinner size="m" />
            <EuiSpacer size="l" />
          </>
        ) : content && content.trim().length > 0 ? (
          <Section testSubj="nightshiftKnowledgeEntryContent">
            <div className={`${pageMarkdownCss} ${markdownCss}`}>
              <EuiMarkdownFormat textSize="s">{content}</EuiMarkdownFormat>
            </div>
          </Section>
        ) : null}
        {kindBody ? (
          <Section testSubj="nightshiftKnowledgeEntryKindBody">{kindBody}</Section>
        ) : null}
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
        {investigations.length > 1 || connectors.length > 0 || sources.length > 0 ? (
          <Section
            title={i18n.translate('xpack.nightshift.knowledge.entry.sources', {
              defaultMessage: 'Sources',
            })}
            testSubj="nightshiftKnowledgeEntrySources"
          >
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
              {sources.length > 0 ? <SourceBadges sources={sources} /> : null}
              {connectors.map((connector) => (
                <EuiFlexItem grow={false} key={connector}>
                  <EuiBadge color="hollow" iconType="plugs">
                    {connector}
                  </EuiBadge>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          </Section>
        ) : null}
        {details.length > 0 ? (
          <Section
            title={i18n.translate('xpack.nightshift.knowledge.entry.details', {
              defaultMessage: 'Details',
            })}
            testSubj="nightshiftKnowledgeEntryDetails"
          >
            <EuiDescriptionList
              type="column"
              compressed
              columnWidths={[1, 3]}
              listItems={details.map((detail) => ({
                title: detail.label,
                description: detail.value,
              }))}
            />
          </Section>
        ) : null}
      </EuiFlyoutBody>
      {onConfirm || onWithdraw || onReport ? (
        <EuiFlyoutFooter data-test-subj="nightshiftKnowledgeEntryFooter">
          {isReporting && onReport ? (
            <>
              <EuiTextArea
                fullWidth
                rows={3}
                autoFocus
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={i18n.translate('xpack.nightshift.knowledge.entry.reportPlaceholder', {
                  defaultMessage: 'What is wrong or missing?',
                })}
                aria-label={i18n.translate('xpack.nightshift.knowledge.entry.reportLabel', {
                  defaultMessage: 'What is wrong',
                })}
                data-test-subj="nightshiftKnowledgeReportNote"
              />
              <EuiSpacer size="s" />
            </>
          ) : null}
          <EuiFlexGroup gutterSize="s" justifyContent="flexEnd" responsive={false} wrap>
            {isReporting ? (
              <>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty size="s" onClick={() => setIsReporting(false)}>
                    {i18n.translate('xpack.nightshift.knowledge.entry.reportCancel', {
                      defaultMessage: 'Cancel',
                    })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    size="s"
                    iconType="sparkles"
                    isDisabled={note.trim().length === 0}
                    onClick={() => {
                      onReport?.(note.trim());
                      setNote('');
                      setIsReporting(false);
                    }}
                    data-test-subj="nightshiftKnowledgeReportSend"
                  >
                    {i18n.translate('xpack.nightshift.knowledge.entry.reportSend', {
                      defaultMessage: 'Send to Nightshift',
                    })}
                  </EuiButton>
                </EuiFlexItem>
              </>
            ) : (
              <>
                {onReport ? (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      color="text"
                      iconType="alert"
                      onClick={() => setIsReporting(true)}
                      data-test-subj="nightshiftKnowledgeReport"
                    >
                      {i18n.translate('xpack.nightshift.knowledge.entry.report', {
                        defaultMessage: "Something's wrong",
                      })}
                    </EuiButton>
                  </EuiFlexItem>
                ) : null}
                {onWithdraw ? (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      color="text"
                      iconType="cross"
                      isLoading={isConfirming}
                      onClick={onWithdraw}
                      data-test-subj="nightshiftKnowledgeWithdraw"
                    >
                      {i18n.translate('xpack.nightshift.knowledge.entry.withdraw', {
                        defaultMessage: 'Withdraw my confirmation',
                      })}
                    </EuiButton>
                  </EuiFlexItem>
                ) : onConfirm ? (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      color="success"
                      fill
                      iconType="check"
                      isLoading={isConfirming}
                      onClick={onConfirm}
                      data-test-subj="nightshiftKnowledgeConfirm"
                    >
                      {i18n.translate('xpack.nightshift.knowledge.entry.confirm', {
                        defaultMessage: 'This is correct',
                      })}
                    </EuiButton>
                  </EuiFlexItem>
                ) : null}
              </>
            )}
          </EuiFlexGroup>
        </EuiFlyoutFooter>
      ) : null}
    </>
  );
};
