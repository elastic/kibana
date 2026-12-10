/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiIcon, EuiToolTip } from '@elastic/eui';
import type { LastSet, SeenSignal } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { HeaderBadge } from './header_badges';
import { ago } from './freshness';
import type { KnownState } from './ownership_model';
import { seenInTooltip } from './seen_in_data';

export const STATE_LABELS: Record<KnownState, string> = {
  confirmed: i18n.translate('xpack.nightshift.ownershipPages.state.confirmed', {
    defaultMessage: 'Confirmed',
  }),
  known: i18n.translate('xpack.nightshift.ownershipPages.state.known', {
    defaultMessage: 'Known',
  }),
  suggested: i18n.translate('xpack.nightshift.ownershipPages.state.suggested', {
    defaultMessage: 'Discovered',
  }),
};

/** The icon of each state: solid green tick, outlined primary tick, dashed circle. */
const STATE_ICON: Record<KnownState, { type: string; color: string }> = {
  confirmed: { type: 'checkCircleFill', color: 'success' },
  known: { type: 'checkCircle', color: 'primary' },
  suggested: { type: 'dashedCircle', color: 'subdued' },
};

/**
 * The state in a flyout header, as a small hollow badge: the state's icon and its word, how it got
 * there on hover. Confirmed (solid tick), Known (outlined tick), Suggested (dashed circle).
 */
export const OwnershipStateBadge = ({
  state,
  lastSet,
  seenAt,
  signals,
  tooltip,
  now,
}: {
  state: KnownState;
  /** How it got its state ("Confirmed by Ana in the UI · today"); replaces the default hover. */
  tooltip?: string;
  /** Who last set it, for the Confirmed tooltip. */
  lastSet?: LastSet;
  /** When `service.name` was last seen, for the Known tooltip. */
  seenAt?: string;
  /** Where it was seen: the tooltip names the signals and datasets with their times. */
  signals?: SeenSignal[];
  now?: Date;
}) => {
  const hasSignals = signals !== undefined && signals.length > 0;
  const hover =
    state === 'confirmed'
      ? (tooltip ??
        (lastSet?.by
          ? i18n.translate('xpack.nightshift.ownershipPages.state.confirmedBy', {
              defaultMessage: 'Confirmed by {by}',
              values: { by: lastSet.by },
            })
          : undefined))
      : state === 'known'
        ? hasSignals
          ? seenInTooltip(signals, now)
          : seenAt
            ? i18n.translate('xpack.nightshift.ownershipPages.state.seenIn', {
                defaultMessage: 'Seen in service.name {when}',
                values: { when: ago(seenAt, now) },
              })
            : undefined
        : tooltip;
  const icon = STATE_ICON[state];
  const iconNode = <EuiIcon type={icon.type} color={icon.color} size="s" aria-hidden />;
  return (
    <HeaderBadge
      icon={iconNode}
      label={STATE_LABELS[state]}
      tooltip={hover}
      dashed={state === 'suggested'}
      testSubject={`nightshiftState-${state}`}
    />
  );
};

export type MarkState = KnownState | 'dismissed';

/** "Confirmed by elastic in the UI", "Suggested, found in PagerDuty": the mark's name and hover. */
export const stateMarkLabel = ({
  state,
  lastSet,
  sources,
}: {
  state: MarkState;
  lastSet?: LastSet;
  /** Names of the sources that suggested it. */
  sources?: string[];
}): string => {
  if (state === 'confirmed') {
    return lastSet?.by
      ? lastSet.via === 'api'
        ? i18n.translate('xpack.nightshift.stateMark.confirmedViaApi', {
            defaultMessage: 'Confirmed via API by {by}',
            values: { by: lastSet.by },
          })
        : i18n.translate('xpack.nightshift.stateMark.confirmedInUi', {
            defaultMessage: 'Confirmed by {by} in the UI',
            values: { by: lastSet.by },
          })
      : STATE_LABELS.confirmed;
  }
  if (state === 'dismissed') {
    return i18n.translate('xpack.nightshift.stateMark.dismissed', { defaultMessage: 'Dismissed' });
  }
  if (state === 'known') {
    return i18n.translate('xpack.nightshift.stateMark.known', {
      defaultMessage: 'Known, seen in data and not confirmed yet',
    });
  }
  return sources && sources.length > 0
    ? i18n.translate('xpack.nightshift.stateMark.suggestedFrom', {
        defaultMessage: 'Discovered, found in {sources}',
        values: { sources: sources.join(', ') },
      })
    : STATE_LABELS.suggested;
};

/**
 * A team's or service's state as a small mark for rows, where a text pill on every row is heavy:
 * Confirmed is a solid green circle with a tick, Known an outlined circle with a tick, Suggested
 * an empty circle with a dashed outline, Dismissed a muted cross. The word is in the tooltip and
 * is the accessible name.
 */
export const StateMark = ({
  state,
  label,
  testSubject,
}: {
  state: MarkState;
  /** From {@link stateMarkLabel}. */
  label?: string;
  /** Replaces the per-state default, so a legend's marks are not counted as rows'. */
  testSubject?: string;
}) => {
  const name = label ?? stateMarkLabel({ state });
  const common = {
    role: 'img',
    'aria-label': name,
    tabIndex: 0,
    'data-test-subj': testSubject ?? `nightshiftState-${state}`,
  } as const;
  const mark =
    state === 'confirmed' ? (
      <span {...common} css={{ display: 'inline-flex', lineHeight: 0 }}>
        <EuiIcon type="checkCircleFill" color="success" size="m" aria-hidden />
      </span>
    ) : state === 'known' ? (
      <span {...common} css={{ display: 'inline-flex', lineHeight: 0 }}>
        <EuiIcon type="checkCircle" color="primary" size="m" aria-hidden />
      </span>
    ) : state === 'dismissed' ? (
      <span {...common} css={{ display: 'inline-flex', lineHeight: 0 }}>
        <EuiIcon type="cross" color="subdued" size="s" aria-hidden />
      </span>
    ) : (
      <span {...common} css={{ display: 'inline-flex', lineHeight: 0 }}>
        <EuiIcon type="dashedCircle" color="subdued" size="m" aria-hidden />
      </span>
    );
  return (
    <EuiToolTip content={name} disableScreenReaderOutput>
      {mark}
    </EuiToolTip>
  );
};

/** The State column's header: the plain word, as the other columns have. */
export const StateColumnHeader = () => (
  <span data-test-subj="nightshiftStateColumnHeader">
    {i18n.translate('xpack.nightshift.stateMark.columnName', { defaultMessage: 'State' })}
  </span>
);

/**
 * A team name in a hollow pill with its record-state mark. Sized for a field row: small icon,
 * optically centred with the name, and no dotted underline on the link inside the badge.
 */
export const TeamStateBadge = ({
  state,
  children,
  testSubject,
}: {
  state?: MarkState;
  children: React.ReactNode;
  testSubject?: string;
}) => {
  const showMark = state !== undefined && state !== 'dismissed';
  const icon =
    state === 'confirmed'
      ? STATE_ICON.confirmed
      : state === 'known'
        ? STATE_ICON.known
        : state === 'suggested'
          ? STATE_ICON.suggested
          : undefined;
  const mark =
    showMark && icon ? (
      <EuiToolTip content={stateMarkLabel({ state })} disableScreenReaderOutput>
        <span
          role="img"
          aria-label={stateMarkLabel({ state })}
          tabIndex={0}
          data-test-subj={`nightshiftState-${state}`}
          css={{ display: 'inline-flex', lineHeight: 0, flexShrink: 0 }}
        >
          <EuiIcon type={icon.type} color={icon.color} size="s" aria-hidden />
        </span>
      </EuiToolTip>
    ) : null;

  return (
    <EuiBadge
      color="hollow"
      data-test-subj={testSubject}
      css={{
        borderStyle: state === 'suggested' ? 'dashed' : undefined,
        // Keep the mark and the name on one centre line; kill the link's dotted underline so the
        // pill reads as a badge, not as underlined body text.
        verticalAlign: 'middle',
        a: {
          textDecoration: 'none !important',
          verticalAlign: 'middle',
        },
      }}
    >
      <span
        css={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          minInlineSize: 0,
          maxInlineSize: '100%',
          lineHeight: 1.2,
        }}
      >
        {mark}
        <span css={{ minInlineSize: 0, lineHeight: 1.2 }}>{children}</span>
      </span>
    </EuiBadge>
  );
};
