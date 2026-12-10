/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type {
  UnitPreviewProblemEffect,
  UnitPreviewSampleProblem,
} from '@kbn/streams-plugin/common';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { useActorRef, useSelector } from '@xstate/react';
import { sortBy } from 'lodash';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ProcessingNodeRef } from '../../../services/unit_graph';
import type { UnitSignal } from '../../../services/unit_pipeline';
import type { Unit } from '../../../services/unit_repository';
import {
  defaultColumnOrder,
  flattenSampledRecord,
  inferFieldTypes,
  type FlattenableSignal,
} from '../../../services/unit_preview/flatten_otlp';
import {
  getPreviewNodeSignals,
  locateDiagnostics,
  toPreviewRequestTarget,
  type PreviewRequestTarget,
} from '../../../services/unit_preview/preview_node';
import { canSampleUnit } from '../../../services/unit_preview_client/can_sample';
import {
  SAMPLE_FAILURE_KIND,
  type SampleFailure,
} from '../../../services/unit_preview_client/sample_failure';
import type { UnitPreviewClient } from '../../../services/unit_preview_client/types';
import { MemoPreviewTable } from '../../stream_management/data_management/shared';
import type { PreviewColumnsSorting } from '../../stream_management/data_management/shared/preview_table';
import { ROUTING_SIGNAL_LABELS } from '../../stream_routing_flyout/signal_labels';
import { SAMPLE_EMPTY_VIEW, SampleEmptyState, type SampleEmptyView } from './sample_empty_state';
import {
  SAMPLE_STATUS,
  unitSampleMachine,
  type SignalSampleState,
  type UnitPreviewSession,
} from './state_management/unit_sample_machine';
import { WithUnitPreview } from './unit_preview_client_provider';

// The switcher lists the signals the preview shows first, in the order of the Map.
const SIGNAL_ORDER: readonly UnitSignal[] = ['logs', 'docs', 'traces', 'metrics', 'profiles'];

const MAX_LISTED_PROBLEMS = 3;

const isFlattenable = (signal: UnitSignal): signal is FlattenableSignal =>
  signal === 'logs' || signal === 'docs' || signal === 'traces';

const PROBLEM_EFFECT_LABELS: Record<UnitPreviewProblemEffect, string> = {
  continued: i18n.translate('xpack.streams.processingFlyout.preview.problems.continued', {
    defaultMessage: 'processing continued',
  }),
  misrouted: i18n.translate('xpack.streams.processingFlyout.preview.problems.misrouted', {
    defaultMessage: 'the route did not match',
  }),
  batch_dropped: i18n.translate('xpack.streams.processingFlyout.preview.problems.batchDropped', {
    defaultMessage: 'the batch was dropped',
  }),
};

const refreshLabel = i18n.translate('xpack.streams.processingFlyout.preview.refresh', {
  defaultMessage: 'Refresh sample',
});

/** What to show for a failed call. The diagnostics of a draft are split by where they point. */
const toFailureView = (failure: SampleFailure, target: PreviewRequestTarget): SampleEmptyView => {
  switch (failure.kind) {
    case SAMPLE_FAILURE_KIND.rejectedDraft:
      return {
        kind: SAMPLE_EMPTY_VIEW.rejectedDraft,
        diagnostics: locateDiagnostics(failure.diagnostics, target),
      };
    case SAMPLE_FAILURE_KIND.refused:
    case SAMPLE_FAILURE_KIND.failed:
      return { kind: failure.kind, detail: failure.detail };
    default:
      return { kind: failure.kind };
  }
};

/** The message for a signal without records to show, or `undefined` while it loads or has records. */
const toEmptyView = (
  state: SignalSampleState,
  signal: UnitSignal,
  target: PreviewRequestTarget
): SampleEmptyView | undefined => {
  switch (state.status) {
    case SAMPLE_STATUS.unsupported:
      return { kind: SAMPLE_EMPTY_VIEW.unsupported, signal };
    case SAMPLE_STATUS.failed:
      return toFailureView(state.failure, target);
    case SAMPLE_STATUS.empty:
      switch (state.reason) {
        case SAMPLE_EMPTY_VIEW.notProvisioned:
        case SAMPLE_EMPTY_VIEW.noData:
          return { kind: state.reason, signal };
        case SAMPLE_EMPTY_VIEW.budget:
          return { kind: state.reason, scanned: state.scanned };
        case SAMPLE_EMPTY_VIEW.elsewhere:
          return { kind: state.reason, scanned: state.scanned, elsewhere: state.elsewhere };
      }
    case SAMPLE_STATUS.idle:
    case SAMPLE_STATUS.loading:
    case SAMPLE_STATUS.loaded:
      return undefined;
  }
};

function SampleProblems({ problems }: { problems: UnitPreviewSampleProblem[] }) {
  const affected = problems.reduce((total, { count }) => total + (count ?? 0), 0);
  return (
    <KbnWarningCallout
      size="s"
      title={i18n.translate('xpack.streams.processingFlyout.preview.problems.title', {
        defaultMessage:
          '{count, plural, one {# record} other {# records}} hit an error on the way to this node',
        values: { count: affected },
      })}
      text={
        <>
          {problems.slice(0, MAX_LISTED_PROBLEMS).map(({ message, count, effect }, index) => (
            <p key={index}>
              {i18n.translate('xpack.streams.processingFlyout.preview.problems.item', {
                defaultMessage:
                  '{message} ({count, plural, one {# record} other {# records}}, {effect})',
                values: { message, count, effect: PROBLEM_EFFECT_LABELS[effect] ?? effect },
              })}
            </p>
          ))}
          {problems.length > MAX_LISTED_PROBLEMS ? (
            <p>
              {i18n.translate('xpack.streams.processingFlyout.preview.problems.more', {
                defaultMessage: 'and {count, plural, one {# more error} other {# more errors}}',
                values: { count: problems.length - MAX_LISTED_PROBLEMS },
              })}
            </p>
          ) : null}
        </>
      }
      data-test-subj="streamsSamplePreviewProblems"
    />
  );
}

function SampleTable({
  state,
  signal,
}: {
  state: Extract<SignalSampleState, { status: typeof SAMPLE_STATUS.loaded }>;
  signal: FlattenableSignal;
}) {
  const { euiTheme } = useEuiTheme();
  const [sorting, setSorting] = useState<PreviewColumnsSorting>({ direction: 'asc' });
  // The rows are copies for the table. The records stay as they came, for `simulate`.
  const rows = useMemo(
    () => state.records.map((record) => flattenSampledRecord(record, signal)),
    [state.records, signal]
  );
  const columnOrderHint = useMemo(() => defaultColumnOrder(signal, rows), [signal, rows]);
  const fieldTypes = useMemo(() => inferFieldTypes(rows), [rows]);
  // Given so that the column headers offer to hide and move a column. The table keeps the columns.
  const setVisibleColumns = useCallback(() => {}, []);

  return (
    <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
      {state.problems.length > 0 ? (
        <EuiFlexItem
          grow={false}
          css={css`
            padding: 0 ${euiTheme.size.l};
          `}
        >
          <SampleProblems problems={state.problems} />
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem
        css={css`
          box-sizing: border-box;
          min-height: 0;
          padding: 0 ${euiTheme.size.l} ${euiTheme.size.l};
        `}
        data-test-subj="streamsSamplePreviewTable"
      >
        <MemoPreviewTable
          documents={rows}
          height="100%"
          columnOrderHint={columnOrderHint}
          sorting={sorting}
          setSorting={setSorting}
          setVisibleColumns={setVisibleColumns}
          toolbarVisibility
          showLeadingControlColumns={false}
          dataViewFieldTypes={fieldTypes}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

function SamplePreview({
  client,
  session,
  target,
  canSample,
  onNotConfigured,
}: {
  client: UnitPreviewClient;
  session: UnitPreviewSession;
  target: PreviewRequestTarget | undefined;
  canSample: boolean;
  onNotConfigured?: () => void;
}) {
  const { euiTheme } = useEuiTheme();
  const signals = useMemo(
    () =>
      target ? sortBy(getPreviewNodeSignals(target), (signal) => SIGNAL_ORDER.indexOf(signal)) : [],
    [target]
  );
  const actorRef = useActorRef(unitSampleMachine, {
    input: { client, target, signals, canSample, session },
  });
  const selectedSignal = useSelector(actorRef, ({ context }) => context.selectedSignal);
  const state = useSelector(actorRef, ({ context }) =>
    context.selectedSignal ? context.bySignal[context.selectedSignal] : undefined
  );
  const sessionStopped = useSelector(
    actorRef,
    ({ context }) => context.sessionStopped !== undefined
  );

  const isNotConfigured = useSelector(
    actorRef,
    ({ context }) => context.sessionStopped?.kind === SAMPLE_FAILURE_KIND.notConfigured
  );
  useEffect(() => {
    if (isNotConfigured) {
      onNotConfigured?.();
    }
  }, [isNotConfigured, onNotConfigured]);

  const refresh = useCallback(() => {
    if (selectedSignal) {
      actorRef.send({ type: 'signal.refresh', signal: selectedSignal });
    }
  }, [actorRef, selectedSignal]);

  const signalOptions = useMemo(
    () =>
      signals.map((signal) => ({
        id: signal,
        label: ROUTING_SIGNAL_LABELS[signal],
        'data-test-subj': `streamsSamplePreviewSignal-${signal}`,
      })),
    [signals]
  );

  const canRefresh =
    canSample &&
    target !== undefined &&
    !sessionStopped &&
    state !== undefined &&
    state.status !== SAMPLE_STATUS.unsupported;
  const isLoading = state?.status === SAMPLE_STATUS.loading || state?.status === SAMPLE_STATUS.idle;

  // The tab sits on the border of the row. The controls next to it keep clear of that border.
  const controlCss = css`
    padding-bottom: ${euiTheme.size.s};
  `;

  const renderContent = () => {
    if (!canSample) {
      return <SampleEmptyState view={{ kind: SAMPLE_EMPTY_VIEW.cannotSample }} />;
    }
    if (!target || !selectedSignal || !state) {
      return <SampleEmptyState view={{ kind: SAMPLE_EMPTY_VIEW.notConnected }} />;
    }
    if (state.status === SAMPLE_STATUS.loaded) {
      // A loaded signal is one the machine asked for, which it only does for these.
      // Keyed by the signal: the table keeps its sorting and its hidden and moved columns, and
      // the columns of one signal are not those of the next.
      return isFlattenable(selectedSignal) ? (
        <SampleTable key={selectedSignal} state={state} signal={selectedSignal} />
      ) : null;
    }
    const view = toEmptyView(state, selectedSignal, target);
    if (view) {
      const emptyState = (
        <SampleEmptyState view={view} onRetry={canRefresh ? refresh : undefined} />
      );
      // The errors on the way can be why no record arrives, so they are shown here too.
      return state.status === SAMPLE_STATUS.empty && state.problems.length > 0 ? (
        <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
          <EuiFlexItem
            grow={false}
            css={css`
              padding: ${euiTheme.size.s} ${euiTheme.size.l} 0;
            `}
          >
            <SampleProblems problems={state.problems} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{emptyState}</EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        emptyState
      );
    }
    return (
      <EuiFlexGroup
        direction="column"
        alignItems="center"
        justifyContent="center"
        gutterSize="m"
        aria-live="polite"
        data-test-subj="streamsSamplePreviewLoading"
      >
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="l" />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.streams.processingFlyout.preview.loading', {
              defaultMessage: 'Sampling the records that reach this node',
            })}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  };

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      responsive={false}
      css={css`
        height: 100%;
      `}
      data-test-subj="streamsSamplePreviewPane"
    >
      <EuiFlexItem grow={false}>
        <EuiFlexGroup
          alignItems="center"
          gutterSize="s"
          responsive={false}
          // The controls go under the tab when the pane is dragged too narrow for one row.
          wrap
          css={css`
            padding: ${euiTheme.size.s} ${euiTheme.size.l} 0;
            border-bottom: ${euiTheme.border.thin};
          `}
        >
          <EuiFlexItem>
            <EuiTabs bottomBorder={false} size="m">
              <EuiTab isSelected data-test-subj="streamsSamplePreviewDataTab">
                {i18n.translate('xpack.streams.processingFlyout.preview.dataPreviewTab', {
                  defaultMessage: 'Data preview',
                })}
              </EuiTab>
            </EuiTabs>
          </EuiFlexItem>
          {state?.status === SAMPLE_STATUS.loaded && state.partial ? (
            <EuiFlexItem grow={false} css={controlCss}>
              <EuiToolTip
                content={i18n.translate('xpack.streams.processingFlyout.preview.partialTooltip', {
                  defaultMessage:
                    'The preview stopped reading before it found a full sample. Older data may hold more records for this node.',
                })}
              >
                <EuiBadge color="warning" tabIndex={0} data-test-subj="streamsSamplePreviewPartial">
                  {i18n.translate('xpack.streams.processingFlyout.preview.partialBadge', {
                    defaultMessage: 'Partial',
                  })}
                </EuiBadge>
              </EuiToolTip>
            </EuiFlexItem>
          ) : null}
          {canSample && signals.length > 1 && selectedSignal ? (
            <EuiFlexItem grow={false} css={controlCss}>
              <EuiButtonGroup
                legend={i18n.translate('xpack.streams.processingFlyout.preview.signalLegend', {
                  defaultMessage: 'Signal to preview',
                })}
                options={signalOptions}
                idSelected={selectedSignal}
                onChange={(id) => {
                  const signal = signals.find((candidate) => candidate === id);
                  if (signal) {
                    actorRef.send({ type: 'signal.select', signal });
                  }
                }}
                buttonSize="compressed"
                data-test-subj="streamsSamplePreviewSignalSwitcher"
              />
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false} css={controlCss}>
            <EuiToolTip content={refreshLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="refresh"
                color="text"
                display="base"
                size="s"
                aria-label={refreshLabel}
                isDisabled={!canRefresh || isLoading}
                onClick={refresh}
                data-test-subj="streamsSamplePreviewRefresh"
              />
            </EuiToolTip>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
      {state?.status === SAMPLE_STATUS.loaded ? (
        <EuiFlexItem
          grow={false}
          css={css`
            padding: ${euiTheme.size.s} ${euiTheme.size.l};
          `}
        >
          <EuiText size="xs" color="subdued" data-test-subj="streamsSamplePreviewCount">
            {i18n.translate('xpack.streams.processingFlyout.preview.count', {
              defaultMessage:
                '{records, plural, one {# record} other {# records}}, {scanned, number} scanned',
              values: { records: state.records.length, scanned: state.scanned },
            })}
          </EuiText>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem
        css={css`
          min-height: 0;
          overflow-y: auto;
        `}
      >
        {renderContent()}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

/**
 * The preview pane of the processing flyout: the records that reach the open node, one sample
 * per signal. It samples the staged `unit` as save would send it, so a node that is not in that
 * unit yet, and a user who may not manage the unit, get a message and no call.
 */
export function SamplePreviewPane({
  unit,
  slot,
  readOnly,
  onNotConfigured,
}: {
  unit: Unit;
  slot: ProcessingNodeRef;
  readOnly: boolean;
  /** Called when Kibana has no preview service (`xpack.streams.preview.url` is not set). */
  onNotConfigured?: () => void;
}) {
  const canSample = canSampleUnit({ readOnly });
  const target = useMemo(() => toPreviewRequestTarget(unit, slot), [unit, slot]);

  return (
    <WithUnitPreview>
      {({ client, session }) => (
        <KeyedSamplePreview
          client={client}
          session={session}
          target={target}
          canSample={canSample}
          onNotConfigured={onNotConfigured}
        />
      )}
    </WithUnitPreview>
  );
}

/** Starts the sample over when what it is about changes: the machine reads its input once. */
function KeyedSamplePreview(props: React.ComponentProps<typeof SamplePreview>) {
  const { client, target, canSample } = props;
  const [sampled, setSampled] = useState({ client, target, canSample, generation: 0 });
  if (sampled.client !== client || sampled.target !== target || sampled.canSample !== canSample) {
    setSampled({ client, target, canSample, generation: sampled.generation + 1 });
  }
  return <SamplePreview key={sampled.generation} {...props} />;
}
