/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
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
