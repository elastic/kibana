/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiScreenReaderOnly,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import type { LastSet, SeenSignal } from '@kbn/nightshift-investigations-plugin/common';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { SourceLogos } from '../knowledge/wiki/sources';
import { ago } from './freshness';
import type { KnownState } from './ownership_model';
import { seenInTooltip } from './seen_in_data';

export const STATE_LABELS: Record<KnownState, string> = {
  confirmed: i18n.translate('xpack.nightshift.ownershipPages.state.confirmed', {
    defaultMessage: 'Confirmed',
  }),
  seen_in_data: i18n.translate('xpack.nightshift.ownershipPages.state.seenInData', {
    defaultMessage: 'Seen in data',
  }),
  suggested: i18n.translate('xpack.nightshift.ownershipPages.state.suggested', {
    defaultMessage: 'Suggested',
  }),
};

/**
 * One badge for the three states, on the lists, the team page and the service flyout:
 * Confirmed (solid, check), Seen in data (primary), Suggested (hollow, dashed, with source logos).
 */
export const OwnershipStateBadge = ({
  state,
  lastSet,
  seenAt,
  signals,
  connectors,
  tooltip,
  now,
}: {
  state: KnownState;
  /** How it got its state ("Confirmed by Ana in the UI · today"); replaces the default hover. */
  tooltip?: string;
  /** Who last set it, for the Confirmed tooltip. */
  lastSet?: LastSet;
  /** When `service.name` was last seen, for the Seen in data tooltip. */
  seenAt?: string;
  /** Where it was seen: the tooltip names the signals and datasets with their times. */
  signals?: SeenSignal[];
  /** Ids of the connected sources that suggested it, shown as logos on Suggested. */
  connectors?: string[];
  now?: Date;
}) => {
  if (state === 'confirmed') {
    const badge = (
      <EuiBadge color="success" iconType="check" data-test-subj="nightshiftState-confirmed">
        {STATE_LABELS.confirmed}
      </EuiBadge>
    );
    return tooltip || lastSet?.by ? (
      <EuiToolTip
        content={
          tooltip ??
          i18n.translate('xpack.nightshift.ownershipPages.state.confirmedBy', {
            defaultMessage: 'Confirmed by {by}',
            values: { by: lastSet!.by },
          })
        }
      >
        {badge}
      </EuiToolTip>
    ) : (
      badge
    );
  }
  if (state === 'seen_in_data') {
    const badge = (
      <EuiBadge color="primary" data-test-subj="nightshiftState-seen_in_data">
        {STATE_LABELS.seen_in_data}
      </EuiBadge>
    );
    const hasSignals = signals !== undefined && signals.length > 0;
    return seenAt || hasSignals ? (
      <EuiToolTip
        content={
          hasSignals
            ? seenInTooltip(signals, now)
            : i18n.translate('xpack.nightshift.ownershipPages.state.seenIn', {
                defaultMessage: 'Seen in service.name {when}',
                values: { when: ago(seenAt!, now) },
              })
        }
      >
        {badge}
      </EuiToolTip>
    ) : (
      badge
    );
  }
  const suggested = (
    <EuiBadge
      color="hollow"
      css={css`
        border-style: dashed;
      `}
      data-test-subj="nightshiftState-suggested"
    >
      {STATE_LABELS.suggested}
    </EuiBadge>
  );
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
      <EuiFlexItem grow={false}>
        {tooltip ? <EuiToolTip content={tooltip}>{suggested}</EuiToolTip> : suggested}
      </EuiFlexItem>
      {connectors && connectors.length > 0 ? (
        <EuiFlexItem grow={false}>
          <SourceLogos sources={connectors} size="s" />
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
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
  if (state === 'seen_in_data') {
    return i18n.translate('xpack.nightshift.stateMark.seenInData', {
      defaultMessage: 'Suggested, seen in data and not confirmed yet',
    });
  }
  return sources && sources.length > 0
    ? i18n.translate('xpack.nightshift.stateMark.suggestedFrom', {
        defaultMessage: 'Suggested, found in {sources}',
        values: { sources: sources.join(', ') },
      })
    : STATE_LABELS.suggested;
};

/**
 * A team's or service's state as a small mark for rows, where a text pill on every row is heavy:
 * Confirmed is a solid green circle with a tick, Suggested an empty circle with a dashed outline,
 * Dismissed a muted cross. The word is in the tooltip and is the accessible name. Seen in data is
 * not a state of its own here: it reads as Suggested (where it was seen is the Seen in column).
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

/**
 * The State column's header: the confirmed tick instead of the word, named "State" for assistive
 * tech. Not a StateMark itself, as the header is already a button and a mark is focusable.
 */
export const StateColumnHeader = () => {
  const name = i18n.translate('xpack.nightshift.stateMark.columnName', {
    defaultMessage: 'State',
  });
  return (
    <span
      role="img"
      aria-label={name}
      data-test-subj="nightshiftStateColumnHeader"
      css={{ display: 'inline-flex', lineHeight: 0, textDecoration: 'none' }}
    >
      <EuiIcon type="checkCircleFill" color="success" size="m" aria-hidden />
      <EuiScreenReaderOnly>
        <span>{name}</span>
      </EuiScreenReaderOnly>
    </span>
  );
};

/** Below this toolbar width the legend is hidden so it never meets the Group by control. */
export const STATE_LEGEND_MIN_WIDTH = 480;

/** "Confirmed" and "Suggested" beside their marks: the key to the State column, from StateMark. */
export const StateLegend = ({ testSubject }: { testSubject: string }) => (
  <EuiFlexGroup
    gutterSize="m"
    alignItems="center"
    responsive={false}
    wrap={false}
    data-test-subj={`${testSubject}StateLegend`}
    css={{
      whiteSpace: 'nowrap',
      [`@container (max-width: ${STATE_LEGEND_MIN_WIDTH - 1}px)`]: { display: 'none' },
    }}
  >
    {(['confirmed', 'suggested'] as const).map((state) => (
      <EuiFlexItem grow={false} key={state}>
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
          <EuiFlexItem grow={false}>
            <StateMark state={state} testSubject={`${testSubject}StateLegend-${state}`} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {STATE_LABELS[state]}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
);
