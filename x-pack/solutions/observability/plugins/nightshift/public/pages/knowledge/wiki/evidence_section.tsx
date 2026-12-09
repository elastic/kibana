/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { LearnedIn, LearnedInKind } from '@kbn/nightshift-investigations-plugin/common';
import { EvidenceTab, type EvidenceItem } from '../../../components/ui/evidence_tab';
import type { WikiEvidence } from './types';
import { useSourceResolver } from './sources';
import type { FilterActions } from './filter_chips';
import { useInvestigationUrl } from './details_panel';
import { investigationLabel, useInvestigationInfo } from './use_investigation_infos';

export interface EvidenceRow {
  key: string;
  source: string;
  label?: string;
  url?: string;
}

/**
 * One row per thing that was read, and one per source that has no recorded evidence yet, so a page
 * that only knows its sources still shows them. Rows with a link to open come first.
 */
export const buildEvidenceRows = (
  sources: readonly string[],
  evidence: readonly WikiEvidence[]
): EvidenceRow[] => {
  const rows: EvidenceRow[] = evidence.map((entry, index) => ({
    key: `${entry.source}-${index}`,
    ...entry,
  }));
  const covered = new Set(evidence.map(({ source }) => source));
  for (const source of sources) {
    if (!covered.has(source)) {
      covered.add(source);
      rows.push({ key: `${source}-none`, source });
    }
  }
  return [...rows.filter((row) => row.url), ...rows.filter((row) => !row.url)];
};

/** One run an entry was learned in: an investigation, a scan or a chat. */
export interface EvidenceRun {
  kind: LearnedInKind;
  id: string;
  label?: string;
  at?: string;
}

/**
 * The runs the entry was learned in: what it recorded (`learnedIn`), then the investigations it
 * was found in that the record does not name (pages written before Learned in existed).
 */
export const evidenceRuns = (
  investigations: readonly string[] = [],
  learnedIn: readonly LearnedIn[] = []
): EvidenceRun[] => [
  ...learnedIn,
  ...investigations
    .filter((id) => !learnedIn.some((run) => run.id === id))
    .map((id): EvidenceRun => ({ kind: 'investigation', id })),
];

/**
 * How many items the Evidence tab lists: the status line, each source row and one row for each
 * run (investigation, scan or chat) the entry was learned in.
 */
export const entryEvidenceCount = (
  sources: readonly string[],
  evidence: readonly WikiEvidence[],
  investigations: readonly string[] = [],
  learnedIn: readonly LearnedIn[] = []
): number =>
  1 + buildEvidenceRows(sources, evidence).length + evidenceRuns(investigations, learnedIn).length;

/**
 * The "Learned in" of an evidence row for a scan or a chat. A scan opens the wiki filtered to what
 * it found; a chat opens its conversation. Without a way to open it, it is plain text.
 */
export const RunMethod = ({ run, filters }: { run: EvidenceRun; filters?: FilterActions }) => {
  const conversationUrl = useInvestigationUrl();
  const label =
    run.label ??
    (run.kind === 'scan'
      ? i18n.translate('xpack.nightshift.knowledge.method.scan', { defaultMessage: 'Scan' })
      : i18n.translate('xpack.nightshift.knowledge.method.chat', { defaultMessage: 'Chat' }));
  const text = (
    <EuiText size="s" css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {label}
    </EuiText>
  );
  return (
    <div data-test-subj={`nightshiftKnowledgeMethod-${run.id}`} css={{ minInlineSize: 0 }}>
      {run.kind === 'scan' && filters ? (
        <EuiText
          size="s"
          css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          <EuiLink
            title={label}
            onClick={() => {
              if (!filters.isActive('learned_in', run.id)) {
                filters.toggle('learned_in', run.id);
              }
            }}
            data-test-subj={`nightshiftKnowledgeMethodScan-${run.id}`}
          >
            {label}
          </EuiLink>
        </EuiText>
      ) : run.kind === 'chat' ? (
        <EuiText
          size="s"
          css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          <EuiLink
            href={conversationUrl(run.id)}
            title={label}
            data-test-subj={`nightshiftKnowledgeMethodChat-${run.id}`}
          >
            {label}
          </EuiLink>
        </EuiText>
      ) : (
        text
      )}
    </div>
  );
};

/**
 * The Method of an evidence row learned in an investigation: its title (it opens the
 * investigation), a small tag with its state, and a button that filters the wiki to what it found.
 */
export const InvestigationMethod = ({ id, filters }: { id: string; filters?: FilterActions }) => {
  const info = useInvestigationInfo(id);
  const investigationUrl = useInvestigationUrl();
  const title = investigationLabel(info, id);
  const active = filters?.isActive('learned_in', id) ?? false;
  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      wrap={false}
      data-test-subj={`nightshiftKnowledgeMethod-${id}`}
    >
      <EuiFlexItem css={{ minInlineSize: 0 }}>
        <EuiText
          size="s"
          css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          <EuiLink
            href={investigationUrl(id)}
            title={title}
            data-test-subj={`nightshiftKnowledgeMethodLink-${id}`}
          >
            {title}
          </EuiLink>
        </EuiText>
      </EuiFlexItem>
      {info?.status ? (
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">{info.status}</EuiBadge>
        </EuiFlexItem>
      ) : null}
      {filters ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip
            content={i18n.translate('xpack.nightshift.knowledge.method.filter', {
              defaultMessage: 'Filter the wiki by this investigation',
            })}
          >
            <EuiButtonIcon
              iconType="filter"
              size="xs"
              color={active ? 'primary' : 'text'}
              aria-pressed={active}
              aria-label={i18n.translate('xpack.nightshift.knowledge.method.filterLabel', {
                defaultMessage: 'Filter the wiki by the investigation {title}',
                values: { title },
              })}
              onClick={() => filters.toggle('learned_in', id)}
              data-test-subj={`nightshiftKnowledgeMethodFilter-${id}`}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};

/**
 * A wiki entry's Evidence tab, in the same shared layout as teams and services: its status, then
 * where it was found, grouped by source (with what was read, a link to open it there, and a button
 * that filters the wiki by that source).
 */
export const EntryEvidence = ({
  sources = [],
  evidence = [],
  confirmation,
  updatedAt,
  filters,
  investigations = [],
  learnedIn = [],
}: {
  sources?: string[];
  evidence?: WikiEvidence[];
  /** The investigations it was learned in: one row each, with the investigation as its Method. */
  investigations?: string[];
  /** The runs the record says wrote it: investigations, scans and chats. */
  learnedIn?: LearnedIn[];
  investigationTitle?: string;
  /** The latest person who confirmed it. */
  confirmation?: { user: string; at: string };
  /** When the page was last updated: the time of evidence that has none of its own. */
  updatedAt?: string;
  /** Adds a filter by that source to each row. */
  filters?: FilterActions;
}) => {
  const resolve = useSourceResolver();
  const rows = useMemo(() => buildEvidenceRows(sources, evidence), [sources, evidence]);
  const pageUpdated = i18n.translate('xpack.nightshift.knowledge.evidence.pageUpdated', {
    defaultMessage: 'Page updated',
  });
  const items: EvidenceItem[] = [
    confirmation
      ? {
          key: 'status',
          title: i18n.translate('xpack.nightshift.knowledge.evidence.confirmed', {
            defaultMessage: 'Confirmed by {user}',
            values: { user: confirmation.user },
          }),
          source: { id: 'person', label: confirmation.user, icon: 'user' },
          method: i18n.translate('xpack.nightshift.knowledge.evidence.methodEditedBy', {
            defaultMessage: 'Edited by {user}',
            values: { user: confirmation.user },
          }),
          at: confirmation.at,
        }
      : {
          key: 'status',
          title: i18n.translate('xpack.nightshift.knowledge.evidence.notConfirmed', {
            defaultMessage: 'Written by Nightshift · not confirmed yet',
          }),
          source: { id: 'nightshift', label: 'Nightshift', icon: 'sparkles' },
          method: i18n.translate('xpack.nightshift.knowledge.evidence.methodWritten', {
            defaultMessage: 'Written by Nightshift',
          }),
          at: updatedAt,
          timeNote: updatedAt ? pageUpdated : undefined,
        },
    ...evidenceRuns(investigations, learnedIn).map((run): EvidenceItem => ({
      key: `${run.kind}-${run.id}`,
      source: { id: 'nightshift', label: 'Nightshift', icon: 'sparkles' },
      method:
        run.kind === 'investigation' ? (
          <InvestigationMethod id={run.id} filters={filters} />
        ) : (
          <RunMethod run={run} filters={filters} />
        ),
      title:
        run.kind === 'scan'
          ? i18n.translate('xpack.nightshift.knowledge.evidence.learnedInScan', {
              defaultMessage: 'Learned in a scan',
            })
          : run.kind === 'chat'
            ? i18n.translate('xpack.nightshift.knowledge.evidence.learnedInChat', {
                defaultMessage: 'Learned in a chat',
              })
            : i18n.translate('xpack.nightshift.knowledge.evidence.learnedInInvestigation', {
                defaultMessage: 'Learned in an investigation',
              }),
      at: run.kind === 'investigation' ? updatedAt : (run.at ?? updatedAt),
      timeNote: run.kind === 'investigation' && updatedAt ? pageUpdated : undefined,
      links: [],
    })),
    ...rows.map((row): EvidenceItem => {
      const source = resolve(row.source);
      return {
        key: row.key,
        source: { id: row.source, label: source.name, icon: source.icon },
        method: row.source.endsWith('-import')
          ? i18n.translate('xpack.nightshift.knowledge.evidence.methodImported', {
              defaultMessage: 'Imported from {source}',
              values: { source: source.name },
            })
          : i18n.translate('xpack.nightshift.knowledge.evidence.methodRead', {
              defaultMessage: 'Read from {source}',
              values: { source: source.name },
            }),
        title:
          row.label ??
          i18n.translate('xpack.nightshift.knowledge.evidence.contributed', {
            defaultMessage: 'Read to write this entry',
          }),
        // The evidence has no time of its own, so this is when the page was last updated.
        at: updatedAt,
        timeNote: updatedAt ? pageUpdated : undefined,
        links: row.url
          ? [
              {
                label: i18n.translate('xpack.nightshift.knowledge.evidence.view', {
                  defaultMessage: 'Open in {source}',
                  values: { source: source.name },
                }),
                href: row.url,
                external: true,
              },
            ]
          : [],
        action: filters ? (
          <EuiButtonIcon
            iconType="filter"
            size="xs"
            color={filters.isActive('source', row.source) ? 'primary' : 'text'}
            aria-pressed={filters.isActive('source', row.source)}
            aria-label={i18n.translate('xpack.nightshift.knowledge.evidence.filter', {
              defaultMessage: 'Filter the wiki by {source}',
              values: { source: source.name },
            })}
            onClick={() => filters.toggle('source', row.source)}
            data-test-subj={`nightshiftKnowledgeEvidenceFilter-${row.source}`}
          />
        ) : undefined,
      };
    }),
  ];
  return <EvidenceTab items={items} testSubject="nightshiftKnowledgeEvidence" />;
};
