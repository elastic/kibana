/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiIcon, EuiNotificationBadge, EuiToolTip } from '@elastic/eui';
import { SEEN_IN_ELASTICSEARCH } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React from 'react';
import type { SeenInSource } from '@kbn/nightshift-investigations-plugin/common';
import type { ResolvedSource } from '../knowledge/wiki/sources';
import { FilterDropdown } from './filter_dropdown';
import { useFilterEmptyStates } from './filter_empty_states';
import { shortAgo } from './seen_in_data';

/** How many logos a row shows before "+N". */
export const SEEN_IN_MAX_LOGOS = 4;

/** Elasticsearch data first, then the other sources in the order given. */
export const orderSeenIn = (seenIn: readonly SeenInSource[]): SeenInSource[] => [
  ...seenIn.filter(({ source }) => source === SEEN_IN_ELASTICSEARCH),
  ...seenIn.filter(({ source }) => source !== SEEN_IN_ELASTICSEARCH),
];

/** "Rootly: Payments, 2h": what the hover says about one source (its name, then any detail). */
export const seenInDetail = (entry: SeenInSource, name: string): string =>
  [name, entry.detail].filter(Boolean).join(': ') +
  (entry.last_seen ? `, ${shortAgo(entry.last_seen)}` : '');

/**
 * The Seen in cell: one logo per source (Elasticsearch data first), up to four and then "+N", with
 * each source named on hover. Telemetry (traces, logs, metrics) is the Telemetry column's.
 */
export const SeenInLogos = ({
  seenIn,
  resolve,
  testSubject,
}: {
  seenIn: readonly SeenInSource[];
  resolve: (id: string) => ResolvedSource;
  testSubject: string;
}) => {
  const ordered = orderSeenIn(seenIn);
  if (ordered.length === 0) {
    return <span aria-label={NOT_SEEN}>—</span>;
  }
  const shown = ordered.slice(0, SEEN_IN_MAX_LOGOS);
  const more = ordered.length - shown.length;
  const detail = ordered.map((entry) => seenInDetail(entry, resolve(entry.source).name));
  // Found by more than one source: the sources were linked into one record (see the weave).
  const several =
    ordered.length > 1
      ? i18n.translate('xpack.nightshift.seenInSources.several', {
          defaultMessage: 'Found in {count} sources',
          values: { count: ordered.length },
        })
      : undefined;
  return (
    <EuiToolTip
      content={
        <>
          {several ? (
            <div>
              <strong>{several}</strong>
            </div>
          ) : null}
          {detail.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </>
      }
    >
      <span
        tabIndex={0}
        role="img"
        aria-label={[several, ...detail].filter(Boolean).join('; ')}
        data-source-count={ordered.length}
        css={{ display: 'inline-flex', alignItems: 'center', gap: 6, verticalAlign: 'middle' }}
        data-test-subj={testSubject}
      >
        {shown.map((entry) => (
          <EuiIcon
            key={entry.source}
            type={resolve(entry.source).icon}
            size="m"
            aria-hidden
            data-test-subj={`${testSubject}-${entry.source}`}
          />
        ))}
        {more > 0 ? (
          <EuiNotificationBadge color="subdued" size="s" data-test-subj={`${testSubject}-more`}>
            {`+${more}`}
          </EuiNotificationBadge>
        ) : null}
      </span>
    </EuiToolTip>
  );
};

const NOT_SEEN = i18n.translate('xpack.nightshift.seenInSources.none', {
  defaultMessage: 'Not seen anywhere yet',
});

export interface SourceOptionCount {
  value: string;
  label: string;
  count: number;
  icon: React.ReactNode;
}

/** Elasticsearch data first, then every source some row was seen in, most rows first. */
export const sourceOptionsFor = (
  rows: ReadonlyArray<{ sourceIds: string[] }>,
  resolve: (id: string) => ResolvedSource
): SourceOptionCount[] => {
  const counts = new Map<string, number>();
  for (const row of rows) {
    row.sourceIds.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
  }
  return [...counts]
    .map(([value, count]) => ({
      value,
      label: resolve(value).name,
      count,
      icon: <EuiIcon type={resolve(value).icon} size="s" aria-hidden />,
    }))
    .sort(
      (a, b) =>
        Number(b.value === SEEN_IN_ELASTICSEARCH) - Number(a.value === SEEN_IN_ELASTICSEARCH) ||
        b.count - a.count ||
        a.label.localeCompare(b.label)
    );
};

/**
 * Source as a multi-select in the shared filter dropdown: logos and counts, Elasticsearch data
 * first, matching any of the chosen sources, and a Clear link while something is chosen.
 */
export const SourceMultiFilter = ({
  options,
  selected,
  onChange,
  testSubject,
  bare = false,
}: {
  options: SourceOptionCount[];
  selected: string[];
  /** Inside a filter bar's one EuiFilterGroup: no group of its own. */
  bare?: boolean;
  onChange: (changes: { source: string | undefined }) => void;
  testSubject: string;
}) => {
  const apply = (next: string[]) =>
    onChange({ source: next.length > 0 ? next.join(',') : undefined });
  const empty = useFilterEmptyStates();
  return (
    <FilterDropdown
      multiple
      bare={bare}
      emptyState={empty.source}
      label={i18n.translate('xpack.nightshift.seenInSources.source', {
        defaultMessage: 'Source',
      })}
      options={options}
      values={selected}
      onChangeMany={apply}
      onClear={() => apply([])}
      testSubject={testSubject}
    />
  );
};
