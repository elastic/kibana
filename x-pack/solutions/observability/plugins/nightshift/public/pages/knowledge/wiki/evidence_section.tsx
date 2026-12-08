/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiButtonIcon } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EvidenceTab, type EvidenceItem } from '../../../components/ui/evidence_tab';
import type { WikiEvidence } from './types';
import { useSourceResolver } from './sources';
import type { FilterActions } from './filter_chips';
import { useInvestigationUrl } from './details_panel';
import { shortInvestigationLabel } from './use_investigation_infos';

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

/** How many items the Evidence tab lists: the status line, each source row, each investigation. */
export const entryEvidenceCount = (
  sources: readonly string[],
  evidence: readonly WikiEvidence[],
  investigations: readonly string[]
): number => 1 + buildEvidenceRows(sources, evidence).length + investigations.length;

/**
 * A wiki entry's Evidence tab, in the same shared layout as teams and services: its status, where
 * it was found (one row per source, with what was read and a link where one was recorded, and a
 * button that filters the wiki by that source), and the investigations it came from.
 */
export const EntryEvidence = ({
  sources = [],
  evidence = [],
  investigations = [],
  investigationTitle,
  confirmation,
  filters,
}: {
  sources?: string[];
  evidence?: WikiEvidence[];
  /** Investigation ids it came from, newest first. */
  investigations?: string[];
  /** The first one's title, when known; the others show a short id. */
  investigationTitle?: string;
  /** The latest person who confirmed it. */
  confirmation?: { user: string; at: string };
  /** Adds a filter by that source to each row. */
  filters?: FilterActions;
}) => {
  const resolve = useSourceResolver();
  const investigationUrl = useInvestigationUrl();
  const rows = useMemo(() => buildEvidenceRows(sources, evidence), [sources, evidence]);
  const items: EvidenceItem[] = [
    {
      key: 'status',
      kind: 'status',
      icon: confirmation ? 'checkCircleFill' : 'info',
      title: confirmation
        ? i18n.translate('xpack.nightshift.knowledge.evidence.confirmed', {
            defaultMessage: 'Confirmed by {user}',
            values: { user: confirmation.user },
          })
        : i18n.translate('xpack.nightshift.knowledge.evidence.notConfirmed', {
            defaultMessage: 'Written by Nightshift · not confirmed yet',
          }),
      at: confirmation?.at,
    },
    ...rows.map((row): EvidenceItem => {
      const source = resolve(row.source);
      return {
        key: row.key,
        kind: 'sources',
        icon: source.icon,
        iconLabel: source.name,
        title: source.name,
        titleNote: source.type,
        detail:
          row.label ??
          i18n.translate('xpack.nightshift.knowledge.evidence.contributed', {
            defaultMessage: 'Read to write this entry',
          }),
        links: row.url
          ? [
              {
                label: i18n.translate('xpack.nightshift.knowledge.evidence.view', {
                  defaultMessage: 'View in {source}',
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
    ...investigations.map((id, index): EvidenceItem => ({
      key: `investigation:${id}`,
      kind: 'investigations',
      icon: 'search',
      title: index === 0 && investigationTitle ? investigationTitle : shortInvestigationLabel(id),
      links: [
        {
          label: i18n.translate('xpack.nightshift.knowledge.evidence.openInvestigation', {
            defaultMessage: 'Open',
          }),
          href: investigationUrl(id),
        },
      ],
    })),
  ];
  return <EvidenceTab items={items} testSubject="nightshiftKnowledgeEvidence" />;
};
