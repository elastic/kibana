/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiIcon, EuiText, useEuiTheme, type IconType } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { RecordRef } from './action_model';

export interface EvidenceItem {
  readonly key: string;
  readonly icon: IconType;
  /** What the record is, in words, with any code in `<code>`. */
  readonly what: React.ReactNode;
  /** Short tags on the row: how it was matched, and that it is mock data. */
  readonly tags?: ReadonlyArray<{ readonly label: string; readonly mock?: boolean }>;
  /** Where the record came from: the source and, for a process's events, the process. */
  readonly source: string;
  readonly record: RecordRef;
  /** The words a screen reader says for the row. */
  readonly label: string;
}

export const EVIDENCE_LIST_TEST_ID = 'aiActionEvidence';

const OPEN_RECORD = (what: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.evidenceList.open', {
    defaultMessage: 'Open the record: {what}',
    values: { what },
  });

/** One list of the records an action rests on. A row is one record, and the whole row opens it. */
export const EvidenceList = ({
  items,
  onOpen,
}: {
  items: readonly EvidenceItem[];
  onOpen: (trigger: HTMLElement, record: RecordRef) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      data-test-subj={EVIDENCE_LIST_TEST_ID}
      css={{
        border: euiTheme.border.thin,
        borderRadius: euiTheme.border.radius.medium,
        background: euiTheme.colors.backgroundBasePlain,
        overflow: 'hidden',
      }}
    >
      {items.map(({ key, icon, what, tags, source, record, label }) => (
        <button
          key={key}
          type="button"
          aria-label={OPEN_RECORD(label)}
          onClick={(event) => onOpen(event.currentTarget, record)}
          data-test-subj="aiActionEvidenceRow"
          css={css`
            display: grid;
            grid-template-columns: 18px minmax(0, 1fr) auto 16px;
            column-gap: ${euiTheme.size.s};
            align-items: center;
            width: 100%;
            padding: ${euiTheme.size.xs} ${euiTheme.size.s};
            border: 0;
            border-top: ${euiTheme.border.thin};
            background: transparent;
            font: inherit;
            color: inherit;
            text-align: left;
            cursor: pointer;
            &:first-of-type {
              border-top: 0;
            }
            &:hover {
              background: ${euiTheme.colors.backgroundBaseSubdued};
            }
            &:focus-visible {
              outline: ${euiTheme.border.width.thick} solid ${euiTheme.colors.primary};
              outline-offset: -2px;
            }
          `}
        >
          <EuiIcon type={icon} size="s" color="subdued" aria-hidden={true} />
          <EuiText size="s" css={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {what}
            {tags?.map(({ label: tag, mock }) => (
              <EuiBadge
                key={tag}
                color={mock ? 'warning' : 'hollow'}
                css={{ marginInlineStart: euiTheme.size.xs }}
              >
                {tag}
              </EuiBadge>
            ))}
          </EuiText>
          <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
            {source}
          </EuiText>
          <EuiIcon type="chevronSingleRight" size="s" color="subdued" aria-hidden={true} />
        </button>
      ))}
    </div>
  );
};

/** A code word inside a row's text. */
export const Code = ({ children }: { children: React.ReactNode }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <code css={{ fontFamily: euiTheme.font.familyCode, fontSize: euiTheme.size.m }}>
      {children}
    </code>
  );
};
