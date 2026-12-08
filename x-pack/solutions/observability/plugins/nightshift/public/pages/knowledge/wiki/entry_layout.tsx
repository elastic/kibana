/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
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
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTextArea,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';
import { pageMarkdownCss } from '../page_markdown';
import type { KnowledgeGraph, KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { ConfidenceIndicator } from './confidence_indicator';
import { RelatedPanel } from './related_panel';
import type { EntryFilterActions } from './entry_filter';
import { relationshipCount } from './relationships';
import { buildRelatedSections, relatedCount } from './related_sections';
import type { FilterActions } from './filter_chips';
import { useElementWidth } from './use_element_width';
import { useInvestigationUrl } from './details_panel';
import { EntryEvidence, entryEvidenceCount } from './evidence_section';
import type { WikiEvidence } from './types';
import { SourceLogos } from './sources';

/** Wider than this and the related sections sit beside the content. */
export const WIDE_FROM = 900;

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
  /** Narrows the list to this entry and what it links to. */
  onShowInList?: (node: KnowledgeNode) => void;
  /** "Show relationships": the map around this entry. */
  onShowRelationships?: (node: KnowledgeNode) => void;
  /** "Filter by this": one click to narrow the wiki to this entry (team, service or related). */
  entryFilter?: EntryFilterActions;
  /** Turns a click on a value in the flyout into a wiki filter. */
  filters?: FilterActions;
  /** The entry this one was opened from, for "← Back to …". */
  backTo?: KnowledgeNode;
  onBack?: () => void;
  onFilterType?: (kind: KnowledgeNodeKind) => void;
  /** Sends a drafted message to Nightshift, for gaps with no entry to ask about. */
  onAskGap?: (message: string) => void;
  summary?: string;
  /** Markdown, with any heading that repeats the title already removed. */
  content?: string;
  isLoading?: boolean;
  /** Investigations the entry came from, newest first. */
  investigations: string[];
  /** The title of the first one, when known. */
  investigationTitle?: string;
  /** Source ids the store recorded: connector ids, `slack`, `pagerduty-import`, `person`. */
  sources?: string[];
  /** What was read to write the entry, each with a link to it in that system when recorded. */
  evidence?: WikiEvidence[];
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

/**
 * One layout for every wiki entry, whatever its kind: what it is, how sure we are and how fresh it
 * is up top; what it says and what it relates to in the body; and a way to say it is right or wrong.
 */
export const EntryLayout = ({
  graph,
  node,
  onOpen,
  onAsk,
  onShowInList,
  onShowRelationships,
  entryFilter,
  filters,
  backTo,
  onBack,
  onFilterType,
  onAskGap,
  summary,
  content,
  isLoading = false,
  investigations,
  investigationTitle,
  sources = [],
  evidence = [],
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
  const sections = useMemo(() => buildRelatedSections(graph, node), [graph, node]);
  // Sources and evidence are on the Evidence tab, not in Related.
  const relatedTotal = relatedCount(sections);
  // Overview first; a link with #evidence opens on Evidence. Another entry starts on Overview.
  const [tab, setTab] = useState<'overview' | 'evidence'>(
    // Read from the window: the entry flyout is also shown outside a router.
    typeof window !== 'undefined' && window.location.hash === '#evidence' ? 'evidence' : 'overview'
  );
  const [shownFor, setShownFor] = useState(node.id);
  if (shownFor !== node.id) {
    setShownFor(node.id);
    setTab('overview');
  }
  const evidenceCount = entryEvidenceCount(sources, evidence, investigations);
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const bodyWidth = useElementWidth(body);
  // Dragged wide, the sections move beside the content instead of below it.
  const isWide = (bodyWidth ?? 0) >= WIDE_FROM;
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

  const relatedPanel =
    relatedTotal > 0 ? (
      <RelatedPanel
        data={sections}
        node={node}
        onOpen={onOpen}
        filters={filters}
        onFilterType={onFilterType}
        onAskGap={onAskGap}
        entryFilter={entryFilter}
      />
    ) : null;

  return (
    <>
      <EuiFlyoutHeader hasBorder data-test-subj="nightshiftKnowledgeEntryHeader">
        {backTo && onBack ? (
          <EuiButtonEmpty
            size="xs"
            flush="left"
            iconType="sortLeft"
            onClick={onBack}
            data-test-subj="nightshiftKnowledgeBackTo"
          >
            {i18n.translate('xpack.nightshift.knowledge.entry.backTo', {
              defaultMessage: 'Back to {title}',
              values: { title: backTo.label },
            })}
          </EuiButtonEmpty>
        ) : null}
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
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem>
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
          </EuiFlexItem>
          {filters && (node.kind === 'team' || node.kind === 'service') ? (
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={
                  node.kind === 'team'
                    ? i18n.translate('xpack.nightshift.knowledge.entry.filterTeam', {
                        defaultMessage: 'Filter the wiki by this team',
                      })
                    : i18n.translate('xpack.nightshift.knowledge.entry.filterService', {
                        defaultMessage: 'Filter the wiki by this service',
                      })
                }
              >
                <EuiButtonIcon
                  iconType="filter"
                  size="s"
                  color={
                    filters.isActive(
                      node.kind === 'team' ? 'team' : 'service',
                      node.teamSlug ?? node.service ?? node.label
                    )
                      ? 'primary'
                      : 'text'
                  }
                  aria-pressed={filters.isActive(
                    node.kind === 'team' ? 'team' : 'service',
                    node.teamSlug ?? node.service ?? node.label
                  )}
                  aria-label={i18n.translate('xpack.nightshift.knowledge.entry.filterName', {
                    defaultMessage: 'Filter the wiki by {name}',
                    values: { name: node.label },
                  })}
                  onClick={() =>
                    filters.toggle(
                      node.kind === 'team' ? 'team' : 'service',
                      node.teamSlug ?? node.service ?? node.label
                    )
                  }
                  data-test-subj="nightshiftKnowledgeFilterByEntry"
                />
              </EuiToolTip>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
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
          {investigations.length > 0 && filters ? (
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={i18n.translate('xpack.nightshift.knowledge.entry.filterByInvestigation', {
                  defaultMessage: 'Filter wiki by this investigation',
                })}
              >
                <EuiButtonIcon
                  iconType="filter"
                  size="xs"
                  color={filters.isActive('investigation', investigations[0]) ? 'primary' : 'text'}
                  aria-pressed={filters.isActive('investigation', investigations[0])}
                  aria-label={i18n.translate(
                    'xpack.nightshift.knowledge.entry.filterByInvestigation',
                    { defaultMessage: 'Filter wiki by this investigation' }
                  )}
                  onClick={() => filters.toggle('investigation', investigations[0])}
                  data-test-subj="nightshiftKnowledgeFilterByInvestigation"
                />
              </EuiToolTip>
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
          {entryFilter ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color={entryFilter.isActive(node) ? 'primary' : 'text'}
                iconType="filter"
                aria-pressed={entryFilter.isActive(node)}
                onClick={() => entryFilter.toggle(node)}
                data-test-subj="nightshiftKnowledgeFilterByThis"
              >
                {i18n.translate('xpack.nightshift.knowledge.entry.filterByThis', {
                  defaultMessage: 'Filter by this',
                })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
          {onShowRelationships ? (
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={
                  relationshipCount(graph, node.id) === 0
                    ? i18n.translate('xpack.nightshift.knowledge.entry.noRelationships', {
                        defaultMessage: 'No relationships yet',
                      })
                    : undefined
                }
              >
                <EuiButton
                  size="s"
                  color="text"
                  iconType="graphApp"
                  isDisabled={relationshipCount(graph, node.id) === 0}
                  onClick={() => onShowRelationships(node)}
                  data-test-subj="nightshiftKnowledgeShowRelationships"
                >
                  {i18n.translate('xpack.nightshift.knowledge.entry.showRelationships', {
                    defaultMessage: 'Show relationships',
                  })}
                </EuiButton>
              </EuiToolTip>
            </EuiFlexItem>
          ) : null}
          {onShowInList ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color="text"
                iconType="list"
                onClick={() => onShowInList(node)}
                data-test-subj="nightshiftKnowledgeShowRelated"
              >
                {i18n.translate('xpack.nightshift.knowledge.entry.showInList', {
                  defaultMessage: 'Show in list',
                })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
          {!isWide && relatedTotal > 0 ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                iconType="sortDown"
                onClick={() =>
                  document
                    .querySelector('[data-test-subj=nightshiftKnowledgeRelated]')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
                data-test-subj="nightshiftKnowledgeJumpToRelated"
              >
                {i18n.translate('xpack.nightshift.knowledge.entry.jumpToRelated', {
                  defaultMessage: 'Related ({count})',
                  values: { count: relatedTotal },
                })}
              </EuiButtonEmpty>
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
        <EuiTabs
          size="s"
          bottomBorder={false}
          className={css`
            margin-block-end: calc(-1 * ${euiTheme.size.l});
          `}
          data-test-subj="nightshiftKnowledgeEntryTabs"
        >
          <EuiTab
            isSelected={tab === 'overview'}
            onClick={() => setTab('overview')}
            data-test-subj="nightshiftKnowledgeEntryTab-overview"
          >
            {i18n.translate('xpack.nightshift.knowledge.entry.overviewTab', {
              defaultMessage: 'Overview',
            })}
          </EuiTab>
          <EuiTab
            isSelected={tab === 'evidence'}
            onClick={() => setTab('evidence')}
            data-test-subj="nightshiftKnowledgeEntryTab-evidence"
          >
            {i18n.translate('xpack.nightshift.knowledge.entry.evidenceTab', {
              defaultMessage: 'Evidence ({count})',
              values: { count: evidenceCount },
            })}
          </EuiTab>
        </EuiTabs>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {tab === 'evidence' ? (
          <EntryEvidence
            sources={sources}
            evidence={evidence}
            investigations={investigations}
            investigationTitle={investigationTitle}
            confirmation={confirmation}
            filters={filters}
          />
        ) : (
          <div ref={setBody} data-test-subj="nightshiftKnowledgeEntryBody">
            <EuiFlexGroup gutterSize="l" alignItems="flexStart" responsive={false}>
              <EuiFlexItem
                className={css`
                  min-width: 0;
                `}
              >
                {summary ? (
                  <>
                    <EuiText
                      size="s"
                      color="subdued"
                      data-test-subj="nightshiftKnowledgeEntrySummary"
                    >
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
                {isWide ? null : relatedPanel}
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
              </EuiFlexItem>
              {isWide ? (
                <EuiFlexItem
                  grow={false}
                  className={css`
                    inline-size: 340px;
                    position: sticky;
                    top: 0;
                    align-self: flex-start;
                  `}
                  data-test-subj="nightshiftKnowledgeSideColumn"
                >
                  {relatedPanel}
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </div>
        )}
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
