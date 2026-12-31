/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { RunStatus, RunSummary, StrategyRunSummary } from '../../../common/run_summary';
import { formatMinute } from '../format_minute';
import { TriageSummary } from '../triage_summary';
import type { EngineRuns } from './use_engine_runs';

// Keyed by status, so a status added to the union fails to compile until it has a color.
const STATUS_COLOR: Record<RunStatus, string> = {
  ok: 'success',
  partial: 'warning',
  failed: 'danger',
  aborted: 'danger',
  busy: 'hollow',
  paused: 'hollow',
  refused: 'danger',
};

const formatTime = (iso: string): string => `${iso.slice(0, 19).replace('T', ' ')}Z`;

const strategyColumns: Array<EuiBasicTableColumn<StrategyRunSummary>> = [
  { field: 'id', name: 'Strategy', width: '12em' },
  {
    name: 'Window',
    width: '18em',
    render: ({ from, to }: StrategyRunSummary) => `${formatMinute(from)} to ${formatMinute(to)}`,
  },
  {
    name: 'Signals',
    width: '12em',
    render: ({ signals, breached }: StrategyRunSummary) => `${signals} (${breached} breached)`,
  },
  {
    name: 'Notes',
    render: ({ error, notes }: StrategyRunSummary) => (
      <EuiText size="xs">
        {error !== undefined && <p>Error: {error}</p>}
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        {error === undefined && notes.length === 0 && <p>-</p>}
      </EuiText>
    ),
  },
];

/** What one run did per strategy. */
function RunDetails({ run }: { run: RunSummary }) {
  return (
    <div style={{ width: '100%' }} data-test-subj="nightshiftDetectionInspectorRunDetails">
      {run.error !== undefined && (
        <>
          <KbnDangerCallout
            size="s"
            title="The run failed before any strategy ran"
            text={run.error}
          />
          <EuiSpacer size="s" />
        </>
      )}
      {run.published_signals !== undefined && (
        <>
          <TriageSummary
            publishedSignals={run.published_signals}
            waiting={run.triage_waiting ?? 0}
            outcomes={run.outcomes ?? {}}
            events={run.events ?? { opened: 0, changed: 0, closed: 0 }}
            judge={run.judge ?? { calls: 0, template_fallbacks: 0 }}
            stopped={run.triage_stop}
          />
          <EuiSpacer size="s" />
        </>
      )}
      <EuiBasicTable
        tableCaption="What each due strategy did in this run"
        items={run.strategies}
        columns={strategyColumns}
        noItemsMessage="No strategy results recorded."
        compressed
      />
    </div>
  );
}

interface RunsPanelProps {
  engineRuns: EngineRuns;
}

/** The space's newest runs; a row opens what each strategy did in it. */
export function RunsPanel({ engineRuns }: RunsPanelProps) {
  const [expandedRunIds, setExpandedRunIds] = useState<Set<string>>(new Set());
  const { runs, error, isLoading, refresh } = engineRuns;

  const toggleExpanded = (runId: string) =>
    setExpandedRunIds((previous) => {
      const next = new Set(previous);
      if (!next.delete(runId)) {
        next.add(runId);
      }
      return next;
    });

  const columns: Array<EuiBasicTableColumn<RunSummary>> = [
    {
      name: 'Started',
      width: '12em',
      render: ({ started_at: startedAt }: RunSummary) => formatTime(startedAt),
    },
    {
      name: 'Status',
      width: '7em',
      render: ({ status }: RunSummary) => (
        <EuiBadge color={STATUS_COLOR[status]}>{status}</EuiBadge>
      ),
    },
    {
      name: 'Duration',
      width: '7em',
      render: ({ duration_ms: durationMs }: RunSummary) => `${durationMs} ms`,
    },
    {
      name: 'Strategies',
      render: ({ strategies }: RunSummary) =>
        strategies.length === 0
          ? '-'
          : strategies
              .map(({ id, signals, error: failure }) =>
                failure === undefined ? `${id}: ${signals} signal(s)` : `${id}: failed`
              )
              .join(', '),
    },
    { field: 'run_id', name: 'Run', width: '22em' },
    {
      width: '40px',
      isExpander: true,
      render: ({ run_id: runId }: RunSummary) => {
        const isExpanded = expandedRunIds.has(runId);
        const label = isExpanded ? 'Hide the run' : 'Show the run';
        return (
          <EuiToolTip content={label} disableScreenReaderOutput>
            <EuiButtonIcon
              data-test-subj="nightshiftDetectionInspectorRunToggle"
              aria-label={label}
              iconType={isExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
              onClick={() => toggleExpanded(runId)}
            />
          </EuiToolTip>
        );
      },
    },
  ];

  const itemIdToExpandedRowMap = Object.fromEntries(
    runs
      .filter(({ run_id: runId }) => expandedRunIds.has(runId))
      .map((run) => [run.run_id, <RunDetails run={run} />])
  );

  return (
    <EuiPanel hasBorder data-test-subj="nightshiftDetectionInspectorRuns">
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3>Runs</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            data-test-subj="nightshiftDetectionInspectorRunsRefreshButton"
            size="xs"
            iconType="refresh"
            isLoading={isLoading}
            onClick={refresh}
          >
            Refresh
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {runs.length} newest
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {error !== undefined && (
        <>
          <KbnDangerCallout size="s" title="Could not read the runs" text={error} />
          <EuiSpacer size="s" />
        </>
      )}
      <EuiBasicTable
        tableCaption="Detection engine runs of this space, newest first"
        items={runs}
        itemId="run_id"
        itemIdToExpandedRowMap={itemIdToExpandedRowMap}
        columns={columns}
        loading={isLoading && runs.length === 0}
        noItemsMessage={isLoading ? 'Reading the runs…' : 'No run summarized in this space yet.'}
        compressed
      />
    </EuiPanel>
  );
}
