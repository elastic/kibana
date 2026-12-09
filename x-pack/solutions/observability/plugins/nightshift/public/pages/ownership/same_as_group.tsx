/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiNotificationBadge,
  EuiPagination,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useOwnershipApiActions } from '../../data/ownership/use_ownership_api';
import { useConnectedSources } from './connected_sources';
import { oneLine, RowDecisions } from './flyout_section';
import { knownSource } from './observation_source';
import type { SameAsRow, SameAsSide } from './same_as';
import { useRunDecisions } from './use_run_decisions';

export const SAME_AS_TITLE = i18n.translate('xpack.nightshift.sameAs.title', {
  defaultMessage: 'Same as?',
});

/** "Merged checkout-api into Checkout API", or how many pairs were merged. */
export const mergedTitle = (count: number, last?: { kept_name: string; linked_name: string }) =>
  count === 1 && last
    ? i18n.translate('xpack.nightshift.sameAs.merged', {
        defaultMessage: 'Merged {linked} into {kept}',
        values: { linked: last.linked_name, kept: last.kept_name },
      })
    : i18n.translate('xpack.nightshift.sameAs.mergedMany', {
        defaultMessage: 'Merged {count, plural, one {# pair} other {# pairs}}',
        values: { count },
      });

/** Rows shown at a time: the rest are a page away. */
export const SAME_AS_PAGE_SIZE = 5;

const OPEN_KEY = 'nightshift.sameAs.open';
// Remembered for the session; collapsed until the user opens it, and never opened for them.
let openChoice = false;
const readOpen = () => {
  try {
    return window.sessionStorage.getItem(OPEN_KEY) === 'true';
  } catch {
    return openChoice;
  }
};
const saveOpen = (open: boolean) => {
  try {
    window.sessionStorage.setItem(OPEN_KEY, String(open));
  } catch {
    // Storage is blocked: the module variable still remembers it.
    openChoice = open;
  }
};

/** One side of a pair: its source logos, then its name, "(GitHub)" in the accessible name. */
const Side = ({ side, testSubject }: { side: SameAsSide; testSubject: string }) => {
  const { resolve } = useConnectedSources();
  const named = side.sources.map((id) => {
    const own = knownSource(id);
    const shown = resolve(id);
    return { id, label: own.known ? own.label : shown.name, icon: own.icon ?? shown.icon };
  });
  const where = named.map(({ label }) => label).join(', ');
  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      wrap={false}
      css={{ minWidth: 0 }}
      data-test-subj={testSubject}
    >
      {named.map(({ id, label, icon }) => (
        <EuiFlexItem grow={false} key={id}>
          <EuiToolTip content={label} disableScreenReaderOutput>
            <EuiIcon type={icon} size="s" aria-hidden data-test-subj={`${testSubject}-${id}`} />
          </EuiToolTip>
        </EuiFlexItem>
      ))}
      <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
        <span css={oneLine} title={where ? `${side.name} (${where})` : side.name}>
          <strong>{side.name}</strong>
          {where ? <span className="euiScreenReaderOnly">{` (${where})`}</span> : null}
        </span>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/**
 * The "Same as?" group of a Suggestions tab: one row per pair of records that may be one thing,
 * found by different sources ("checkout-api (GitHub) ↔ Checkout API (PagerDuty)"), with Accept
 * (merge) and Dismiss. Collapsed by default, five rows a page, highest score first. "Accept these
 * 5" merges only the rows on the page. Renders nothing without rows.
 */
export const SameAsGroup = ({
  rows,
  canManage,
  testSubject = 'nightshiftSameAs',
}: {
  rows: readonly SameAsRow[];
  canManage: boolean;
  testSubject?: string;
}) => {
  const { acceptSameAs, dismissSameAs } = useOwnershipApiActions();
  const runDecisions = useRunDecisions();
  const [isOpen, setIsOpen] = useState(readOpen);
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => [...rows].sort((a, b) => b.score - a.score), [rows]);
  if (rows.length === 0) {
    return null;
  }
  const pageCount = Math.ceil(sorted.length / SAME_AS_PAGE_SIZE);
  // Accepting or dismissing shrinks the list: stay on this page, or the last one left.
  const current = Math.min(page, pageCount - 1);
  const visible = sorted.slice(current * SAME_AS_PAGE_SIZE, (current + 1) * SAME_AS_PAGE_SIZE);

  const accept = async (items: readonly SameAsRow[]) => {
    let last: { kept_name: string; linked_name: string } | undefined;
    await runDecisions(
      items,
      async (row) => {
        last = await acceptSameAs.mutateAsync({
          kind: row.kind,
          id: row.holder.id,
          otherId: row.other.id,
        });
      },
      (count) => mergedTitle(count, last)
    );
  };
  const dismiss = (items: readonly SameAsRow[]) =>
    runDecisions(
      items,
      (row) =>
        dismissSameAs.mutateAsync({ kind: row.kind, id: row.holder.id, otherId: row.other.id }),
      (count) =>
        i18n.translate('xpack.nightshift.sameAs.dismissed', {
          defaultMessage:
            'Kept {count, plural, one {# pair} other {# pairs}} apart: not suggested again',
          values: { count },
        })
    );

  const columns: Array<EuiBasicTableColumn<SameAsRow>> = [
    {
      name: i18n.translate('xpack.nightshift.sameAs.pair', { defaultMessage: 'Records' }),
      render: (row: SameAsRow) => (
        <EuiToolTip content={row.reason} position="top" display="block">
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            responsive={false}
            wrap={false}
            css={{ minWidth: 0 }}
          >
            <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
              <Side side={row.holder} testSubject={`${testSubject}-holder-${row.key}`} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiIcon
                type="merge"
                size="s"
                color="subdued"
                aria-label={i18n.translate('xpack.nightshift.sameAs.sameAs', {
                  defaultMessage: 'same as',
                })}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false} css={{ minWidth: 0 }}>
              <Side side={row.other} testSubject={`${testSubject}-other-${row.key}`} />
            </EuiFlexItem>
            <span
              className="euiScreenReaderOnly"
              data-test-subj={`${testSubject}-reason-${row.key}`}
            >
              {row.reason}
            </span>
          </EuiFlexGroup>
        </EuiToolTip>
      ),
    },
    ...(canManage
      ? [
          {
            name: '',
            width: '64px',
            align: 'right',
            render: (row: SameAsRow) => (
              <RowDecisions
                name={`sameAs-${row.key}`}
                verb="accept"
                label={i18n.translate('xpack.nightshift.sameAs.rowLabel', {
                  defaultMessage: '{other} as the same as {holder}',
                  values: { other: row.other.name, holder: row.holder.name },
                })}
                onAdd={() => accept([row])}
                onDismiss={() => dismiss([row])}
              />
            ),
          } as EuiBasicTableColumn<SameAsRow>,
        ]
      : []),
  ];

  return (
    <div data-test-subj={testSubject}>
      <EuiAccordion
        id={`${testSubject}-group`}
        forceState={isOpen ? 'open' : 'closed'}
        onToggle={(open) => {
          saveOpen(open);
          setIsOpen(open);
        }}
        paddingSize="none"
        buttonContent={
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                <strong>{SAME_AS_TITLE}</strong>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiNotificationBadge
                size="s"
                color="subdued"
                data-test-subj={`${testSubject}-count`}
              >
                {rows.length}
              </EuiNotificationBadge>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
        extraAction={
          canManage ? (
            <EuiButtonEmpty
              size="xs"
              iconType="check"
              onClick={() => accept(visible)}
              data-test-subj={`${testSubject}-acceptPage`}
            >
              {i18n.translate('xpack.nightshift.sameAs.acceptPage', {
                defaultMessage: 'Accept these {count}',
                values: { count: visible.length },
              })}
            </EuiButtonEmpty>
          ) : undefined
        }
      >
        <EuiSpacer size="s" />
        <EuiBasicTable<SameAsRow>
          tableLayout="auto"
          compressed
          items={visible}
          itemId="key"
          columns={columns}
          tableCaption={SAME_AS_TITLE}
          rowProps={(row) => ({ 'data-test-subj': `${testSubject}-row-${row.key}` })}
        />
        {pageCount > 1 ? (
          <>
            <EuiSpacer size="s" />
            <EuiFlexGroup justifyContent="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiPagination
                  compressed
                  pageCount={pageCount}
                  activePage={current}
                  onPageClick={setPage}
                  aria-label={SAME_AS_TITLE}
                  data-test-subj={`${testSubject}-pagination`}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          </>
        ) : null}
      </EuiAccordion>
    </div>
  );
};
