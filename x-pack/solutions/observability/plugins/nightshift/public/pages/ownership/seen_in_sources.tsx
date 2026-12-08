/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFilterButton,
  EuiIcon,
  EuiNotificationBadge,
  EuiPopover,
  EuiPopoverFooter,
  EuiSelectable,
  EuiSwitch,
  EuiToolTip,
  type EuiSelectableOption,
} from '@elastic/eui';
import { SEEN_IN_ELASTICSEARCH } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import type { SeenInSource } from '@kbn/nightshift-investigations-plugin/common';
import type { ResolvedSource } from '../knowledge/wiki/sources';
import { shortAgo } from './seen_in_data';

/** How many logos a row shows before "+N". */
export const SEEN_IN_MAX_LOGOS = 4;

/** Elasticsearch data first, then the other sources in the order given. */
export const orderSeenIn = (seenIn: readonly SeenInSource[]): SeenInSource[] => [
  ...seenIn.filter(({ source }) => source === SEEN_IN_ELASTICSEARCH),
  ...seenIn.filter(({ source }) => source !== SEEN_IN_ELASTICSEARCH),
];

const DATA_LABEL = i18n.translate('xpack.nightshift.seenInSources.data', {
  defaultMessage: 'Data',
});

/** "Data: traces, logs, 2 hours ago": what the hover says about one source. */
export const seenInDetail = (entry: SeenInSource, name: string): string =>
  [entry.source === SEEN_IN_ELASTICSEARCH ? DATA_LABEL : name, entry.detail]
    .filter(Boolean)
    .join(': ') + (entry.last_seen ? `, ${shortAgo(entry.last_seen)}` : '');

/**
 * The Seen in cell: one logo per source (Elasticsearch data first), up to four and then "+N", with
 * the detail of each on hover.
 */
export const SeenInLogos = ({
  seenIn,
  resolve,
  dataLine,
  testSubject,
}: {
  seenIn: readonly SeenInSource[];
  resolve: (id: string) => ResolvedSource;
  /** What to say for the Elasticsearch data (its signals and datasets), instead of the default. */
  dataLine?: string;
  testSubject: string;
}) => {
  const ordered = orderSeenIn(seenIn);
  if (ordered.length === 0) {
    return <span aria-label={NOT_SEEN}>—</span>;
  }
  const shown = ordered.slice(0, SEEN_IN_MAX_LOGOS);
  const more = ordered.length - shown.length;
  const detail = ordered.map((entry) =>
    entry.source === SEEN_IN_ELASTICSEARCH && dataLine
      ? dataLine
      : seenInDetail(entry, resolve(entry.source).name)
  );
  return (
    <EuiToolTip
      content={
        <>
          {detail.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </>
      }
    >
      <span
        tabIndex={0}
        role="img"
        aria-label={detail.join('; ')}
        css={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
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
 * Source as a multi-select: logos and counts, Elasticsearch data among them, and a switch to match
 * all the chosen sources instead of any of them.
 */
export const SourceMultiFilter = ({
  options,
  selected,
  matchAll,
  onChange,
  testSubject,
}: {
  options: SourceOptionCount[];
  selected: string[];
  matchAll: boolean;
  onChange: (changes: { source: string | undefined; match: string | undefined }) => void;
  testSubject: string;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const label = i18n.translate('xpack.nightshift.seenInSources.source', {
    defaultMessage: 'Source',
  });
  const selectable: Array<EuiSelectableOption<{ value: string }>> = options.map((option) => ({
    key: option.value,
    value: option.value,
    label: option.label,
    checked: selected.includes(option.value) ? 'on' : undefined,
    prepend: option.icon,
    append: (
      <EuiNotificationBadge color="subdued" size="s">
        {option.count}
      </EuiNotificationBadge>
    ),
    'data-test-subj': `${testSubject}Option-${option.value}`,
  }));
  const apply = (next: string[], all: boolean) =>
    onChange({
      source: next.length > 0 ? next.join(',') : undefined,
      match: all && next.length > 1 ? 'all' : undefined,
    });
  return (
    <EuiPopover
      aria-label={label}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      button={
        <EuiFilterButton
          iconType="chevronSingleDown"
          isSelected={isOpen}
          hasActiveFilters={selected.length > 0}
          numActiveFilters={selected.length}
          numFilters={options.length}
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj={`${testSubject}Button`}
        >
          {label}
        </EuiFilterButton>
      }
    >
      <EuiSelectable<{ value: string }>
        aria-label={label}
        options={selectable}
        onChange={(next) =>
          apply(
            next.filter(({ checked }) => checked === 'on').map(({ value }) => value as string),
            matchAll
          )
        }
        listProps={{ isVirtualized: false }}
      >
        {(list) => <div css={{ minInlineSize: 240 }}>{list}</div>}
      </EuiSelectable>
      <EuiPopoverFooter>
        <EuiSwitch
          compressed
          label={i18n.translate('xpack.nightshift.seenInSources.matchAll', {
            defaultMessage: 'Match all selected (off: match any)',
          })}
          checked={matchAll}
          onChange={(event) => apply(selected, event.target.checked)}
          data-test-subj={`${testSubject}MatchAll`}
        />
      </EuiPopoverFooter>
    </EuiPopover>
  );
};
