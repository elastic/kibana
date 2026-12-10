/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { EuiButtonEmpty, EuiLink, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import { DetectionSeverityBadge } from './detection_badge';
import { countAttention, splitAttention, type AttentionRow } from './needs_attention_rows';
import * as t from './needs_attention_translations';

export interface AttentionItem extends AttentionRow {
  /** The name the lead uses, which opens the conversation on this alert's or finding's step. */
  readonly name: string;
  /** What follows the grey kind word on the second line. */
  readonly detail?: ReactNode;
  /** Opens the row. A row with none has a plain name. */
  readonly onOpen?: (trigger: HTMLElement) => void;
  /** On the name, which is the link where the row opens. */
  readonly 'data-test-subj'?: string;
}

const SEVERITY_COLUMN = '5.5rem';

/**
 * The alerts and the policy findings that need a look, in one shape: a severity dot and word in a fixed column, the name,
 * and a grey line that starts with which it is. Three rows show, a policy finding that still matches is always among
 * them, and "Show N more" is the last thing in the list and stays at its foot when opened.
 */
export const NeedsAttentionList = ({
  items,
  note,
  'data-test-subj': dataTestSubj = 'aiNeedsAttention',
}: {
  items: readonly AttentionItem[];
  /** One grey line under the heading, for a fact that holds for the whole list. */
  note?: ReactNode;
  'data-test-subj'?: string;
}) => {
  const { euiTheme } = useEuiTheme();
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const { shown, more } = useMemo(() => splitAttention(items), [items]);
  if (items.length === 0) return null;
  const { alerts, findings } = countAttention(items);
  const counts = [
    ...(alerts > 0 ? [t.ALERT_COUNT(alerts)] : []),
    ...(findings > 0 ? [t.FINDING_COUNT(findings)] : []),
  ].join(' · ');
  const rows = expanded ? [...shown, ...more] : shown;
  return (
    <div data-test-subj={dataTestSubj}>
      <EuiTitle size="xs">
        <h3>
          {t.TITLE}{' '}
          <EuiText
            size="s"
            color="subdued"
            component="span"
            data-test-subj="aiNeedsAttentionCounts"
          >
            {counts}
          </EuiText>
        </h3>
      </EuiTitle>
      {note && (
        <EuiText size="xs" color="subdued" data-test-subj="aiNeedsAttentionNote">
          {note}
        </EuiText>
      )}
      <ul id={listId} css={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {rows.map((row) => (
          <li
            key={row.key}
            data-test-subj="aiNeedsAttentionRow"
            css={{
              display: 'grid',
              gridTemplateColumns: `${SEVERITY_COLUMN} minmax(0, 1fr)`,
              columnGap: euiTheme.size.s,
              paddingBlock: euiTheme.size.s,
              borderBlockStart: euiTheme.border.thin,
              '&:first-of-type': { borderBlockStart: 'none' },
            }}
          >
            <div css={{ paddingBlockStart: euiTheme.size.xxs }}>
              <DetectionSeverityBadge severity={row.severity} />
            </div>
            <div css={{ minWidth: 0 }}>
              <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
                {row.onOpen ? (
                  <EuiLink
                    onClick={(event: React.MouseEvent<HTMLElement>) =>
                      row.onOpen?.(event.currentTarget)
                    }
                    data-test-subj={row['data-test-subj'] ?? 'aiNeedsAttentionName'}
                  >
                    <strong>{row.name}</strong>
                  </EuiLink>
                ) : (
                  <strong data-test-subj={row['data-test-subj'] ?? 'aiNeedsAttentionName'}>
                    {row.name}
                  </strong>
                )}
              </EuiText>
              <EuiText size="xs" color="subdued" css={{ overflowWrap: 'anywhere' }}>
                {row.kind === 'finding' ? t.POLICY_FINDING : t.ALERT}
                {row.detail && (
                  <>
                    {' · '}
                    {row.detail}
                  </>
                )}
              </EuiText>
            </div>
          </li>
        ))}
      </ul>
      {more.length > 0 && (
        <div css={{ paddingInlineStart: `calc(${SEVERITY_COLUMN} + ${euiTheme.size.s})` }}>
          <EuiButtonEmpty
            size="xs"
            flush="left"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded((open) => !open)}
            data-test-subj="aiNeedsAttentionMore"
          >
            {expanded ? t.SHOW_FEWER : t.SHOW_MORE(more.length)}
          </EuiButtonEmpty>
        </div>
      )}
    </div>
  );
};
