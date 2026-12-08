/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiHealth, EuiIcon, EuiText, EuiToolTip } from '@elastic/eui';
import {
  freshness,
  type FieldMeta,
  type Freshness,
  type FreshnessResult,
  type LastSet,
} from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React from 'react';

const DAY_MS = 24 * 60 * 60 * 1000;

const daysSince = (iso: string, now: Date) =>
  Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / DAY_MS));

/** "today", "1 day ago", "47 days ago": plain and the same everywhere on these pages. */
const NOT_SET = i18n.translate('xpack.nightshift.ownershipPages.notSet', {
  defaultMessage: 'Not set',
});

export const ago = (iso: string, now: Date = new Date()): string =>
  i18n.translate('xpack.nightshift.ownershipPages.ago', {
    defaultMessage: '{days, plural, =0 {today} one {# day ago} other {# days ago}}',
    values: { days: daysSince(iso, now) },
  });

const COLORS: Record<Freshness, string> = {
  current: 'success',
  ageing: 'warning',
  out_of_date: 'danger',
  differs: 'accent',
  not_seen: 'subdued',
};

/** The short word beside the dot. */
export const freshnessLabel = (result: FreshnessResult, now: Date = new Date()): string => {
  switch (result.state) {
    case 'current':
      return ago(result.basis!.seen_at, now);
    case 'ageing':
      return i18n.translate('xpack.nightshift.ownershipPages.freshness.ageing', {
        defaultMessage: '{days} days',
        values: { days: daysSince(result.basis!.seen_at, now) },
      });
    case 'out_of_date':
      return i18n.translate('xpack.nightshift.ownershipPages.freshness.outOfDate', {
        defaultMessage: 'Out of date',
      });
    case 'differs':
      return i18n.translate('xpack.nightshift.ownershipPages.freshness.differs', {
        defaultMessage: 'Differs',
      });
    case 'not_seen':
      // "Not seen" is for telemetry only: here it is the sources that have not said anything.
      return i18n.translate('xpack.nightshift.ownershipPages.freshness.notSeen', {
        defaultMessage: 'No source has reported this',
      });
  }
};

/** The hover: what the latest observation said, from where and when. */
export const freshnessDetail = (result: FreshnessResult, now: Date = new Date()): string => {
  const latest = result.basis;
  if (!latest) {
    return i18n.translate('xpack.nightshift.ownershipPages.freshness.noSource', {
      defaultMessage: 'No source has reported this',
    });
  }
  const seen = i18n.translate('xpack.nightshift.ownershipPages.freshness.latest', {
    defaultMessage: '{source} reported "{value}" {when}',
    values: { source: latest.source, value: latest.value, when: ago(latest.seen_at, now) },
  });
  return latest.evidence ? `${seen}. ${latest.evidence}` : seen;
};

/** How current a field is, as a dot and a word, with the latest observation on hover. */
export const FreshnessDot = ({
  value,
  meta,
  now,
  testSubject,
  dotOnly = false,
  onlyWhenStale = false,
}: {
  value: string | readonly string[] | undefined;
  meta?: FieldMeta;
  now?: Date;
  testSubject?: string;
  /** Just the dot, with the word in its tooltip: for one-line rows. */
  dotOnly?: boolean;
  /** Nothing when it is current or no source said anything: a dot only to warn. */
  onlyWhenStale?: boolean;
}) => {
  const hasValue = Array.isArray(value) ? value.length > 0 : Boolean(value);
  // A field with no value has nothing to be fresh about.
  if (!hasValue) {
    return null;
  }
  const result = freshness(
    { value, observation: meta?.observation, keep_current: meta?.keep_current },
    now
  );
  if (onlyWhenStale && (result.state === 'current' || result.state === 'not_seen')) {
    return null;
  }
  if (result.state === 'not_seen') {
    // A quiet grey dot beside the value, so the row keeps one line.
    return (
      <EuiToolTip content={freshnessDetail(result, now)}>
        <EuiIcon
          type="dot"
          color="subdued"
          size="s"
          tabIndex={0}
          aria-label={freshnessDetail(result, now)}
          data-test-subj={testSubject ?? 'nightshiftFreshnessDot'}
          data-freshness={result.state}
        />
      </EuiToolTip>
    );
  }
  if (dotOnly) {
    const label = `${freshnessLabel(result, now)} · ${freshnessDetail(result, now)}`;
    return (
      <EuiToolTip content={label}>
        <EuiIcon
          type="dot"
          color={COLORS[result.state]}
          size="s"
          tabIndex={0}
          aria-label={label}
          data-test-subj={testSubject ?? 'nightshiftFreshnessDot'}
          data-freshness={result.state}
        />
      </EuiToolTip>
    );
  }
  return (
    <EuiToolTip content={freshnessDetail(result, now)}>
      <EuiHealth
        tabIndex={0}
        color={COLORS[result.state]}
        textSize="xs"
        data-test-subj={testSubject ?? 'nightshiftFreshnessDot'}
        data-freshness={result.state}
      >
        {freshnessLabel(result, now)}
      </EuiHealth>
    </EuiToolTip>
  );
};

/** "Set via API by gitops-sync (platform-repo@a1b2c3), 2 days ago". Only what was recorded. */
export const lastSetText = (lastSet: LastSet, now: Date = new Date()): string =>
  lastSet.via === 'api'
    ? i18n.translate('xpack.nightshift.ownershipPages.lastSet.api', {
        defaultMessage: 'Set via API by {by}{source}, {when}',
        values: {
          by: lastSet.by,
          source: lastSet.source ? ` (${lastSet.source})` : '',
          when: ago(lastSet.at, now),
        },
      })
    : i18n.translate('xpack.nightshift.ownershipPages.lastSet.ui', {
        defaultMessage: 'Set in the UI by {by}, {when}',
        values: { by: lastSet.by, when: ago(lastSet.at, now) },
      });

export const LastSetLine = ({ lastSet, now }: { lastSet?: LastSet; now?: Date }) =>
  lastSet ? (
    <EuiText size="xs" color="subdued" data-test-subj="nightshiftLastSetLine">
      {lastSetText(lastSet, now)}
    </EuiText>
  ) : null;

/** A field as the team page and service flyout show it: value, freshness, and who set it. */
export const FieldWithFreshness = ({
  label,
  value,
  meta,
  now,
  testSubject,
}: {
  label: string;
  value?: string | readonly string[];
  meta?: FieldMeta;
  now?: Date;
  testSubject: string;
}) => {
  const shown = Array.isArray(value) ? value.join(', ') : (value as string | undefined);
  return (
    <div data-test-subj={testSubject}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false} style={{ minWidth: 90 }}>
          <EuiText size="s" color="subdued">
            {label}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>{shown || NOT_SET}</strong>
          </EuiText>
        </EuiFlexItem>
        {shown ? (
          <EuiFlexItem grow={false}>
            <FreshnessDot value={value} meta={meta} now={now} testSubject={`${testSubject}Dot`} />
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      <LastSetLine lastSet={meta?.last_set} now={now} />
    </div>
  );
};

/** A field's value as a key fact: the value (or "Not set"), its freshness dot, and who set it. */
export const FieldValue = ({
  value,
  meta,
  now,
  testSubject,
}: {
  value?: string | readonly string[];
  meta?: FieldMeta;
  now?: Date;
  testSubject: string;
}) => {
  const shown = Array.isArray(value) ? value.join(', ') : (value as string | undefined);
  return (
    <div data-test-subj={testSubject}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            {shown ? <strong>{shown}</strong> : <span style={{ opacity: 0.7 }}>{NOT_SET}</span>}
          </EuiText>
        </EuiFlexItem>
        {shown ? (
          <EuiFlexItem grow={false}>
            <FreshnessDot value={value} meta={meta} now={now} testSubject={`${testSubject}Dot`} />
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      <LastSetLine lastSet={meta?.last_set} now={now} />
    </div>
  );
};
