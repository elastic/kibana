/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiMarkdownFormat,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { LearnedIn } from '@kbn/nightshift-investigations-plugin/common';
import { pageMarkdownCss } from '../page_markdown';
import type { KnowledgeGraph, KnowledgeNode } from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { ConfidenceIndicator } from './confidence_indicator';
import { RelatedPanel } from './related_panel';
import {
  ObjectFlyoutLayout,
  type ObjectAction,
  recencyMeta,
  type ObjectMeta,
} from '../../ownership/object_flyout';
import type { EntryFilterActions } from './entry_filter';
import { relationshipCount } from './relationships';
import { buildRelatedSections, relatedTabData } from './related_sections';
import { askHelpUpdate } from '../../ownership/ask_missing';
import type { FilterActions } from './filter_chips';
import { EntryEvidence, entryEvidenceCount } from './evidence_section';
import type { WikiEvidence } from './types';
import { useCopyInstructions } from '../../../chat/use_copy_instructions';

/** Wider than this and the related sections sit beside the content. */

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
  /** The flyout's `onClose`, for the template. */
  onClose: () => void;
  graph: KnowledgeGraph;
  node: KnowledgeNode;
  onOpen: (node: KnowledgeNode) => void;
  /** "Show relationships": the map around this entry. */
  onShowRelationships?: (node: KnowledgeNode) => void;
  /** One click on a related row to narrow the wiki to that entry. */
  entryFilter?: EntryFilterActions;
  /** Turns a click on a value in the flyout into a wiki filter. */
  filters?: FilterActions;
  /** Sends a drafted message to Nightshift: the footer's "Help me update". */
  onAskGap?: (message: string, options?: { autoSend?: boolean }) => void;
  summary?: string;
  /** Markdown, with any heading that repeats the title already removed. */
  content?: string;
  isLoading?: boolean;
  /** Investigations the entry came from, newest first. */
  investigations: string[];
  /** The title of the first one, when known. */
  investigationTitle?: string;
  /** The runs the entry says wrote it (investigations, scans, chats), for the Evidence tab. */
  learnedIn?: LearnedIn[];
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
  onShowRelationships,
  entryFilter,
  filters,
  onClose,
  onAskGap,
  summary,
  content,
  isLoading = false,
  investigations,
  investigationTitle,
  learnedIn,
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
  const [isReporting, setIsReporting] = useState(false);
  const copy = useCopyInstructions();
  const [note, setNote] = useState('');
  const entryFilterKey = node.kind === 'team' ? 'team' : 'service';
  const entryFilterValue = node.teamSlug ?? node.service ?? node.label;
  const isEntryFiltered = filters?.isActive(entryFilterKey, entryFilterValue) ?? false;
  const sections = useMemo(() => buildRelatedSections(graph, node), [graph, node]);
  // Related counts entries only; sources and evidence are on the Evidence tab.
  const relatedTotal = relatedTabData(sections, node, graph).total;
  // Overview first; a link with #evidence opens on Evidence. Another entry starts on Overview.
  const [tab, setTab] = useState<'overview' | 'related' | 'evidence'>(
    // Read from the window: the entry flyout is also shown outside a router.
    typeof window !== 'undefined' && window.location.hash === '#evidence' ? 'evidence' : 'overview'
  );
  const [shownFor, setShownFor] = useState(node.id);
  if (shownFor !== node.id) {
    setShownFor(node.id);
    setTab('overview');
  }
  const evidenceCount = entryEvidenceCount(sources, evidence, investigations, learnedIn);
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

  const relatedPanel = (
    <RelatedPanel
      data={sections}
      node={node}
      graph={graph}
      onOpen={onOpen}
      entryFilter={entryFilter}
    />
  );

  // The same row as a team's or service's, without a state: confidence, sources, then Updated.
  const meta: ObjectMeta[] = [
    {
      key: 'confidence',
      testSubject: 'nightshiftKnowledgeEntryMeta',
      content: <ConfidenceIndicator node={node} variant="badge" />,
    },
    ...recencyMeta({ updatedAt: node.updatedAt, sources }),
  ];

  const isOwnershipEntry = node.kind === 'team' || node.kind === 'service';
  const helpMessage = isOwnershipEntry
    ? askHelpUpdate(node.label, { kind: node.kind as 'team' | 'service' })
    : askHelpUpdate(node.label);
  const actionList: ObjectAction[] = isReporting
    ? []
    : [
        ...(onWithdraw
          ? [
              {
                key: 'withdraw',
                name: i18n.translate('xpack.nightshift.knowledge.entry.withdraw', {
                  defaultMessage: 'Withdraw my confirmation',
                }),
                icon: 'cross',
                isDisabled: isConfirming,
                onClick: onWithdraw,
              },
            ]
          : onConfirm
            ? [
                {
                  key: 'confirm',
                  name: i18n.translate('xpack.nightshift.knowledge.entry.confirm', {
                    defaultMessage: 'This is correct',
                  }),
                  icon: 'check',
                  isDisabled: isConfirming,
                  onClick: onConfirm,
                },
              ]
            : []),
        ...(onReport
          ? [
              {
                key: 'report',
                name: i18n.translate('xpack.nightshift.knowledge.entry.report', {
                  defaultMessage: "Something's wrong",
                }),
                icon: 'alert',
                onClick: () => setIsReporting(true),
              },
            ]
          : []),
        ...(filters && isOwnershipEntry
          ? [
              {
                key: 'filter',
                name: isEntryFiltered
                  ? i18n.translate('xpack.nightshift.knowledge.entry.unfilterName', {
                      defaultMessage: 'Stop filtering the wiki by {name}',
                      values: { name: node.label },
                    })
                  : i18n.translate('xpack.nightshift.knowledge.entry.filterName', {
                      defaultMessage: 'Filter the wiki by {name}',
                      values: { name: node.label },
                    }),
                icon: 'filter',
                onClick: () => filters.toggle(entryFilterKey, entryFilterValue),
              },
            ]
          : []),
        ...actions.map(({ key, label, icon, onClick }) => ({
          key,
          name: label,
          icon,
          onClick,
        })),
      ];

  const reportComposer =
    isReporting && onReport ? (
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
        <EuiSpacer size="m" />
      </>
    ) : null;

  const helpUpdate = i18n.translate('xpack.nightshift.knowledge.entry.helpUpdate', {
    defaultMessage: 'Help me update',
  });

  return (
    <ObjectFlyoutLayout
      onClose={onClose}
      testSubject="nightshiftKnowledgeEntry"
      typeLabel={getKindSingularLabel(node.kind)}
      typeIcon={<EuiIcon type={KIND_ICONS[node.kind]} color={colors[node.kind]} aria-hidden />}
      name={node.label}
      meta={meta}
      tabs={[
        {
          id: 'overview',
          label: i18n.translate('xpack.nightshift.knowledge.entry.overviewTab', {
            defaultMessage: 'Overview',
          }),
        },
        {
          id: 'related',
          label: i18n.translate('xpack.nightshift.knowledge.entry.relatedTab', {
            defaultMessage: 'Related',
          }),
          count: relatedTotal,
        },
        {
          id: 'evidence',
          label: i18n.translate('xpack.nightshift.knowledge.entry.evidenceTab', {
            defaultMessage: 'Evidence',
          }),
          count: evidenceCount,
        },
      ]}
      selectedTab={tab}
      onTabChange={(id) => setTab(id as 'overview' | 'related' | 'evidence')}
      secondaryAction={
        isReporting
          ? {
              label: i18n.translate('xpack.nightshift.knowledge.entry.reportCancel', {
                defaultMessage: 'Cancel',
              }),
              onClick: () => setIsReporting(false),
              testSubject: 'nightshiftKnowledgeReportCancel',
            }
          : undefined
      }
      agentAction={
        isReporting
          ? undefined
          : {
              label: helpUpdate,
              onTalk: onAskGap ? () => onAskGap(helpMessage) : undefined,
              onCopy: () => copy(helpMessage, 'wiki'),
              testSubject: 'nightshiftKnowledgeHelpUpdate',
            }
      }
      primaryAction={
        isReporting && onReport
          ? {
              label: i18n.translate('xpack.nightshift.knowledge.entry.reportSend', {
                defaultMessage: 'Send to Nightshift',
              }),
              isDisabled: note.trim().length === 0,
              onClick: () => {
                onReport(note.trim());
                setNote('');
                setIsReporting(false);
              },
              testSubject: 'nightshiftKnowledgeReportSend',
            }
          : undefined
      }
      actions={actionList}
      menuActions={
        onShowRelationships && !isReporting
          ? [
              {
                key: 'relationships',
                label: i18n.translate('xpack.nightshift.knowledge.entry.showRelationships', {
                  defaultMessage: 'Show relationships',
                }),
                iconType: 'graphApp',
                isDisabled: relationshipCount(graph, node.id) === 0,
                onClick: () => onShowRelationships(node),
                testSubject: 'nightshiftKnowledgeEntryShowRelationships',
              },
            ]
          : undefined
      }
    >
      {reportComposer}
      {tab === 'evidence' ? (
        <EntryEvidence
          sources={sources}
          evidence={evidence}
          investigations={investigations}
          investigationTitle={investigationTitle}
          learnedIn={learnedIn}
          confirmation={confirmation}
          updatedAt={node.updatedAt}
          filters={filters}
        />
      ) : tab === 'related' ? (
        relatedPanel
      ) : (
        <div data-test-subj="nightshiftKnowledgeEntryBody">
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
          </EuiFlexGroup>
        </div>
      )}
    </ObjectFlyoutLayout>
  );
};
