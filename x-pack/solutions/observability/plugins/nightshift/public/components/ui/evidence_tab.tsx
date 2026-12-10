/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBasicTable,
  EuiButtonEmpty,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type Criteria,
  type EuiBasicTableColumn,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { relativeTime } from '../../pages/ownership/seen_in_data';

/**
 * The Evidence tab of a team, service or wiki entry flyout: one table of evidence events, newest
 * first. Each says when, which connector it came from (Elasticsearch, GitHub, Rootly...), how it
 * was found (an investigation, a scan, an import, the UI...), what was seen, and links to open it.
 * Source is never "Investigation" — that belongs under Learned in.
 */

export interface EvidenceItemLink {
  label: string;
  href: string;
  /** Opens in a new tab (another system's page). */
  external?: boolean;
  /** For links inside Kibana: navigate without a full reload. */
  onClick?: (event: React.MouseEvent) => void;
}

export interface EvidenceItemSource {
  /** `github`, `elasticsearch`...: the source filter groups by it. */
  id: string;
  label: string;
  /** The source's logo. */
  icon?: IconType;
}

export interface EvidenceItem {
  key: string;
  /** What was seen, one line: "Owner: Risk", "Known as Platform Billing in PagerDuty". */
  title: string;
  source: EvidenceItemSource;
  /** Secondary text under the title, such as "Reported by Nightshift agent". */
  note?: string;
  /** The long evidence text, folded under "Details". */
  detail?: string;
  /** ISO time. Rows without one show "Time not recorded" and sort last. */
  at?: string;
  /** Which time it is when it is not the evidence's own ("Page updated"), muted under it. */
  timeNote?: string;
  links?: EvidenceItemLink[];
  /** How it was found (an investigation, "Imported from PagerDuty"); the Method column shows when any row has one. */
  method?: React.ReactNode;
  /** Sandbox connector instance (name), when known — separate from system Source. */
  connector?: string;
  /** Something extra at the end of the row, such as a filter button. */
  action?: React.ReactNode;
  /** The system has a page for what was read, but none was recorded: said under Details. */
  missingLink?: boolean;
}

/**
 * With more rows than this, a source filter and a search box appear above the table.
 * 0 = always show once there is any evidence (so short tables can still filter by source).
 */
export const EVIDENCE_CONTROLS_FROM = 0;
/** The folded details show this many characters until "Show more". */
export const EVIDENCE_DETAIL_CLAMP = 400;

export type EvidenceSortField = 'at' | 'source';
export interface EvidenceSort {
  field: EvidenceSortField;
  direction: 'asc' | 'desc';
}

const timeOf = (item: EvidenceItem) => (item.at ? Date.parse(item.at) : NaN);

/** Newest first; rows with no time come last, whichever way it is sorted. */
const byTime = (direction: 'asc' | 'desc') => (a: EvidenceItem, b: EvidenceItem) => {
  const [x, y] = [timeOf(a), timeOf(b)];
  if (Number.isNaN(x) || Number.isNaN(y)) {
    return Number.isNaN(x) === Number.isNaN(y) ? 0 : Number.isNaN(x) ? 1 : -1;
  }
  return direction === 'desc' ? y - x : x - y;
};

/** The rows for a source filter and a search, in the order asked for (newest first by default). */
export const evidenceRows = (
  items: readonly EvidenceItem[],
  {
    source,
    query,
    sort = { field: 'at', direction: 'desc' },
  }: { source?: string; query?: string; sort?: EvidenceSort } = {}
): EvidenceItem[] => {
  const needle = query?.trim().toLowerCase();
  const matching = items.filter(
    (item) =>
      (!source || item.source.id === source) &&
      (!needle ||
        [
          item.title,
          item.detail,
          item.source.label,
          typeof item.method === 'string' ? item.method : undefined,
        ]
          .filter(Boolean)
          .some((text) => text!.toLowerCase().includes(needle)))
  );
  const newest = byTime('desc');
  return [...matching].sort(
    sort.field === 'source'
      ? (a, b) =>
          (sort.direction === 'asc' ? 1 : -1) * a.source.label.localeCompare(b.source.label) ||
          newest(a, b)
      : byTime(sort.direction)
  );
};

/** The sources present, with how many rows each has: the biggest first. */
export const evidenceSourceCounts = (items: readonly EvidenceItem[]) => {
  const counts = new Map<string, { id: string; label: string; count: number }>();
  for (const { source } of items) {
    const entry = counts.get(source.id) ?? { id: source.id, label: source.label, count: 0 };
    entry.count += 1;
    counts.set(source.id, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

const shrink = css`
  min-inline-size: 0;
`;

const ellipsis = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const NOT_RECORDED = i18n.translate('xpack.nightshift.evidenceTab.noTime', {
  defaultMessage: 'Time not recorded',
});

const When = ({ item }: { item: EvidenceItem }) =>
  item.at ? (
    <EuiToolTip content={new Date(item.at).toLocaleString()} position="top">
      <span tabIndex={0} data-test-subj="nightshiftEvidenceWhen" title={item.at}>
        <EuiText size="s" component="span" css={{ whiteSpace: 'nowrap' }}>
          {relativeTime(item.at)}
        </EuiText>
        {item.timeNote ? (
          <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
            {item.timeNote}
          </EuiText>
        ) : null}
      </span>
    </EuiToolTip>
  ) : (
    <EuiText size="s" color="subdued" data-test-subj="nightshiftEvidenceWhen">
      {NOT_RECORDED}
    </EuiText>
  );

/** The long evidence text, cut at about 400 characters until "Show more". */
const DetailsText = ({ id, text }: { id: string; text: string }) => {
  const [all, setAll] = useState(false);
  const long = text.length > EVIDENCE_DETAIL_CLAMP;
  return (
    <EuiText
      size="xs"
      color="subdued"
      css={{ overflowWrap: 'anywhere' }}
      data-test-subj={`nightshiftEvidenceDetails-${id}`}
    >
      {long && !all ? `${text.slice(0, EVIDENCE_DETAIL_CLAMP).trimEnd()}…` : text}
      {long ? (
        <>
          {' '}
          <EuiLink onClick={() => setAll(!all)} data-test-subj={`nightshiftEvidenceShowMore-${id}`}>
            {all
              ? i18n.translate('xpack.nightshift.evidenceTab.showLess', {
                  defaultMessage: 'Show less',
                })
              : i18n.translate('xpack.nightshift.evidenceTab.showMore', {
                  defaultMessage: 'Show more',
                })}
          </EuiLink>
        </>
      ) : null}
    </EuiText>
  );
};

export const EvidenceTab = ({
  items,
  emptyReason,
  testSubject = 'nightshiftEvidence',
  source: controlledSource,
  onSourceChange,
}: {
  items: readonly EvidenceItem[];
  /** The source filter, when the caller sets it (a header source icon opens the tab on one). */
  source?: string;
  onSourceChange?: (source: string) => void;
  /** Why there is none, when known ("This was added by hand"). */
  emptyReason?: string;
  /** Kept so older callers compile; there is nothing to "view all" any more. */
  viewAll?: unknown;
  testSubject?: string;
}) => {
  const [ownSource, setOwnSource] = useState('');
  const source = controlledSource ?? ownSource;
  const setSource = (next: string) => {
    setOwnSource(next);
    onSourceChange?.(next);
  };
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<EvidenceSort>({ field: 'at', direction: 'desc' });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const showControls = items.length > EVIDENCE_CONTROLS_FROM;
  const sources = useMemo(() => evidenceSourceCounts(items), [items]);
  const rows = evidenceRows(items, {
    source: showControls ? source || undefined : undefined,
    query: showControls ? query : undefined,
    sort,
  });

  // The connector says nothing new when it only repeats the source ("GitHub" under GitHub).
  const showConnector = items.some(
    (item) => Boolean(item.connector) && item.connector !== item.source.label
  );
  const columns: Array<EuiBasicTableColumn<EvidenceItem>> = [
    {
      field: 'at',
      name: i18n.translate('xpack.nightshift.evidenceTab.when', { defaultMessage: 'When' }),
      sortable: true,
      width: '110px',
      render: (_at: string | undefined, item) => <When item={item} />,
    },
    {
      field: 'source',
      name: i18n.translate('xpack.nightshift.evidenceTab.source', { defaultMessage: 'Source' }),
      sortable: true,
      width: '140px',
      render: (_source: EvidenceItemSource, item) => (
        <div data-test-subj="nightshiftEvidenceSource">
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
            <EuiFlexItem grow={false}>
              <EuiIcon type={item.source.icon ?? 'plugs'} size="m" aria-hidden />
            </EuiFlexItem>
            <EuiFlexItem css={shrink}>
              <EuiText size="s" style={{ whiteSpace: 'nowrap' }}>
                {item.source.label}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>
      ),
    },
    ...(showConnector
      ? [
          {
            name: i18n.translate('xpack.nightshift.evidenceTab.connector', {
              defaultMessage: 'Connector',
            }),
            truncateText: true,
            render: (item: EvidenceItem) => (
              <div
                css={[shrink, ellipsis]}
                title={item.connector}
                data-test-subj="nightshiftEvidenceConnector"
              >
                {item.connector ?? '—'}
              </div>
            ),
          } satisfies EuiBasicTableColumn<EvidenceItem>,
        ]
      : []),
    {
      name: i18n.translate('xpack.nightshift.evidenceTab.method', {
        defaultMessage: 'Learned in',
      }),
      truncateText: true,
      render: (item: EvidenceItem) => (
        <div
          css={[shrink, ellipsis]}
          title={typeof item.method === 'string' ? item.method : undefined}
          data-test-subj="nightshiftEvidenceMethod"
        >
          {item.method ?? '—'}
        </div>
      ),
    },
    {
      field: 'title',
      name: i18n.translate('xpack.nightshift.evidenceTab.what', { defaultMessage: 'What' }),
      truncateText: true,
      render: (title: string, item: EvidenceItem) => (
        <div css={shrink} title={title}>
          <EuiText size="s" css={{ overflowWrap: 'anywhere' }}>
            {title}
          </EuiText>
          {item.note ? (
            <EuiText size="xs" color="subdued" data-test-subj="nightshiftEvidenceNote">
              {item.note}
            </EuiText>
          ) : null}
        </div>
      ),
    },
    {
      name: i18n.translate('xpack.nightshift.evidenceTab.details', { defaultMessage: 'Details' }),
      width: '170px',
      align: 'right',
      render: (item: EvidenceItem) => (
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          justifyContent="flexEnd"
          responsive={false}
          wrap={false}
          css={{ minInlineSize: 0 }}
        >
          {(item.links ?? []).map((link) => (
            <EuiFlexItem grow={false} key={link.label} css={{ minInlineSize: 0 }}>
              <EuiText
                size="xs"
                css={{
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxInlineSize: 140,
                }}
              >
                <EuiLink
                  href={link.href}
                  onClick={link.onClick}
                  {...(link.external
                    ? { target: '_blank', rel: 'noopener noreferrer', external: true }
                    : {})}
                  data-test-subj="nightshiftEvidenceLink"
                >
                  {link.label}
                </EuiLink>
              </EuiText>
            </EuiFlexItem>
          ))}
          {item.missingLink && (item.links ?? []).length === 0 ? (
            <EuiFlexItem grow={false}>
              <EuiText
                size="xs"
                color="subdued"
                data-test-subj={`nightshiftEvidenceNoLink-${item.key}`}
              >
                {i18n.translate('xpack.nightshift.evidenceTab.noLink', {
                  defaultMessage: 'No link recorded',
                })}
              </EuiText>
            </EuiFlexItem>
          ) : null}
          {item.detail ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType={expanded[item.key] ? 'chevronSingleDown' : 'chevronSingleRight'}
                iconSide="right"
                iconSize="s"
                aria-expanded={Boolean(expanded[item.key])}
                onClick={() => setExpanded({ ...expanded, [item.key]: !expanded[item.key] })}
                data-test-subj={`nightshiftEvidenceDetailsToggle-${item.key}`}
              >
                {i18n.translate('xpack.nightshift.evidenceTab.detailsToggle', {
                  defaultMessage: 'Details',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}
          {item.action ? <EuiFlexItem grow={false}>{item.action}</EuiFlexItem> : null}
        </EuiFlexGroup>
      ),
    },
  ];

  if (items.length === 0) {
    return (
      <div data-test-subj={testSubject}>
        <EuiText size="s" color="subdued" data-test-subj={`${testSubject}Empty`}>
          {i18n.translate('xpack.nightshift.evidenceTab.empty', {
            defaultMessage: 'No evidence recorded yet',
          })}
          {emptyReason ? ` · ${emptyReason}` : null}
        </EuiText>
      </div>
    );
  }

  return (
    <div data-test-subj={testSubject} css={shrink}>
      {showControls ? (
        <>
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            responsive={false}
            wrap
            data-test-subj={`${testSubject}Controls`}
          >
            <EuiFlexItem grow={false}>
              <EuiSelect
                compressed
                aria-label={i18n.translate('xpack.nightshift.evidenceTab.filterLegend', {
                  defaultMessage: 'Show evidence from',
                })}
                value={source}
                onChange={(event) => setSource(event.target.value)}
                options={[
                  {
                    value: '',
                    text: i18n.translate('xpack.nightshift.evidenceTab.filterAll', {
                      defaultMessage: 'All sources ({count})',
                      values: { count: items.length },
                    }),
                  },
                  ...sources.map((entry) => ({
                    value: entry.id,
                    text: `${entry.label} (${entry.count})`,
                  })),
                ]}
                data-test-subj={`${testSubject}SourceFilter`}
              />
            </EuiFlexItem>
            <EuiFlexItem css={{ minInlineSize: 140 }}>
              <EuiFieldSearch
                compressed
                fullWidth
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={i18n.translate('xpack.nightshift.evidenceTab.search', {
                  defaultMessage: 'Search evidence',
                })}
                data-test-subj={`${testSubject}Search`}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
        </>
      ) : null}
      <EuiBasicTable<EvidenceItem>
        tableCaption={i18n.translate('xpack.nightshift.evidenceTab.caption', {
          defaultMessage: 'Evidence, newest first',
        })}
        items={rows}
        itemId="key"
        columns={columns}
        sorting={{ sort: { field: sort.field, direction: sort.direction } }}
        onChange={({ sort: next }: Criteria<EvidenceItem>) => {
          if (next && (next.field === 'at' || next.field === 'source')) {
            setSort({ field: next.field, direction: next.direction });
          }
        }}
        itemIdToExpandedRowMap={Object.fromEntries(
          rows
            .filter((item) => item.detail && expanded[item.key])
            .map((item) => [
              item.key,
              <DetailsText key={item.key} id={item.key} text={item.detail!} />,
            ])
        )}
        rowProps={(item) => ({ 'data-test-subj': `nightshiftEvidenceRow-${item.key}` })}
        noItemsMessage={i18n.translate('xpack.nightshift.evidenceTab.noMatch', {
          defaultMessage: 'No evidence matches',
        })}
        data-test-subj={`${testSubject}Table`}
      />
    </div>
  );
};
