/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { GroundingFailure, SequentialTriageReplayResponse } from '../../common/triager_replay';
import { formatMinute } from './format_minute';

type SignalRow = SequentialTriageReplayResponse['signals'][number] & {
  groundingFailure?: GroundingFailure;
};
type EventRow = SequentialTriageReplayResponse['events'][number];

const signalLabel = i18n.translate('xpack.nightshiftDetection.inspector.dryRun.signal', {
  defaultMessage: 'Signal',
});
const eventLabel = i18n.translate('xpack.nightshiftDetection.inspector.dryRun.event', {
  defaultMessage: 'Simulated event',
});

const readableValue = (value?: string): string => value?.replaceAll('_', ' ') ?? '—';

const eventIdColumnLabel = i18n.translate('xpack.nightshiftDetection.inspector.dryRun.eventId', {
  defaultMessage: 'Event ID',
});

const GROUNDING_LABEL: Record<GroundingFailure, string> = {
  plan_mismatch: i18n.translate('xpack.nightshiftDetection.inspector.dryRun.planMismatch', {
    defaultMessage: 'Evidence plan mismatch',
  }),
  unavailable: i18n.translate('xpack.nightshiftDetection.inspector.dryRun.groundingUnavailable', {
    defaultMessage: 'Evidence unavailable',
  }),
};

const signalColumns: Array<EuiBasicTableColumn<SignalRow>> = [
  {
    field: 'title',
    name: signalLabel,
  },
  {
    field: 'bucketStart',
    name: i18n.translate('xpack.nightshiftDetection.inspector.dryRun.bucket', {
      defaultMessage: 'Bucket',
    }),
    width: '12em',
    render: formatMinute,
  },
  {
    field: 'comparison',
    name: i18n.translate('xpack.nightshiftDetection.inspector.dryRun.comparison', {
      defaultMessage: 'Comparison',
    }),
    width: '9em',
    render: readableValue,
  },
  {
    name: i18n.translate('xpack.nightshiftDetection.inspector.dryRun.outcome', {
      defaultMessage: 'Outcome',
    }),
    width: '12em',
    render: ({ triage, skipReason, triagerResult, error }: SignalRow) => {
      if (error === 'baseline_read_failed') {
        return (
          <EuiBadge color="warning">
            {i18n.translate('xpack.nightshiftDetection.inspector.dryRun.baselineReadFailed', {
              defaultMessage: 'Baseline read failed',
            })}
          </EuiBadge>
        );
      }
      const outcome = triage?.outcome ?? skipReason;
      if (!outcome) return '—';
      const reason = triage?.outcome_reason;
      return (
        <div>
          <EuiBadge color="hollow">{readableValue(outcome)}</EuiBadge>
          {reason && reason !== triagerResult?.reason && (
            <EuiText size="xs" color="subdued">
              {readableValue(reason)}
            </EuiText>
          )}
        </div>
      );
    },
  },
  {
    name: i18n.translate('xpack.nightshiftDetection.inspector.dryRun.triager', {
      defaultMessage: 'Triager',
    }),
    width: '14em',
    render: ({ triagerResult, groundingFailure }: SignalRow) => {
      if (triagerResult?.reason === 'mode') {
        return (
          <EuiBadge color="hollow">
            {i18n.translate('xpack.nightshiftDetection.inspector.dryRun.configuredTemplate', {
              defaultMessage: 'Configured template',
            })}
          </EuiBadge>
        );
      }
      if (triagerResult?.template) {
        const reason =
          triagerResult.reason === 'budget'
            ? i18n.translate('xpack.nightshiftDetection.inspector.dryRun.triagerBudgetReached', {
                defaultMessage: 'Triager call budget reached',
              })
            : readableValue(triagerResult.reason);
        return (
          <EuiFlexGroup
            direction="column"
            alignItems="flexStart"
            gutterSize="xs"
            responsive={false}
          >
            <EuiFlexItem grow={false}>
              <EuiBadge color="warning">
                {i18n.translate('xpack.nightshiftDetection.inspector.dryRun.template', {
                  defaultMessage: 'Template fallback',
                })}
              </EuiBadge>
            </EuiFlexItem>
            {(groundingFailure || triagerResult.reason) && (
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {groundingFailure ? GROUNDING_LABEL[groundingFailure] : reason}
                </EuiText>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        );
      }
      return triagerResult?.answer
        ? i18n.translate('xpack.nightshiftDetection.inspector.dryRun.answered', {
            defaultMessage: 'Answered',
          })
        : '—';
    },
  },
  {
    name: eventIdColumnLabel,
    width: '13em',
    render: ({ triage }: SignalRow) => triage?.event_id ?? '—',
  },
];

const eventColumns: Array<EuiBasicTableColumn<EventRow>> = [
  { field: 'title', name: eventLabel },
  { field: 'id', name: eventIdColumnLabel, width: '13em' },
  {
    name: i18n.translate('xpack.nightshiftDetection.inspector.dryRun.members', {
      defaultMessage: 'Members',
    }),
    render: ({ members }: EventRow) => members.join(', '),
  },
];

interface SequentialTriageViewProps {
  result: SequentialTriageReplayResponse;
}

export function SequentialTriageView({ result }: SequentialTriageViewProps) {
  const groundingFailures = new Map<string, GroundingFailure>();
  for (const entry of result.activity) {
    if ('batch' in entry && entry.batch?.groundingFailure) {
      for (const caseId of entry.batch.caseIds) {
        groundingFailures.set(caseId, entry.batch.groundingFailure);
      }
    }
  }
  const rows = result.signals.map((row) => ({
    ...row,
    groundingFailure: groundingFailures.get(row.caseId),
  }));
  const fallbacks = result.signals.filter(
    ({ triagerResult }) => triagerResult?.template && triagerResult.reason !== 'mode'
  ).length;
  return (
    <div data-test-subj="nightshiftDetectionSequentialTriageView">
      {result.stopped === 'deadline' && (
        <>
          <KbnWarningCallout
            announceOnMount
            title={i18n.translate('xpack.nightshiftDetection.inspector.dryRun.deadlineReached', {
              defaultMessage: 'The dry run timed out. Only completed results are shown.',
            })}
          />
          <EuiSpacer size="s" />
        </>
      )}
      <EuiText size="s">
        {i18n.translate('xpack.nightshiftDetection.inspector.dryRun.summary', {
          defaultMessage:
            'Latest signal per series, up to 10, replayed from an empty working set. {mode, select, template {Configured template mode.} other {{calls, plural, one {# triager call} other {# triager calls}}, {fallbacks, plural, one {# template fallback} other {# template fallbacks}}.}} No events or signals were written.',
          values: { mode: result.mode, calls: result.calls, fallbacks },
        })}
      </EuiText>
      <EuiSpacer size="s" />
      <EuiBasicTable
        tableCaption={i18n.translate('xpack.nightshiftDetection.inspector.dryRun.signalTable', {
          defaultMessage: 'Sequential triage outcomes',
        })}
        items={rows}
        itemId="caseId"
        columns={signalColumns}
        compressed
        noItemsMessage={
          result.stopped === 'deadline'
            ? i18n.translate('xpack.nightshiftDetection.inspector.dryRun.noCompletedResults', {
                defaultMessage: 'No results completed before the deadline.',
              })
            : i18n.translate('xpack.nightshiftDetection.inspector.dryRun.noSignals', {
                defaultMessage: 'No stored signals to replay.',
              })
        }
      />
      {result.events.length > 0 && (
        <>
          <EuiSpacer size="m" />
          <EuiBasicTable
            tableCaption={i18n.translate('xpack.nightshiftDetection.inspector.dryRun.eventsTable', {
              defaultMessage: 'Final simulated events',
            })}
            items={result.events}
            itemId="id"
            columns={eventColumns}
            compressed
          />
        </>
      )}
    </div>
  );
}
