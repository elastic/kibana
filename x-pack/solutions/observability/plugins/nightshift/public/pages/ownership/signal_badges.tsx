/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiToolTip } from '@elastic/eui';
import type { SeenSignal } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { createContext, useContext } from 'react';
import { relativeTime, signalLabel } from './seen_in_data';

/** Set by an object flyout: opens its Evidence tab filtered to one source. */
export const OpenEvidenceContext = createContext<((sourceId: string) => void) | undefined>(
  undefined
);

const ORDER = ['traces', 'metrics', 'logs'];
const ELASTICSEARCH = 'elasticsearch';

const datasetsTip = (signal: SeenSignal | undefined, label: string): string =>
  signal && signal.datasets.length > 0
    ? i18n.translate('xpack.nightshift.signalBadges.datasets', {
        defaultMessage: '{label}: {datasets} · last seen {ago}',
        values: {
          label,
          datasets: signal.datasets
            .slice(0, 3)
            .map(({ dataset }) => dataset)
            .join(', '),
          ago: relativeTime(signal.last_seen),
        },
      })
    : i18n.translate('xpack.nightshift.signalBadges.seen', {
        defaultMessage: '{label} seen in the data',
        values: { label },
      });

/**
 * One badge for each signal we see for a service or a team's services: Traces, Metrics, Logs. The
 * hover names the datasets; a click opens the Evidence tab on what Elasticsearch saw.
 */
export const SignalBadges = ({
  types,
  signals = [],
  testSubject,
}: {
  /** Signal types in the data (`traces`, `metrics`, `logs`); others are shown as "Other data". */
  types: readonly string[];
  signals?: readonly SeenSignal[];
  testSubject: string;
}) => {
  const openEvidence = useContext(OpenEvidenceContext);
  const sorted = [...new Set(types)].sort((a, b) => {
    const rank = (type: string) => (ORDER.includes(type) ? ORDER.indexOf(type) : ORDER.length);
    return rank(a) - rank(b);
  });
  return (
    <span css={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }} data-test-subj={testSubject}>
      {sorted.map((type) => {
        const label = signalLabel(type);
        const tip = datasetsTip(
          signals.find((signal) => signal.type === type),
          label
        );
        return (
          <EuiToolTip key={type} content={tip} anchorProps={{ css: { display: 'inline-flex' } }}>
            {openEvidence ? (
              <EuiBadge
                color="hollow"
                data-test-subj={`${testSubject}-${type}`}
                onClick={() => openEvidence(ELASTICSEARCH)}
                onClickAriaLabel={i18n.translate('xpack.nightshift.signalBadges.open', {
                  defaultMessage: 'Show the Elasticsearch evidence for {label}',
                  values: { label },
                })}
              >
                {label}
              </EuiBadge>
            ) : (
              <EuiBadge color="hollow" data-test-subj={`${testSubject}-${type}`}>
                {label}
              </EuiBadge>
            )}
          </EuiToolTip>
        );
      })}
    </span>
  );
};
