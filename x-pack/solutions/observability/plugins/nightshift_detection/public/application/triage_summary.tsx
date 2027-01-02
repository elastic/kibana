/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { EuiText } from '@elastic/eui';
import type { TickTriageResult } from '../../common/tick';
import { formatMinute } from './format_minute';

const STOP_LABEL = {
  deadline: i18n.translate('xpack.nightshiftDetection.inspector.tickTriageDeadline', {
    defaultMessage: 'Triage stopped at the tick deadline',
  }),
  cancelled: i18n.translate('xpack.nightshiftDetection.inspector.tickTriageCancelled', {
    defaultMessage: 'Triage was cancelled',
  }),
};

/** What a run's triage did, in the shape both a tick result and a run summary can fill. */
export interface TriageSummaryProps {
  publishedSignals: number;
  /** Queue entries left for the next run because a queue write conflicted. */
  waiting?: number;
  outcomes: Record<string, number>;
  events: TickTriageResult['events'];
  judge: TickTriageResult['judge'];
  publishedRange?: TickTriageResult['published_range'];
  stopped?: TickTriageResult['stopped'];
}

/** The triage of one run: what it published, how it was decided, and what it left for the next run. */
export function TriageSummary({
  publishedSignals,
  waiting = 0,
  outcomes,
  events,
  judge,
  publishedRange,
  stopped,
}: TriageSummaryProps) {
  const outcomeEntries = Object.entries(outcomes);
  return (
    <EuiText size="s" data-test-subj="nightshiftDetectionInspectorTriage">
      <p>
        {i18n.translate('xpack.nightshiftDetection.inspector.tickPublishedSignals', {
          defaultMessage: '{count, plural, one {# signal published} other {# signals published}}',
          values: { count: publishedSignals },
        })}
        {publishedRange &&
          ` (${formatMinute(Date.parse(publishedRange.from))} to ${formatMinute(
            Date.parse(publishedRange.to)
          )})`}
      </p>
      <ul>
        <li>
          {i18n.translate('xpack.nightshiftDetection.inspector.triageOutcomes', {
            defaultMessage: 'Outcomes: {outcomes}',
            values: {
              outcomes:
                outcomeEntries.length === 0
                  ? '-'
                  : outcomeEntries.map(([outcome, count]) => `${outcome} ${count}`).join(', '),
            },
          })}
        </li>
        <li>
          {i18n.translate('xpack.nightshiftDetection.inspector.triageEvents', {
            defaultMessage: 'Events: {opened} opened, {changed} changed, {closed} closed',
            values: events,
          })}
        </li>
        <li>
          {i18n.translate('xpack.nightshiftDetection.inspector.triageAgentCalls', {
            defaultMessage: 'Triager: {calls} call(s), {fallbacks} template fallback(s)',
            values: { calls: judge.calls, fallbacks: judge.template_fallbacks },
          })}
        </li>
        {waiting > 0 && (
          <li data-test-subj="nightshiftDetectionInspectorTriageWaiting">
            {i18n.translate('xpack.nightshiftDetection.inspector.triageWaiting', {
              defaultMessage:
                '{count, plural, one {# queue entry} other {# queue entries}} left for the next run after a write conflict',
              values: { count: waiting },
            })}
          </li>
        )}
      </ul>
      {stopped && <p>{STOP_LABEL[stopped]}</p>}
    </EuiText>
  );
}
