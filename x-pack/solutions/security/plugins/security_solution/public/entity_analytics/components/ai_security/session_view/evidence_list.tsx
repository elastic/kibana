/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiIcon,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { RecordRef } from './action_model';
import { EvidenceDetails, type EvidenceKind } from './evidence_record';

export interface EvidenceItem {
  readonly key: string;
  readonly kind: EvidenceKind;
  readonly icon: IconType;
  /** What the record is, in words, with any code in `<code>`. */
  readonly what: React.ReactNode;
  /** Short tags on the row: how it was matched, and that it is mock data. */
  readonly tags?: ReadonlyArray<{ readonly label: string; readonly mock?: boolean }>;
  /** In a sentence, what a tag means. Shown under the facts of the open row. */
  readonly note?: string;
  /** Where the record came from: the source and, for a process's events, the process. */
  readonly source: string;
  readonly record: RecordRef;
  /** The words a screen reader says for the row. */
  readonly label: string;
}

export const EVIDENCE_LIST_TEST_ID = 'aiActionEvidence';

const SHOW_RECORD = (what: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.evidenceList.show', {
    defaultMessage: 'Show the record: {what}',
    values: { what },
  });

const EvidenceRow = ({
  item,
  isOpen,
  onToggle,
  onOpen,
}: {
  item: EvidenceItem;
  isOpen: boolean;
  onToggle: (isOpen: boolean) => void;
  onOpen: (trigger: HTMLElement, record: RecordRef) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const id = useGeneratedHtmlId({ prefix: 'aiEvidenceRow' });
  const { kind, icon, what, tags, note, source, record, label } = item;
  return (
    <EuiAccordion
      id={id}
      arrowDisplay="right"
      forceState={isOpen ? 'open' : 'closed'}
      onToggle={onToggle}
      paddingSize="none"
      buttonProps={{ 'aria-label': SHOW_RECORD(label) }}
      buttonElement="button"
      data-test-subj="aiActionEvidenceRow"
      css={css`
        border-top: ${euiTheme.border.thin};
        &:first-of-type {
          border-top: 0;
        }
        .euiAccordion__triggerWrapper {
          padding: ${euiTheme.size.xs} ${euiTheme.size.s};
        }
        .euiAccordion__triggerWrapper:hover {
          background: ${euiTheme.colors.backgroundBaseSubdued};
        }
        .euiAccordion__button {
          min-width: 0;
        }
        /* The row's content fills the button, so the source sits at the right edge, before the arrow. */
        .euiAccordion__buttonContent {
          flex-grow: 1;
          min-width: 0;
        }
        /* A focused row gets the focus ring, not an underline from end to end. */
        .euiAccordion__button:hover,
        .euiAccordion__button:focus,
        .euiAccordion__button:hover *,
        .euiAccordion__button:focus * {
          text-decoration: none;
        }
      `}
      buttonContent={
        <span
          css={css`
            display: grid;
            grid-template-columns: 18px minmax(0, 1fr) auto;
            column-gap: ${euiTheme.size.s};
            align-items: center;
            width: 100%;
          `}
        >
          <EuiIcon type={icon} size="s" color="subdued" aria-hidden={true} />
          <EuiText size="s" component="span" css={{ minWidth: 0, overflowWrap: 'anywhere' }}>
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
          <EuiText size="xs" component="span" color="subdued" css={{ whiteSpace: 'nowrap' }}>
            {source}
          </EuiText>
        </span>
      }
    >
      {isOpen && (
        <div css={{ padding: `${euiTheme.size.xs} ${euiTheme.size.s} ${euiTheme.size.s}` }}>
          <EvidenceDetails kind={kind} record={record} note={note} onOpen={onOpen} />
        </div>
      )}
    </EuiAccordion>
  );
};

/**
 * One list of the records an action rests on. A row is one record, and opening it shows the record
 * where it is. Which rows are open is the caller's, so it can outlive the list.
 */
export const EvidenceList = ({
  items,
  openKeys,
  onToggle,
  onOpen,
}: {
  items: readonly EvidenceItem[];
  openKeys: ReadonlySet<string>;
  onToggle: (key: string, isOpen: boolean) => void;
  /** The way out: the document flyout of a record. */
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
      {items.map((item) => (
        <EvidenceRow
          key={item.key}
          item={item}
          isOpen={openKeys.has(item.key)}
          onToggle={(isOpen) => onToggle(item.key, isOpen)}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
};

export { Code } from './code_word';
