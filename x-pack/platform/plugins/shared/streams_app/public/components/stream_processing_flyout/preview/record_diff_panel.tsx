/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import React, { useEffect, useMemo, useRef } from 'react';
import type { FlattenableSignal } from '../../../services/unit_preview/flatten_otlp';
import { toRecordDiff, type FlatRecordDiff } from '../../../services/unit_preview/record_diff';
import {
  RECORD_AFTER,
  type RecordFailure,
  type RecordPair,
} from '../../../services/unit_preview/simulate_results';
import { ProblemMessage } from '../processor_step_result';
import { PROBLEM_EFFECT_LABELS } from './problem_effect_labels';
import { RecordDiffEditor } from './record_diff_editor';
import { RecordStatusBadge } from './record_status_badge';

/** Why the record is shown without an "after", or that the "after" is one record of several. */
const getNote = ({ after, droppedAt }: RecordPair): string | undefined => {
  switch (after.kind) {
    case RECORD_AFTER.dropped:
      // A record that was lost with its batch has no step that dropped it.
      return droppedAt === undefined
        ? i18n.translate('xpack.streams.processingFlyout.preview.diff.dropped', {
            defaultMessage:
              'A processor dropped this record, so nothing leaves the processors. It is shown as it was sampled.',
          })
        : i18n.translate('xpack.streams.processingFlyout.preview.diff.droppedAt', {
            defaultMessage:
              'Processor {position} dropped this record, so nothing leaves the processors. It is shown as it was sampled.',
            values: { position: droppedAt + 1 },
          });
    case RECORD_AFTER.cut:
      return i18n.translate('xpack.streams.processingFlyout.preview.diff.cut', {
        defaultMessage:
          'The preview reached its size limit before the output of this record. It is shown as it was sampled.',
      });
    case RECORD_AFTER.tooLarge:
      return i18n.translate('xpack.streams.processingFlyout.preview.diff.tooLarge', {
        defaultMessage:
          'The output of this record was too large to preview. It is shown as it was sampled.',
      });
    case RECORD_AFTER.notReturned:
      return i18n.translate('xpack.streams.processingFlyout.preview.diff.notReturned', {
        defaultMessage:
          'The preview service did not return this record as the processors leave it. It is shown as it was sampled.',
      });
    case RECORD_AFTER.notProcessed:
      return i18n.translate('xpack.streams.processingFlyout.preview.diff.notProcessed', {
        defaultMessage: 'This record was not simulated. It is shown as it was sampled.',
      });
    case RECORD_AFTER.output:
      return after.itemCount > 1
        ? i18n.translate('xpack.streams.processingFlyout.preview.diff.split', {
            defaultMessage:
              'The processors made {count, number} records of this one. The first is shown.',
            values: { count: after.itemCount },
          })
        : undefined;
  }
};

const getSummary = ({ added, changed, removed }: FlatRecordDiff): string =>
  added.length + changed.length + removed.length === 0
    ? i18n.translate('xpack.streams.processingFlyout.preview.diff.noChanges', {
        defaultMessage: 'The processors did not change this record',
      })
    : i18n.translate('xpack.streams.processingFlyout.preview.diff.summary', {
        defaultMessage:
          '{added, plural, one {# field} other {# fields}} added, {changed, number} changed, {removed, number} removed',
        values: { added: added.length, changed: changed.length, removed: removed.length },
      });

// The most of the panel's height the failures of a record take, before they scroll.
const FAILURES_MAX_SHARE = '40%';

const failuresLabel = i18n.translate('xpack.streams.processingFlyout.preview.diff.failures', {
  defaultMessage: 'Processors that failed on this record',
});

/** Why a processor failed on the record, and what that did to it. */
function Failure({ failure: { step, problems } }: { failure: RecordFailure }) {
  // The record goes on only when every error of the step lets it.
  const effect =
    problems.find((problem) => problem.effect !== 'continued')?.effect ?? problems[0]?.effect;
  const Callout = effect === 'continued' ? KbnWarningCallout : KbnDangerCallout;
  return (
    <Callout
      size="s"
      title={
        effect
          ? i18n.translate('xpack.streams.processingFlyout.preview.diff.failureWithEffect', {
              defaultMessage: 'Processor {position} failed on this record, {effect}',
              values: { position: step + 1, effect: PROBLEM_EFFECT_LABELS[effect] ?? effect },
            })
          : i18n.translate('xpack.streams.processingFlyout.preview.diff.failure', {
              defaultMessage: 'Processor {position} failed on this record',
              values: { position: step + 1 },
            })
      }
      data-test-subj="streamsRecordDiffFailure"
    >
      {problems.map(({ message }, index) => (
        <ProblemMessage key={index} message={message} />
      ))}
    </Callout>
  );
}

/**
 * One sampled record next to what the processors made of it, as a diff, in place of the table.
 * A record without an output is shown as it was sampled, with the reason, and a record that a
 * processor failed on says which one and why.
 */
export function RecordDiffPanel({
  pair,
  signal,
  onClose,
}: {
  pair: RecordPair;
  signal: FlattenableSignal;
  onClose: () => void;
}) {
  const { euiTheme } = useEuiTheme();
  const { before, after, changes } = useMemo(() => toRecordDiff(pair, signal), [pair, signal]);
  const note = getNote(pair);

  // The button that opened the panel is in the table, which is hidden now.
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    backRef.current?.focus();
  }, []);

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="s"
      responsive={false}
      css={css`
        block-size: 100%;
      `}
      data-test-subj="streamsRecordDiffPanel"
    >
      <EuiFlexItem grow={false}>
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="chevronSingleLeft"
              flush="left"
              buttonRef={backRef}
              onClick={onClose}
              data-test-subj="streamsRecordDiffBack"
            >
              {i18n.translate('xpack.streams.processingFlyout.preview.diff.back', {
                defaultMessage: 'All records',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          {pair.status ? (
            <EuiFlexItem grow={false}>
              <RecordStatusBadge status={pair.status} />
            </EuiFlexItem>
          ) : null}
          {changes ? (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued" data-test-subj="streamsRecordDiffSummary">
                {getSummary(changes)}
              </EuiText>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      </EuiFlexItem>
      {pair.failures.length > 0 ? (
        // Scrolls within a share of the panel, so that several failures, or a long message that
        // is shown in full, leave the diff its height.
        <EuiFlexItem
          grow={false}
          css={css`
            max-block-size: ${FAILURES_MAX_SHARE};
            overflow-y: auto;
          `}
          tabIndex={0}
          role="group"
          aria-label={failuresLabel}
          data-test-subj="streamsRecordDiffFailures"
        >
          <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
            {pair.failures.map((failure) => (
              <EuiFlexItem key={failure.step} grow={false}>
                <Failure failure={failure} />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </EuiFlexItem>
      ) : null}
      {note ? (
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="xs" alignItems="flexStart" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiIcon type="info" size="s" color="subdued" aria-hidden={true} />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="xs" color="subdued" data-test-subj="streamsRecordDiffNote">
                {note}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem
        css={css`
          min-block-size: 0;
          border: ${euiTheme.border.thin};
          border-radius: ${euiTheme.border.radius.medium};
          overflow: hidden;
        `}
      >
        {/* Without an output both sides are the sampled record, which is a diff with no change. */}
        <RecordDiffEditor before={before} after={after ?? before} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
