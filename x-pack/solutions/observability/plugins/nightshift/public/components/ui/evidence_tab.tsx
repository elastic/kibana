/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonGroup,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';

/**
 * The Evidence tab of a team, service or wiki entry flyout: one calm, grouped list fed by a flat
 * list of items, so all three look the same. Sections, in order: Status, Where we found it, Seen
 * in data, Investigations, Wiki. One row style everywhere.
 */

export type EvidenceKind = 'status' | 'sources' | 'data' | 'investigations' | 'wiki';

export const EVIDENCE_KINDS: readonly EvidenceKind[] = [
  'status',
  'sources',
  'data',
  'investigations',
  'wiki',
];

export interface EvidenceItemLink {
  label: string;
  href: string;
  /** Opens in a new tab (another system's page). */
  external?: boolean;
  /** For links inside Kibana: navigate without a full reload. */
  onClick?: (event: React.MouseEvent) => void;
}

export interface EvidenceItem {
  key: string;
  kind: EvidenceKind;
  /** An EUI icon or a source's logo. */
  icon?: IconType;
  iconColor?: string;
  iconLabel?: string;
  title: string;
  /** Muted, after the title: a connector's type. */
  titleNote?: string;
  /** The one muted line under the title: what it contributed, when and how. */
  detail?: string;
  /** ISO time, for newest-first order and the trailing time. */
  at?: string;
  links?: EvidenceItemLink[];
  /** Something extra at the end of the row, such as a filter button. */
  action?: React.ReactNode;
}

/** Investigations and wiki entries list at most this many each; "View all" has the rest. */
export const EVIDENCE_SECTION_MAX = 5;
/** With more items than this, a type filter and a search box appear above the list. */
export const EVIDENCE_CONTROLS_FROM = 8;

export const KIND_TITLES: Record<EvidenceKind, string> = {
  status: i18n.translate('xpack.nightshift.evidenceTab.status', { defaultMessage: 'Status' }),
  sources: i18n.translate('xpack.nightshift.evidenceTab.sources', {
    defaultMessage: 'Where we found it',
  }),
  data: i18n.translate('xpack.nightshift.evidenceTab.data', { defaultMessage: 'Seen in data' }),
  investigations: i18n.translate('xpack.nightshift.evidenceTab.investigations', {
    defaultMessage: 'Investigations',
  }),
  wiki: i18n.translate('xpack.nightshift.evidenceTab.wiki', { defaultMessage: 'Wiki' }),
};

const FILTER_LABELS: Record<'all' | Exclude<EvidenceKind, 'status'>, string> = {
  all: i18n.translate('xpack.nightshift.evidenceTab.filterAll', { defaultMessage: 'All' }),
  sources: i18n.translate('xpack.nightshift.evidenceTab.filterSources', {
    defaultMessage: 'Sources',
  }),
  data: i18n.translate('xpack.nightshift.evidenceTab.filterData', { defaultMessage: 'Data' }),
  investigations: KIND_TITLES.investigations,
  wiki: KIND_TITLES.wiki,
};

export interface EvidenceSectionData {
  kind: EvidenceKind;
  /** The rows to show, in order. */
  items: EvidenceItem[];
  /** How many there are in all (before the section's limit). */
  total: number;
  /** Sources with no link to open, counted once for the section's closing line. */
  withoutLink: number;
}

const newestFirst = (a: EvidenceItem, b: EvidenceItem) =>
  (b.at ?? '').localeCompare(a.at ?? '') || a.title.localeCompare(b.title);

const hasLink = (item: EvidenceItem) => (item.links?.length ?? 0) > 0;

/**
 * The sections to show for a filter and a search, in the fixed order, newest first inside each.
 * Sources with a link come before those without; investigations and wiki stop at five.
 */
export const evidenceSections = (
  items: readonly EvidenceItem[],
  { kind, query }: { kind?: EvidenceKind; query?: string } = {}
): EvidenceSectionData[] => {
  const needle = query?.trim().toLowerCase();
  const matching = items.filter(
    (item) =>
      (!kind || item.kind === kind) &&
      (!needle ||
        [item.title, item.titleNote, item.detail]
          .filter(Boolean)
          .some((text) => text!.toLowerCase().includes(needle)))
  );
  return EVIDENCE_KINDS.flatMap((section) => {
    const inSection = matching.filter((item) => item.kind === section).sort(newestFirst);
    if (inSection.length === 0) {
      return [];
    }
    const ordered =
      section === 'sources'
        ? [...inSection.filter(hasLink), ...inSection.filter((item) => !hasLink(item))]
        : inSection;
    const limited =
      section === 'investigations' || section === 'wiki'
        ? ordered.slice(0, EVIDENCE_SECTION_MAX)
        : ordered;
    return [
      {
        kind: section,
        items: limited,
        total: inSection.length,
        withoutLink: section === 'sources' ? inSection.filter((item) => !hasLink(item)).length : 0,
      },
    ];
  });
};

const NO_LINK_HELP = i18n.translate('xpack.nightshift.evidenceTab.noLinkHelp', {
  defaultMessage:
    "These were read through a connector that doesn't return a page to open. Ask Nightshift to update this to record links next time.",
});

const shrink = css`
  min-inline-size: 0;
`;
const oneLine = css`
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const ShortTime = ({ at }: { at: string }) => {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 60_000));
  const value =
    minutes < 60
      ? `${minutes}m`
      : minutes < 60 * 24
        ? `${Math.floor(minutes / 60)}h`
        : `${Math.floor(minutes / (60 * 24))}d`;
  return (
    <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }} title={at}>
      {value}
    </EuiText>
  );
};

/** Icon, title (with a muted note), one muted line, then its links (or its time) at the end. */
export const EvidenceItemRow = ({ item }: { item: EvidenceItem }) => (
  <EuiFlexGroup
    gutterSize="s"
    alignItems="flexStart"
    responsive={false}
    wrap={false}
    css={css`
      padding-block: 4px;
    `}
    data-test-subj={`nightshiftEvidenceRow-${item.key}`}
  >
    <EuiFlexItem grow={false} css={{ paddingBlockStart: 2 }}>
      <EuiIcon
        type={item.icon ?? 'document'}
        color={item.iconColor}
        size="m"
        aria-label={item.iconLabel ?? ''}
        aria-hidden={item.iconLabel ? undefined : true}
      />
    </EuiFlexItem>
    <EuiFlexItem css={shrink}>
      <EuiText size="s" css={oneLine} title={item.title}>
        {item.title}
        {item.titleNote ? (
          <EuiText size="xs" color="subdued" component="span">
            {' · '}
            {item.titleNote}
          </EuiText>
        ) : null}
      </EuiText>
      {item.detail ? (
        <EuiText size="xs" color="subdued">
          {item.detail}
        </EuiText>
      ) : null}
    </EuiFlexItem>
    {hasLink(item)
      ? item.links!.map((link) => (
          <EuiFlexItem grow={false} key={link.label}>
            <EuiText size="xs" css={{ whiteSpace: 'nowrap' }}>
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
        ))
      : item.at && item.kind !== 'status'
        ? [
            <EuiFlexItem grow={false} key="time">
              <ShortTime at={item.at} />
            </EuiFlexItem>,
          ]
        : null}
    {item.action ? <EuiFlexItem grow={false}>{item.action}</EuiFlexItem> : null}
  </EuiFlexGroup>
);

export const EvidenceTab = ({
  items,
  emptyReason,
  viewAll,
  testSubject = 'nightshiftEvidence',
}: {
  items: readonly EvidenceItem[];
  /** Why there is none, when known ("This was added by hand"). */
  emptyReason?: string;
  /** "View all" under a limited section (Investigations, Wiki). */
  viewAll?: Partial<Record<EvidenceKind, EvidenceItemLink>>;
  testSubject?: string;
}) => {
  const [kind, setKind] = useState<EvidenceKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const showControls = items.length > EVIDENCE_CONTROLS_FROM;
  const sections = evidenceSections(items, {
    kind: showControls && kind !== 'all' ? kind : undefined,
    query: showControls ? query : undefined,
  });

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
              <EuiButtonGroup
                buttonSize="compressed"
                legend={i18n.translate('xpack.nightshift.evidenceTab.filterLegend', {
                  defaultMessage: 'Show evidence of type',
                })}
                idSelected={kind}
                onChange={(id) => setKind(id as EvidenceKind | 'all')}
                options={(Object.keys(FILTER_LABELS) as Array<keyof typeof FILTER_LABELS>).map(
                  (id) => ({
                    id,
                    label: FILTER_LABELS[id],
                    'data-test-subj': `${testSubject}Filter-${id}`,
                  })
                )}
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
      {sections.map((section) => (
        <section
          key={section.kind}
          data-test-subj={`${testSubject}Section-${section.kind}`}
          data-section={section.kind}
        >
          <EuiTitle size="xxxs">
            <h4>
              {section.kind === 'status'
                ? KIND_TITLES.status
                : i18n.translate('xpack.nightshift.evidenceTab.sectionTitle', {
                    defaultMessage: '{title} ({count})',
                    values: { title: KIND_TITLES[section.kind], count: section.total },
                  })}
            </h4>
          </EuiTitle>
          <EuiSpacer size="xs" />
          {section.items.map((item) => (
            <EvidenceItemRow key={item.key} item={item} />
          ))}
          {section.withoutLink > 0 ? (
            <EuiText size="xs" color="subdued" data-test-subj={`${testSubject}NoLinks`}>
              {i18n.translate('xpack.nightshift.evidenceTab.noLinks', {
                defaultMessage:
                  '{count, plural, one {No link was recorded for # of these sources} other {No links were recorded for # of these sources}}',
                values: { count: section.withoutLink },
              })}{' '}
              <EuiIconTip type="info" size="s" content={NO_LINK_HELP} />
            </EuiText>
          ) : null}
          {viewAll?.[section.kind] && section.total > 0 ? (
            <EuiText size="xs">
              <EuiLink
                href={viewAll[section.kind]!.href}
                onClick={viewAll[section.kind]!.onClick}
                data-test-subj={`${testSubject}ViewAll-${section.kind}`}
              >
                {viewAll[section.kind]!.label}
              </EuiLink>
            </EuiText>
          ) : null}
          <EuiSpacer size="m" />
        </section>
      ))}
      {sections.length === 0 ? (
        <EuiText size="s" color="subdued" data-test-subj={`${testSubject}NoMatch`}>
          {i18n.translate('xpack.nightshift.evidenceTab.noMatch', {
            defaultMessage: 'No evidence matches',
          })}
        </EuiText>
      ) : null}
    </div>
  );
};
