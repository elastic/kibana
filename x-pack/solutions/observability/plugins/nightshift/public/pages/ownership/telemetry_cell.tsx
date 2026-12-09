/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiToolTip } from '@elastic/eui';
import type { SeenSignal } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { seenInTooltip, signalLabel } from './seen_in_data';

export const TELEMETRY_LABEL = i18n.translate('xpack.nightshift.telemetryCell.telemetry', {
  defaultMessage: 'Telemetry',
});

/**
 * The Telemetry cell: one chip per signal we have for the service (Traces, Logs, Metrics), or a
 * dash when there is none. Where the service was seen is the Seen in column's, not this one's.
 */
export const TelemetryChips = ({
  telemetry,
  signals,
  testSubject,
}: {
  /** Signal types, in order. */
  telemetry: readonly string[];
  /** The lookup's signals, for the hover (datasets and times). */
  signals: readonly SeenSignal[];
  testSubject: string;
}) => {
  if (telemetry.length === 0) {
    return (
      <span
        aria-label={i18n.translate('xpack.nightshift.telemetryCell.none', {
          defaultMessage: 'No telemetry',
        })}
        data-test-subj={testSubject}
      >
        —
      </span>
    );
  }
  const chips = (
    <span css={{ display: 'inline-flex', gap: 4 }} data-test-subj={testSubject}>
      {telemetry.map((type) => (
        <EuiBadge key={type} color="hollow" data-test-subj={`${testSubject}-${type}`}>
          {signalLabel(type)}
        </EuiBadge>
      ))}
    </span>
  );
  return signals.length > 0 ? (
    <EuiToolTip content={seenInTooltip(signals)} anchorProps={{ tabIndex: 0 }}>
      {chips}
    </EuiToolTip>
  ) : (
    chips
  );
};
