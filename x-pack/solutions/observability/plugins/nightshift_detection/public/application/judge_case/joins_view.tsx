/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY (#2080): debug view of join scoring; it goes away with the inspector.

import React from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBadge,
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import type {
  JoinReplay,
  JoinReplayOutcome,
  JoinReplayStandIn,
} from '../../../common/judge_case_replay';
import type { JoinRelation, JoinTopology } from '../../../common/join_candidates';

const RELATION_LABEL: Record<JoinRelation, string> = {
  same_entity: 'Same entity',
  ki_edge: 'KI edge',
  shared_dependency: 'Shared dependency',
  same_source: 'Same source',
};

const OUTCOME_BADGE: Record<
  JoinReplayOutcome['kind'],
  { label: string; color: 'success' | 'warning' | 'hollow' }
> = {
  candidate: { label: 'Candidate', color: 'success' },
  outside_window: { label: 'Outside window', color: 'warning' },
  no_relation: { label: 'No known relation', color: 'hollow' },
  newer: { label: 'Newer signal', color: 'hollow' },
  other_source: { label: 'Other source', color: 'hollow' },
};

const getWhy = ({ outcome }: JoinReplayStandIn): string => {
  switch (outcome.kind) {
    case 'candidate':
      return outcome.reason;
    case 'outside_window':
      return `${RELATION_LABEL[outcome.relation]} applies, but the signals are ${outcome.minutes_apart} minutes apart and its window is ${outcome.window_minutes}.`;
    case 'other_source':
      return 'It is in another source. Events join only within their own source.';
    case 'newer':
      return 'It is newer than this signal, which was processed before it existed, so it could not have joined it.';
    case 'no_relation':
      return 'No node in common, no known edge in the KI topology between their nodes, and no known dependency they share.';
  }
};

const getTopologyInfo = (
  topology: JoinTopology
): { label: string; color: 'success' | 'warning' | 'danger' | 'hollow'; note: string } => {
  if (topology.status === 'not_applicable') {
    return {
      label: 'Not read',
      color: 'hollow',
      note:
        topology.reason === 'signal_names_no_node'
          ? 'The signal names no topology node, so no dependency relation can apply.'
          : 'The dependency map was not read.',
    };
  }
  const missing =
    topology.in_topology === false
      ? " None of the signal's nodes has this exact name in the KI topology."
      : '';
  if (topology.coverage === 'complete') {
    return {
      label: 'Complete',
      color: 'success',
      note: `Edges of the signal's nodes, of the stand-in nodes and of its targets were read.${missing}`,
    };
  }
  if (topology.coverage === 'partial') {
    return {
      label: `Partial${topology.reason ? ` (${topology.reason})` : ''}`,
      color: 'warning',
      note: `A missing edge may be a gap in the map, not a missing dependency.${missing}`,
    };
  }
  return {
    label: 'Unavailable',
    color: 'danger',
    note: 'Dependency relations were skipped. Only same entity and same source can apply.',
  };
};

/** One line for the cases table: how many candidates, and the best one. */
export const formatJoinsSummary = (joins?: JoinReplay): string => {
  if (!joins || 'skipped' in joins) {
    return '-';
  }
  const candidates = joins.stand_ins.flatMap(({ outcome }) =>
    outcome.kind === 'candidate' ? [outcome] : []
  );
  if (candidates.length === 0) {
    return 'none';
  }
  return `${candidates.length} · best ${RELATION_LABEL[candidates[0].relation]}`;
};

const COLUMNS: Array<EuiBasicTableColumn<JoinReplayStandIn>> = [
  {
    name: 'Outcome',
    width: '10em',
    render: ({ outcome }: JoinReplayStandIn) => {
      const { label, color } = OUTCOME_BADGE[outcome.kind];
      return <EuiBadge color={color}>{label}</EuiBadge>;
    },
  },
  {
    name: 'Other signal (standing in as an open event)',
    render: ({ title, entity, strategy, group_hash: groupHash }: JoinReplayStandIn) => (
      <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
        <EuiFlexItem grow={false}>
          <strong>{title}</strong>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {entity.type}: {entity.name} · {strategy} · series {groupHash.slice(0, 8)}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    ),
  },
  {
    name: 'Baseline (debug)',
    width: '9em',
    render: ({ comparison }: JoinReplayStandIn) => comparison ?? '-',
  },
  {
    name: 'Relation',
    width: '11em',
    render: ({ outcome }: JoinReplayStandIn) =>
      outcome.kind === 'candidate' || outcome.kind === 'outside_window'
        ? RELATION_LABEL[outcome.relation]
        : '-',
  },
  {
    name: 'Via',
    width: '9em',
    render: ({ outcome }: JoinReplayStandIn) =>
      outcome.kind === 'candidate' || outcome.kind === 'outside_window' ? outcome.via : '-',
  },
  {
    name: 'Minutes apart',
    width: '8em',
    render: ({ outcome }: JoinReplayStandIn) =>
      outcome.kind === 'candidate' || outcome.kind === 'outside_window'
        ? outcome.minutes_apart
        : '-',
  },
  {
    name: 'Why',
    render: (standIn: JoinReplayStandIn) => <EuiText size="xs">{getWhy(standIn)}</EuiText>,
  },
];

interface JoinsViewProps {
  joins: JoinReplay;
  /** Title of the signal this case is about, the one that would join an event. */
  signalTitle: string;
}

export function JoinsView({ joins, signalTitle }: JoinsViewProps) {
  if ('skipped' in joins) {
    return (
      <EuiText
        size="xs"
        color="subdued"
        data-test-subj="nightshiftDetectionInspectorCaseJoinsSkipped"
      >
        {joins.skipped}
      </EuiText>
    );
  }

  const { topology, stand_ins: standIns } = joins;
  const { label, color, note } = getTopologyInfo(topology);
  const candidates = standIns.filter(({ outcome }) => outcome.kind === 'candidate');
  const candidateCount = candidates.length;
  const byComparison = candidates.reduce<Record<string, number>>(
    (counts, { comparison = 'not compared' }) => ({
      ...counts,
      [comparison]: (counts[comparison] ?? 0) + 1,
    }),
    {}
  );

  return (
    <div data-test-subj="nightshiftDetectionInspectorCaseJoins">
      <EuiText size="xs" color="subdued">
        The question: which open events could <strong>{signalTitle}</strong> join? No engine events
        exist yet, so every other breached signal of this replay stands in as an open event with one
        member. Candidates are what the judge would be shown; the rest are why a signal is not one.
      </EuiText>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="xs">Dependency map</EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color={color} data-test-subj="nightshiftDetectionInspectorCaseJoinsTopology">
            {label}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {note}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiText size="xs" data-test-subj="nightshiftDetectionInspectorCaseJoinsCount">
        <strong>
          {candidateCount} of {standIns.length} other breached signals{' '}
          {candidateCount === 1 ? 'is a candidate' : 'are candidates'} for {signalTitle} to join
        </strong>
      </EuiText>
      {candidateCount > 0 && (
        <EuiText
          size="xs"
          color="subdued"
          data-test-subj="nightshiftDetectionInspectorCaseJoinsByComparison"
        >
          Baseline of each, forced on in this replay (Known failures sets no baseline itself):{' '}
          {Object.entries(byComparison)
            .map(([comparison, count]) => `${count} ${comparison.replace(/_/g, ' ')}`)
            .join(' · ')}
        </EuiText>
      )}
      <EuiSpacer size="xs" />
      <EuiBasicTable
        tableCaption="Other breached signals read as open events, candidates first"
        items={standIns}
        columns={COLUMNS}
        noItemsMessage="No other breached signal in this replay can stand in as an event."
        compressed
        data-test-subj="nightshiftDetectionInspectorCaseJoinsTable"
      />
    </div>
  );
}
