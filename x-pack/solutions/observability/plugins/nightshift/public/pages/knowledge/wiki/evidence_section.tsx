/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiAccordion,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiNotificationBadge,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { WikiEvidence } from './types';
import { useSourceResolver } from './sources';
import type { FilterActions } from './filter_chips';

export interface EvidenceRow {
  key: string;
  source: string;
  label?: string;
  url?: string;
}

/**
 * One row per thing that was read, and one per source that has no recorded evidence yet, so a page
 * that only knows its sources still shows them.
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
  return rows;
};

/** Where an entry's knowledge came from, with a link to each thing in the source's own UI. */
export const EvidenceSection = ({
  sources = [],
  evidence = [],
  filters,
}: {
  sources?: string[];
  evidence?: WikiEvidence[];
  /** Adds a filter icon to each row: the wiki narrows to what was read from that source. */
  filters?: FilterActions;
}) => {
  const { euiTheme } = useEuiTheme();
  const resolve = useSourceResolver();
  const accordionId = useGeneratedHtmlId({ prefix: 'nightshiftKnowledgeEvidence' });
  const rows = useMemo(() => buildEvidenceRows(sources, evidence), [sources, evidence]);
  if (rows.length === 0) {
    return null;
  }
  return (
    <EuiAccordion
      id={accordionId}
      initialIsOpen={false}
      paddingSize="s"
      data-test-subj="nightshiftKnowledgeEvidence"
      className={css`
        margin-block-end: ${euiTheme.size.base};
      `}
      buttonContent={
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <strong>
              {i18n.translate('xpack.nightshift.knowledge.evidence.title', {
                defaultMessage: 'Evidence',
              })}
            </strong>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiNotificationBadge color="subdued">{rows.length}</EuiNotificationBadge>
          </EuiFlexItem>
        </EuiFlexGroup>
      }
    >
      <EuiText size="xs" color="subdued">
        {i18n.translate('xpack.nightshift.knowledge.evidence.caption', {
          defaultMessage: 'What was read to write this entry, and where to see it',
        })}
      </EuiText>
      <ul
        data-test-subj="nightshiftKnowledgeEvidenceList"
        className={css`
          list-style: none;
          margin: ${euiTheme.size.s} 0 0;
          padding: 0;
        `}
      >
        {rows.map((row) => {
          const source = resolve(row.source);
          return (
            <li
              key={row.key}
              data-test-subj={`nightshiftKnowledgeEvidenceItem-${row.source}`}
              className={css`
                display: flex;
                gap: ${euiTheme.size.s};
                align-items: flex-start;
                padding-block: ${euiTheme.size.xs};
              `}
            >
              <EuiIcon type={source.icon} size="m" aria-hidden />
              <div
                className={css`
                  min-width: 0;
                `}
              >
                <EuiText size="s">{row.label ?? source.name}</EuiText>
                {row.url ? (
                  <EuiLink
                    href={row.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    external
                    data-test-subj="nightshiftKnowledgeEvidenceLink"
                  >
                    {i18n.translate('xpack.nightshift.knowledge.evidence.view', {
                      defaultMessage: 'View in {source}',
                      values: { source: source.name },
                    })}
                  </EuiLink>
                ) : (
                  <EuiText
                    size="xs"
                    color="subdued"
                    data-test-subj="nightshiftKnowledgeEvidenceNoLink"
                  >
                    {i18n.translate('xpack.nightshift.knowledge.evidence.noLink', {
                      defaultMessage: 'No link recorded yet',
                    })}
                  </EuiText>
                )}
              </div>
              {filters ? (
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
                  className={css`
                    margin-inline-start: auto;
                  `}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </EuiAccordion>
  );
};
