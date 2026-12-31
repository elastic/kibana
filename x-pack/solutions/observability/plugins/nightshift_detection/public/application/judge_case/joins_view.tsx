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
import type { JoinDecision, JoinDecisionSettings } from '../../../common/join_decision';

const RELATION_LABEL: Record<JoinRelation, string> = {
  same_entity: 'Same entity',
  source_wide_event: 'Source-wide event',
  ki_edge: 'KI edge',
  shared_node: 'Shared node',
  shared_dependency: 'Shared dependency',
  same_source: 'Same source',
};

const formatDecision = ({
  decision,
  getTitle,
}: {
  decision: JoinDecision;
  getTitle: (eventId: string) => string;
}): string => {
  switch (decision.decision) {
    case 'join':
      return `join "${getTitle(decision.candidate.event_id)}", because its relation is accepted`;
    case 'new':
      return 'open a new event, because there is no candidate';
    case 'ask': {
      const { candidates, omitted } = decision;
      const count = candidates.length;
      const subject =
        omitted > 0
          ? `ask the triager about the best ${count} of ${count + omitted} candidates`
          : `ask the triager about ${count} ${count === 1 ? 'candidate' : 'candidates'}`;
      switch (decision.rule) {
        case 'tied_accept':
          return `${subject}, because the best candidate is tied with another`;
        case 'acceptance_off':
          return `${subject}, because deterministic accept is off`;
        case 'uncertain':
          return `${subject}, because no candidate has an accepted relation`;
      }
    }
  }
};

const OUTCOME_BADGE: Record<
  JoinReplayOutcome['kind'],
  { label: string; color: 'success' | 'warning' | 'hollow' }
> = {
  candidate: { label: 'Candidate', color: 'success' },
  over_fan_in: { label: 'Over fan-in cap', color: 'warning' },
  outside_window: { label: 'Outside window', color: 'warning' },
  no_relation: { label: 'No known relation', color: 'hollow' },
  newer: { label: 'Newer signal', color: 'hollow' },
  other_source: { label: 'Other source', color: 'hollow' },
};

/** The outcomes that name a relation. */
const isRelated = (
  outcome: JoinReplayOutcome
): outcome is Extract<
  JoinReplayOutcome,
  { kind: 'candidate' | 'over_fan_in' | 'outside_window' }
> =>
  outcome.kind === 'candidate' ||
  outcome.kind === 'over_fan_in' ||
  outcome.kind === 'outside_window';

const getWhy = ({ outcome }: JoinReplayStandIn): string => {
  switch (outcome.kind) {
    case 'candidate':
      return outcome.reason;
    case 'outside_window':
      return `${RELATION_LABEL[outcome.relation]} applies, but the signals are ${outcome.minutes_apart} minutes apart and its window is ${outcome.window_minutes}.`;
    case 'over_fan_in':
      return `${RELATION_LABEL[outcome.relation]} through ${outcome.via} would apply, but more than ${outcome.max_fan_in} services depend on it (the default cap), so it links nothing.`;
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

/** The settings as the decision line states them; a replay stored without them states none. */
const formatDecisionSettings = (settings?: JoinDecisionSettings): string => {
  if (!settings) {
    return 'With the default settings';
  }
  const accepted = settings.deterministic_accept
    ? settings.accept_relations.map((relation) => RELATION_LABEL[relation].toLowerCase())
    : [];
  return accepted.length === 0
    ? 'With the settings of this replay (no relation joins on its own)'
    : `With the settings of this replay (only ${accepted.join(', ')} joins on its own)`;
};

/**
 * What the decision does with a candidate, by event id: it joins, the triager is shown it, or the
 * triager is shown it and it would have joined with acceptance on.
 */
const getDecisionRoles = (decision?: JoinDecision): Map<string, string> => {
  if (!decision || decision.decision === 'new') {
    return new Map();
  }
  if (decision.decision === 'join') {
    return new Map([[decision.candidate.event_id, 'Joins']]);
  }
  const roles = new Map(decision.candidates.map(({ event_id: id }) => [id, 'Sent to triager']));
  if (decision.rule === 'acceptance_off') {
    roles.set(decision.would_join.event_id, 'Sent to triager, would join');
  }
  return roles;
};

const getColumns = (roles: Map<string, string>): Array<EuiBasicTableColumn<JoinReplayStandIn>> => [
  {
    name: 'Outcome',
    // Fits the longest role badge, "Sent to triager, would join", on one line.
    width: '18em',
    render: ({ outcome, group_hash: groupHash }: JoinReplayStandIn) => {
      const { label, color } = OUTCOME_BADGE[outcome.kind];
      const role = roles.get(groupHash);
      return (
        <EuiFlexGroup direction="column" gutterSize="xs" alignItems="flexStart" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiBadge color={color}>{label}</EuiBadge>
          </EuiFlexItem>
          {role && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="primary" data-test-subj="nightshiftDetectionInspectorCaseJoinsRole">
                {role}
              </EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      );
    },
  },
  {
    name: 'Other signal (standing in as an open event)',
    width: '30%',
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
      isRelated(outcome) ? RELATION_LABEL[outcome.relation] : '-',
  },
  {
    name: 'Via',
    width: '9em',
    render: ({ outcome }: JoinReplayStandIn) => {
      if (!isRelated(outcome)) {
        return '-';
      }
      // The via of a source-wide event is the source id, which the signal line already shows.
      return outcome.relation === 'source_wide_event' ? 'the source' : outcome.via;
    },
  },
  {
    name: 'Minutes apart',
    width: '7em',
    render: ({ outcome }: JoinReplayStandIn) => (isRelated(outcome) ? outcome.minutes_apart : '-'),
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

  const {
    topology,
    stand_ins: standIns,
    debug_decision: decision,
    debug_decision_settings: decisionSettings,
  } = joins;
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
        member. Candidates are what the triager would be shown; the rest are why a signal is not
        one.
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
      {decision && (
        <EuiText size="xs" data-test-subj="nightshiftDetectionInspectorCaseJoinsDecision">
          {formatDecisionSettings(decisionSettings)}, join scoring would{' '}
          {formatDecision({
            decision,
            getTitle: (eventId) =>
              standIns.find(({ group_hash: id }) => id === eventId)?.title ?? eventId,
          })}
          .
        </EuiText>
      )}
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
        columns={getColumns(getDecisionRoles(decision))}
        noItemsMessage="No other breached signal in this replay can stand in as an event."
        compressed
        data-test-subj="nightshiftDetectionInspectorCaseJoinsTable"
      />
    </div>
  );
}
