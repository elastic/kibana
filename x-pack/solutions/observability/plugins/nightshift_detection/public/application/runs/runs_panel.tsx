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
import type { HttpStart } from '@kbn/core/public';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { ActivityEntry } from '../../../common/activity';
import { MAX_ACTIVITY_PAGE_SIZE } from '../../../common/activity';
import type { RunStatus, RunSummary, StrategyRunSummary } from '../../../common/run_summary';
import { formatMinute } from '../format_minute';
import type { EngineRuns } from './use_engine_runs';
import { useRunActivity } from './use_run_activity';

// Keyed by status, so a status added to the union fails to compile until it has a color.
const STATUS_COLOR: Record<RunStatus, string> = {
  ok: 'success',
  partial: 'warning',
  failed: 'danger',
  aborted: 'danger',
  busy: 'hollow',
  paused: 'hollow',
};

const formatTime = (iso: string): string => `${iso.slice(0, 19).replace('T', ' ')}Z`;

const activityColumns: Array<EuiBasicTableColumn<ActivityEntry>> = [
  { field: 'sequence', name: '#', width: '40px' },
  { field: 'step', name: 'Step', width: '9%' },
  { field: 'action', name: 'Action', width: '12%' },
  { name: 'Strategy', width: '14%', render: ({ strategy }: ActivityEntry) => strategy ?? '-' },
  { field: 'message', name: 'Message' },
];

const strategyColumns: Array<EuiBasicTableColumn<StrategyRunSummary>> = [
  { field: 'id', name: 'Strategy', width: '16%' },
  {
    name: 'Window',
    width: '24%',
    render: ({ from, to }: StrategyRunSummary) => `${formatMinute(from)} to ${formatMinute(to)}`,
  },
  {
    name: 'Signals',
    width: '12%',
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

/** What one run did per strategy, and its activity timeline in the order it was recorded. */
function RunDetails({ http, run }: { http: HttpStart; run: RunSummary }) {
  const { entries, isTruncated, error, isLoading } = useRunActivity({ http, runId: run.run_id });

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
      <EuiBasicTable
        tableCaption="What each due strategy did in this run"
        items={run.strategies}
        columns={strategyColumns}
        noItemsMessage="No strategy was due."
        compressed
      />
      <EuiSpacer size="s" />
      <EuiText size="xs">
        <strong>Activity</strong>
        {isTruncated && ` (the newest ${MAX_ACTIVITY_PAGE_SIZE}; older entries may be missing)`}
      </EuiText>
      {error !== undefined && (
        <KbnDangerCallout size="s" title="Could not read the run's activity" text={error} />
      )}
      <EuiBasicTable
        data-test-subj="nightshiftDetectionInspectorRunActivity"
        tableCaption="The run's activity entries, in the order it recorded them"
        items={entries}
        columns={activityColumns}
        loading={isLoading}
        noItemsMessage={isLoading ? 'Reading the activity…' : 'The run recorded no activity.'}
        compressed
      />
    </div>
  );
}

interface RunsPanelProps {
  http: HttpStart;
  engineRuns: EngineRuns;
}

/** The space's newest runs; a row opens what each strategy did and the run's activity timeline. */
export function RunsPanel({ http, engineRuns }: RunsPanelProps) {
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
      width: '16%',
      render: ({ started_at: startedAt }: RunSummary) => formatTime(startedAt),
    },
    {
      name: 'Status',
      width: '9%',
      render: ({ status }: RunSummary) => (
        <EuiBadge color={STATUS_COLOR[status]}>{status}</EuiBadge>
      ),
    },
    {
      name: 'Duration',
      width: '9%',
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
    { field: 'run_id', name: 'Run', width: '22%' },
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
      .map((run) => [run.run_id, <RunDetails http={http} run={run} />])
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
