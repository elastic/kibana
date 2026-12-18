/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSpacer,
  EuiText,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import React from 'react';
import type { LocatedDiagnostics } from '../../../services/unit_preview/preview_node';
import { RECORD_AFTER, type RecordPair } from '../../../services/unit_preview/simulate_results';
import {
  PREVIEW_FAILURE_KIND,
  type PreviewFailure,
} from '../../../services/unit_preview_client/preview_failure';
import { DiagnosticList } from './sample_empty_state';
import type { SimulateView } from './state_management/simulate_view';
import { SIMULATE_MODE } from './state_management/unit_simulate_machine';

// What the pane says about `simulate` above the table. The records stay in the table whatever
// happens to the call: as they leave the processors when there is an answer for them, and as
// they were sampled otherwise.

const retryLabel = i18n.translate('xpack.streams.processingFlyout.preview.simulate.retry', {
  defaultMessage: 'Try again',
});

interface FailureContent {
  title: string;
  text?: string;
  isError: boolean;
  /** Whether making the same call again can help. */
  canRetry: boolean;
}

const getFailureContent = (failure: PreviewFailure): FailureContent => {
  switch (failure.kind) {
    case PREVIEW_FAILURE_KIND.busy:
      return {
        title: i18n.translate('xpack.streams.processingFlyout.preview.simulate.busy.title', {
          defaultMessage: 'The preview is busy',
        }),
        text: i18n.translate('xpack.streams.processingFlyout.preview.simulate.busy.text', {
          defaultMessage:
            'Too many previews are running for this project, so the processors were not simulated.',
        }),
        isError: false,
        canRetry: true,
      };
    case PREVIEW_FAILURE_KIND.tooLarge:
      return {
        title: i18n.translate('xpack.streams.processingFlyout.preview.simulate.tooLarge.title', {
          defaultMessage: 'The sample is too large to simulate',
        }),
        text: i18n.translate('xpack.streams.processingFlyout.preview.simulate.tooLarge.text', {
          defaultMessage: 'The preview takes the map and its sampled records up to 8 MB together.',
        }),
        isError: false,
        canRetry: false,
      };
    case PREVIEW_FAILURE_KIND.forbidden:
      return {
        title: i18n.translate('xpack.streams.processingFlyout.preview.simulate.forbidden.title', {
          defaultMessage: 'You cannot simulate processors',
        }),
        text: i18n.translate('xpack.streams.processingFlyout.preview.simulate.forbidden.text', {
          defaultMessage: 'Simulating processors needs the privilege to manage Streams.',
        }),
        isError: false,
        canRetry: false,
      };
    case PREVIEW_FAILURE_KIND.notFound:
      return {
        title: i18n.translate('xpack.streams.processingFlyout.preview.simulate.notFound.title', {
          defaultMessage: 'The preview does not know this unit',
        }),
        text: i18n.translate('xpack.streams.processingFlyout.preview.simulate.notFound.text', {
          defaultMessage: 'Reload the page. If it happens again, the unit may have been removed.',
        }),
        isError: false,
        canRetry: true,
      };
    case PREVIEW_FAILURE_KIND.refused:
      return {
        title: i18n.translate('xpack.streams.processingFlyout.preview.simulate.refused.title', {
          defaultMessage: 'The preview refused to simulate the processors',
        }),
        text: failure.detail,
        isError: false,
        canRetry: false,
      };
    case PREVIEW_FAILURE_KIND.failed:
      return {
        title: i18n.translate('xpack.streams.processingFlyout.preview.simulate.failed.title', {
          defaultMessage: 'Unable to simulate the processors',
        }),
        text:
          failure.detail ??
          i18n.translate('xpack.streams.processingFlyout.preview.simulate.failed.text', {
            defaultMessage: 'The preview service could not be reached or failed.',
          }),
        isError: true,
        canRetry: true,
      };
    // None of these is shown with this content. A draft that does not compile is kept as the
    // failure of its call, and `SimulateNotes` shows it with its diagnostics or as a note. The
    // machine does not keep the others: two stop the session, and a stopped call has no failure.
    case PREVIEW_FAILURE_KIND.rejectedDraft:
    case PREVIEW_FAILURE_KIND.notAvailable:
    case PREVIEW_FAILURE_KIND.notConfigured:
    case PREVIEW_FAILURE_KIND.aborted:
      return {
        title: i18n.translate('xpack.streams.processingFlyout.preview.simulate.failed.title', {
          defaultMessage: 'Unable to simulate the processors',
        }),
        isError: true,
        canRetry: true,
      };
  }
};

/** A line of text under an icon, for what is worth knowing and needs nothing done. */
function Note({
  iconType,
  children,
  testSubj,
}: React.PropsWithChildren<{ iconType: IconType; testSubj: string }>) {
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="flexStart" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type={iconType} size="s" color="subdued" aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiText size="xs" color="subdued" data-test-subj={testSubj}>
          {children}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

const keptLabel = i18n.translate('xpack.streams.processingFlyout.preview.simulate.keptResult', {
  defaultMessage: 'The preview shows the last result.',
});

function RejectedDraft({
  diagnostics,
  isKept,
}: {
  diagnostics: LocatedDiagnostics;
  isKept: boolean;
}) {
  const { inNode, elsewhere } = diagnostics;
  return (
    <KbnWarningCallout
      size="s"
      title={i18n.translate('xpack.streams.processingFlyout.preview.simulate.rejected.title', {
        defaultMessage: 'The processors cannot be simulated: the map does not compile',
      })}
      data-test-subj="streamsSimulatePreviewDiagnostics"
    >
      {isKept ? (
        <>
          <EuiText size="s" data-test-subj="streamsSimulatePreviewKeptResult">
            {keptLabel}
          </EuiText>
          <EuiSpacer size="s" />
        </>
      ) : null}
      <DiagnosticList
        title={i18n.translate('xpack.streams.processingFlyout.preview.simulate.rejected.inNode', {
          defaultMessage: 'In this node',
        })}
        diagnostics={inNode}
        testSubj="streamsSimulatePreviewDiagnosticsInNode"
      />
      {inNode.length > 0 && elsewhere.length > 0 ? <EuiSpacer size="s" /> : null}
      <DiagnosticList
        title={i18n.translate(
          'xpack.streams.processingFlyout.preview.simulate.rejected.elsewhere',
          { defaultMessage: 'Elsewhere on the map' }
        )}
        diagnostics={elsewhere}
        testSubj="streamsSimulatePreviewDiagnosticsElsewhere"
      />
    </KbnWarningCallout>
  );
}

function Failure({
  failure,
  isKept,
  onRetry,
}: {
  failure: PreviewFailure;
  /** The table and the counts are of an earlier call, which the callout says. */
  isKept: boolean;
  onRetry: () => void;
}) {
  const { title, text, isError, canRetry } = getFailureContent(failure);
  const Callout = isError ? KbnDangerCallout : KbnWarningCallout;
  // The reason the service gave is shown as it came. Our own words are text.
  const isDetail = 'detail' in failure && failure.detail !== undefined;
  const reason = isDetail ? <EuiCode>{text}</EuiCode> : text;
  return (
    <Callout
      size="s"
      title={title}
      text={
        isKept ? (
          <>
            {reason}
            {reason ? ' ' : null}
            <span data-test-subj="streamsSimulatePreviewKeptResult">{keptLabel}</span>
          </>
        ) : (
          reason
        )
      }
      actionProps={
        canRetry
          ? {
              primary: {
                children: retryLabel,
                onClick: onRetry,
                'data-test-subj': 'streamsSimulatePreviewRetry',
              },
            }
          : undefined
      }
      data-test-subj={`streamsSimulatePreviewFailure-${failure.kind}`}
    />
  );
}

const countAfter = (pairs: readonly RecordPair[], kind: RecordPair['after']['kind']): number =>
  pairs.filter(({ after }) => after.kind === kind).length;

/**
 * The notes of the preview pane about `simulate`: why there is no answer, with a retry or the
 * diagnostics, and what in the table is not the output of the processors. Nothing when the
 * answer is complete and current.
 */
export function SimulateNotes({
  simulate,
  onRetry,
}: {
  simulate: SimulateView;
  onRetry: () => void;
}) {
  const { result, failure, diagnostics, mode, isKept, sessionStopped } = simulate;
  const isEditorOpen = mode !== SIMULATE_MODE.list;
  const cut = result ? countAfter(result.pairs, RECORD_AFTER.cut) : 0;
  const tooLarge = result ? countAfter(result.pairs, RECORD_AFTER.tooLarge) : 0;
  const notReturned = result ? countAfter(result.pairs, RECORD_AFTER.notReturned) : 0;
  const leftOut = result?.request.leftOut ?? 0;
  const notSimulated = result ? countAfter(result.pairs, RECORD_AFTER.notProcessed) - leftOut : 0;

  const outputAtStep = result?.request.outputAtStep;

  const notes: React.ReactNode[] = [];
  if (result && outputAtStep !== undefined) {
    notes.push(
      <Note key="outputAt" iconType="eye" testSubj="streamsSimulatePreviewOutputAt">
        {i18n.translate('xpack.streams.processingFlyout.preview.simulate.outputAt', {
          defaultMessage:
            'The records are shown as they leave processor {position} of {count}. Their status is for all processors.',
          values: { position: outputAtStep + 1, count: result.request.target.stepIds.length },
        })}
      </Note>
    );
  }
  if (sessionStopped?.kind === PREVIEW_FAILURE_KIND.notAvailable) {
    notes.push(
      <Note key="notAvailable" iconType="warning" testSubj="streamsSimulatePreviewNotAvailable">
        {i18n.translate('xpack.streams.processingFlyout.preview.simulate.notAvailable', {
          defaultMessage:
            'The preview service cannot simulate processors yet. The records are shown as they were sampled.',
        })}
      </Note>
    );
  }
  if (failure?.kind === PREVIEW_FAILURE_KIND.rejectedDraft && isEditorOpen) {
    notes.push(
      <Note key="draftRejected" iconType="warning" testSubj="streamsSimulatePreviewDraftRejected">
        {result
          ? i18n.translate('xpack.streams.processingFlyout.preview.simulate.draftRejectedKept', {
              defaultMessage:
                'The processor in the editor does not compile yet. The preview shows the last result.',
            })
          : i18n.translate('xpack.streams.processingFlyout.preview.simulate.draftRejected', {
              defaultMessage:
                'The processor in the editor does not compile yet. The records are shown as they were sampled.',
            })}
      </Note>
    );
  } else if (failure?.kind === PREVIEW_FAILURE_KIND.rejectedDraft && diagnostics) {
    notes.push(<RejectedDraft key="rejected" diagnostics={diagnostics} isKept={isKept} />);
  } else if (failure) {
    notes.push(<Failure key="failure" failure={failure} isKept={isKept} onRetry={onRetry} />);
  } else if (isKept && mode === SIMULATE_MODE.hold) {
    notes.push(
      <Note key="kept" iconType="pencil" testSubj="streamsSimulatePreviewKept">
        {i18n.translate('xpack.streams.processingFlyout.preview.simulate.kept', {
          defaultMessage:
            'The processor in the editor cannot be simulated as it is. The preview shows the last result.',
        })}
      </Note>
    );
  }
  if (cut > 0) {
    notes.push(
      <Note key="truncated" iconType="warning" testSubj="streamsSimulatePreviewTruncated">
        {i18n.translate('xpack.streams.processingFlyout.preview.simulate.truncated', {
          defaultMessage:
            'The preview reached its size limit. {count, plural, one {# record is} other {# records are}} shown as sampled.',
          values: { count: cut },
        })}
      </Note>
    );
  }
  if (tooLarge > 0) {
    notes.push(
      <Note key="tooLarge" iconType="warning" testSubj="streamsSimulatePreviewTooLarge">
        {i18n.translate('xpack.streams.processingFlyout.preview.simulate.tooLarge', {
          defaultMessage:
            'The output of {count, plural, one {# record was too large to preview. It is} other {# records was too large to preview. They are}} shown as sampled.',
          values: { count: tooLarge },
        })}
      </Note>
    );
  }
  if (notReturned > 0) {
    notes.push(
      <Note key="notReturned" iconType="info" testSubj="streamsSimulatePreviewNotReturned">
        {i18n.translate('xpack.streams.processingFlyout.preview.simulate.notReturned', {
          defaultMessage:
            'The preview service did not return the processed records. {count, plural, one {# record is} other {# records are}} shown as sampled.',
          values: { count: notReturned },
        })}
      </Note>
    );
  }
  if (leftOut > 0) {
    notes.push(
      <Note key="leftOut" iconType="warning" testSubj="streamsSimulatePreviewLeftOut">
        {i18n.translate('xpack.streams.processingFlyout.preview.simulate.leftOut', {
          defaultMessage:
            '{count, plural, one {# record nests too deep to simulate and is} other {# records nest too deep to simulate and are}} shown as sampled.',
          values: { count: leftOut },
        })}
      </Note>
    );
  }
  if (notSimulated > 0) {
    notes.push(
      <Note key="notSimulated" iconType="warning" testSubj="streamsSimulatePreviewNotSimulated">
        {i18n.translate('xpack.streams.processingFlyout.preview.simulate.notSimulated', {
          defaultMessage:
            'The preview stopped before {count, plural, one {# record, which is} other {# records, which are}} shown as sampled.',
          values: { count: notSimulated },
        })}
      </Note>
    );
  }

  if (notes.length === 0) {
    return null;
  }
  return (
    <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
      {notes.map((note, index) => (
        <EuiFlexItem key={index} grow={false}>
          {note}
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
}
