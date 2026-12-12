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
import type { UnitPreviewRecord, UnitPreviewSampleProblem } from '@kbn/streams-plugin/common';
import type { DocSimulationStatus } from '@kbn/streams-schema';
import { KbnWarningCallout } from '@kbn/ui-callout';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { UnitSignal } from '../../../services/unit_pipeline';
import {
  defaultColumnOrder,
  flattenSampledRecord,
  inferFieldTypes,
  type FlattenableSignal,
} from '../../../services/unit_preview/flatten_otlp';
import {
  locateDiagnostics,
  type PreviewRequestTarget,
} from '../../../services/unit_preview/preview_node';
import {
  countRecordStatuses,
  indexesOfStatus,
  simulatedColumnOrder,
  toSimulatedRows,
} from '../../../services/unit_preview/simulate_results';
import {
  PREVIEW_FAILURE_KIND,
  type PreviewFailure,
} from '../../../services/unit_preview_client/preview_failure';
import { MemoPreviewTable } from '../../stream_management/data_management/shared';
import {
  RowSelectionContext,
  type PreviewColumnsSorting,
} from '../../stream_management/data_management/shared/preview_table';
import { ROUTING_SIGNAL_LABELS } from '../../stream_routing_flyout/signal_labels';
import { PROBLEM_EFFECT_LABELS } from './problem_effect_labels';
import { RecordDiffPanel } from './record_diff_panel';
import { renderRecordStatusCell } from './record_status_badge';
import { RecordStatusFilter } from './record_status_filter';
import { SAMPLE_EMPTY_VIEW, SampleEmptyState, type SampleEmptyView } from './sample_empty_state';
import { SimulateNotes } from './simulate_notes';
import type { SimulateView } from './state_management/simulate_view';
import { SAMPLE_STATUS, type SignalSampleState } from './state_management/unit_sample_machine';
import type { UnitPreviewState } from './use_unit_preview';

const MAX_LISTED_PROBLEMS = 3;

const isFlattenable = (signal: UnitSignal): signal is FlattenableSignal =>
  signal === 'logs' || signal === 'docs' || signal === 'traces';

const refreshLabel = i18n.translate('xpack.streams.processingFlyout.preview.refresh', {
  defaultMessage: 'Refresh sample',
});

/** What to show for a failed call. The diagnostics of a draft are split by where they point. */
const toFailureView = (failure: PreviewFailure, target: PreviewRequestTarget): SampleEmptyView => {
  switch (failure.kind) {
    case PREVIEW_FAILURE_KIND.rejectedDraft:
      return {
        kind: SAMPLE_EMPTY_VIEW.rejectedDraft,
        diagnostics: locateDiagnostics(failure.diagnostics, target),
      };
    case PREVIEW_FAILURE_KIND.refused:
    case PREVIEW_FAILURE_KIND.failed:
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
  simulate,
  onRetrySimulate,
}: {
  state: Extract<SignalSampleState, { status: typeof SAMPLE_STATUS.loaded }>;
  signal: FlattenableSignal;
  simulate: SimulateView;
  onRetrySimulate: () => void;
}) {
  const { euiTheme } = useEuiTheme();
  const [sorting, setSorting] = useState<PreviewColumnsSorting>({ direction: 'asc' });
  const { result } = simulate;
  // The rows are copies for the table. The records stay as they came, for `simulate`. With an
  // answer for these records, a row is the record as it leaves the processors.
  const allRows = useMemo(
    () =>
      result
        ? toSimulatedRows(result.pairs, signal)
        : state.records.map((record) => flattenSampledRecord(record, signal)),
    [result, state.records, signal]
  );
  // The columns are those of every record, so that they stay when the records are filtered.
  const columnOrderHint = useMemo(
    () =>
      result
        ? simulatedColumnOrder(signal, allRows, result.response.detected_fields)
        : defaultColumnOrder(signal, allRows),
    [result, signal, allRows]
  );
  const fieldTypes = useMemo(() => inferFieldTypes(allRows), [allRows]);

  // The status whose records are shown. It is kept over the answers, as while a processor is
  // typed, and given up when no record has it any more, so that the table is never left empty.
  const [wantedStatus, setWantedStatus] = useState<DocSimulationStatus>();
  const statusCounts = useMemo(
    () => (result ? countRecordStatuses(result.pairs) : undefined),
    [result]
  );
  const shownStatus =
    wantedStatus !== undefined && statusCounts && statusCounts[wantedStatus] > 0
      ? wantedStatus
      : undefined;
  const isStatusGone = wantedStatus !== undefined && statusCounts && shownStatus === undefined;
  useEffect(() => {
    if (isStatusGone) {
      setWantedStatus(undefined);
    }
  }, [isStatusGone]);
  // Where each row of the table is in the sampled records. `undefined` when every record is shown.
  const shownIndexes = useMemo(
    () => (result && shownStatus ? indexesOfStatus(result.pairs, shownStatus) : undefined),
    [result, shownStatus]
  );
  const rows = useMemo(() => {
    if (!shownIndexes) {
      return allRows;
    }
    // The table takes its columns from the rows it is given. The first row names every column,
    // so that the columns of all records stay, with no value where the shown records have none.
    const [first, ...rest] = shownIndexes.map((index) => allRows[index]);
    const everyColumn = Object.fromEntries(
      allRows.flatMap((row) => Object.keys(row)).map((column) => [column, undefined])
    );
    return first ? [{ ...everyColumn, ...first }, ...rest] : [];
  }, [shownIndexes, allRows]);
  // Given so that the column headers offer to hide and move a column. The table keeps the columns.
  const setVisibleColumns = useCallback(() => {}, []);

  // The row whose diff is open. It is a row of these sampled records: a new sample closes it,
  // and a new answer for the same records, as while a processor is typed, does not.
  const [expanded, setExpanded] = useState<{ records: UnitPreviewRecord[]; index: number }>();
  const expandedPair =
    expanded?.records === state.records ? result?.pairs[expanded.index] : undefined;
  const rowSelection = useMemo(
    () => ({
      onRowSelected: (row: number) => {
        const index = shownIndexes ? shownIndexes[row] : row;
        if (index !== undefined) {
          setExpanded({ records: state.records, index });
        }
      },
    }),
    [state.records, shownIndexes]
  );
  const closeDiff = useCallback(() => setExpanded(undefined), []);
  // Forgotten once it shows nothing, so that a later answer does not open it again.
  const isDiffGone = expanded !== undefined && expandedPair === undefined;
  useEffect(() => {
    if (isDiffGone) {
      setExpanded(undefined);
    }
  }, [isDiffGone]);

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
        grow={false}
        css={css`
          padding: 0 ${euiTheme.size.l};
          &:empty {
            display: none;
          }
        `}
      >
        <SimulateNotes simulate={simulate} onRetry={onRetrySimulate} />
      </EuiFlexItem>
      {/* Not under the diff of a record, which is one record and takes the place of the table. */}
      {result && statusCounts && !expandedPair ? (
        <EuiFlexItem
          grow={false}
          css={css`
            padding: 0 ${euiTheme.size.l};
          `}
        >
          <RecordStatusFilter
            counts={statusCounts}
            total={result.pairs.length}
            selected={shownStatus}
            onChange={setWantedStatus}
          />
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem
        // The table is hidden under an open diff and not removed, so that it keeps its place,
        // its sorting and its hidden and moved columns for the way back.
        css={css`
          position: relative;
          box-sizing: border-box;
          min-height: 0;
          padding: 0 ${euiTheme.size.l} ${euiTheme.size.l};
          visibility: ${expandedPair ? 'hidden' : 'visible'};
        `}
        data-test-subj="streamsSamplePreviewTable"
      >
        <RowSelectionContext.Provider value={rowSelection}>
          <MemoPreviewTable
            documents={rows}
            height="100%"
            columnOrderHint={columnOrderHint}
            sorting={sorting}
            setSorting={setSorting}
            setVisibleColumns={setVisibleColumns}
            toolbarVisibility
            // A row opens its diff, which needs an answer to compare the record with.
            showLeadingControlColumns={result !== undefined}
            dataViewFieldTypes={fieldTypes}
            renderCellValue={renderRecordStatusCell}
          />
        </RowSelectionContext.Provider>
        {expandedPair ? (
          <div
            css={css`
              position: absolute;
              inset: 0;
              box-sizing: border-box;
              padding: 0 ${euiTheme.size.l} ${euiTheme.size.l};
              visibility: visible;
            `}
          >
            <RecordDiffPanel pair={expandedPair} signal={signal} onClose={closeDiff} />
          </div>
        ) : null}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

/**
 * The preview pane of the processing flyout: the records that reach the open node, one sample
 * per signal. It shows the state of `useUnitPreview`, which the flyout owns, and calls nothing
 * itself.
 */
export function SamplePreviewPane({ preview }: { preview: UnitPreviewState }) {
  const { euiTheme } = useEuiTheme();
  const {
    canSample,
    target,
    signals,
    selectedSignal,
    sample: state,
    isSampleStopped,
    simulate,
    isAwaitingFirstSimulate,
    selectSignal,
    refresh,
    retrySimulate,
  } = preview;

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
    !isSampleStopped &&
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
    if (state.status === SAMPLE_STATUS.loaded && !isAwaitingFirstSimulate) {
      // A loaded signal is one the machine asked for, which it only does for these.
      // Keyed by the signal: the table keeps its sorting and its hidden and moved columns, and
      // the columns of one signal are not those of the next.
      return isFlattenable(selectedSignal) ? (
        <SampleTable
          key={selectedSignal}
          state={state}
          signal={selectedSignal}
          simulate={simulate}
          onRetrySimulate={retrySimulate}
        />
      ) : null;
    }
    const view = isAwaitingFirstSimulate ? undefined : toEmptyView(state, selectedSignal, target);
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
            {isAwaitingFirstSimulate
              ? i18n.translate('xpack.streams.processingFlyout.preview.loadingSimulate', {
                  defaultMessage: 'Running the processors on the sampled records',
                })
              : i18n.translate('xpack.streams.processingFlyout.preview.loading', {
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
          {simulate.isRunning && !isAwaitingFirstSimulate ? (
            <EuiFlexItem grow={false} css={controlCss}>
              <EuiLoadingSpinner
                size="m"
                aria-label={i18n.translate('xpack.streams.processingFlyout.preview.simulating', {
                  defaultMessage: 'Simulating the processors',
                })}
                data-test-subj="streamsSamplePreviewSimulating"
              />
            </EuiFlexItem>
          ) : null}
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
                    selectSignal(signal);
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
                // As the refresh buttons of the Sources and Destinations pages.
                color="primary"
                display="base"
                size="s"
                aria-label={refreshLabel}
                isLoading={canRefresh && isLoading}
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
