/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Keeps its own events set for one replay call, apart from the engine's, so nightshift-evals'
// triager detector can run the triager on a body of signals or detections.

import type { Logger } from '@kbn/core/server';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { DetectionSignal } from '../../../common/detection_signal';
import type {
  TriagerAnswer,
  TriagerModelUsage,
  TriagerSeverity,
} from '../../../common/detection_triager_answer';
import {
  TRIAGER_SEVERITIES,
  TRIAGER_SEVERITY_FLOOR,
} from '../../../common/detection_triager_answer';
import type { JoinCandidate, JoinDependencies, JoinEvent } from '../../../common/join_candidates';
import type {
  TriageReplay,
  TriageReplayAffected,
  TriageReplayCounts,
  TriageReplayDecision,
  TriageReplayEvent,
  TriageReplayGaps,
  TriageReplayRunner,
  TriageReplayUnscored,
} from '../../../common/triage_replay';
import type { DetectionTriagerRunner } from '../../agents/detection_triager/detection_triager_runner';
import { getErrorMessage } from '../errors/get_error_message';
import { buildCase } from '../judge_case/build_case';
import type { EvidenceReader } from '../judge_case/evidence_reader';
import type {
  BuiltCase,
  CaseCandidate,
  CaseEvent,
  CaseMember,
} from '../judge_case/judge_case_types';
import { JOIN_DECISION_SETTINGS } from './joins/constants';
import { decideJoin } from './joins/decide_join';
import { readJoinDependencies } from './joins/read_join_dependencies';
import { resolveNodes } from './joins/resolve_nodes';
import type { NodesByGroup } from './joins/resolve_nodes';
import { scoreJoinCandidates } from './joins/score_join_candidates';
import { toJoinMember, toJoinSignal } from './joins/to_join_inputs';

/** An event as the replay holds it: the signals that joined it, oldest first. */
interface WorkingEvent {
  id: string;
  /** The opener's bucket end, kept as it was: a series that continues the event must not restart its age. */
  createdAt: number;
  title: string;
  summary: string;
  severity: TriagerSeverity;
  /** The newest answer's hypothesis, which a later join case shows the triager. */
  symptomHypothesis?: string;
  /** The newest answer's confidence, when it gave one. */
  confidence?: number;
  /** What the answers named in `impact.affected`, by name. */
  affected: Map<string, TriageReplayAffected>;
  signals: DetectionSignal[];
  unscored?: string;
}

const mostSevere = (current: TriagerSeverity, next: TriagerSeverity): TriagerSeverity =>
  TRIAGER_SEVERITIES.indexOf(next) > TRIAGER_SEVERITIES.indexOf(current) ? next : current;

/** Strongest first: a name an answer blamed stays blamed when a later answer only lists it. */
const ROLE_STRENGTH: ReadonlyArray<TriageReplayAffected['role']> = [
  'unknown',
  'affected',
  'origin',
];

/** Adds an answer's `impact.affected` to an event's, keeping each name's strongest role. */
const mergeAffected = (event: WorkingEvent, answer: TriagerAnswer) => {
  for (const { name, kind, role, in_topology: inTopology } of answer.impact?.affected ?? []) {
    const known = event.affected.get(name);
    if (known && ROLE_STRENGTH.indexOf(known.role) >= ROLE_STRENGTH.indexOf(role)) continue;
    event.affected.set(name, {
      name,
      kind,
      role,
      ...(inTopology === undefined ? {} : { in_topology: inTopology }),
    });
  }
};

const getDetectionId = ({ data }: DetectionSignal): string | undefined => {
  const { detection_id: detectionId } = data.details;
  return typeof detectionId === 'string' ? detectionId : undefined;
};

const getKiId = ({ data }: DetectionSignal): string | undefined => {
  const { ki_id: kiId } = data.details;
  return typeof kiId === 'string' ? kiId : undefined;
};

const toJoinEvent = (event: WorkingEvent, nodes: NodesByGroup): JoinEvent => ({
  event_id: event.id,
  created_at: event.createdAt,
  members: event.signals.map((member) => toJoinMember(member, nodes)),
});

const toCaseMember = (signal: DetectionSignal): CaseMember => {
  const { title, evidence_esql: evidenceEsql, source_id: sourceId, entity } = signal.data;
  const { strategy, unit, importance } = signal.data;
  const kiId = getKiId(signal);
  return {
    group_hash: signal.group_hash,
    title,
    evidence_esql: evidenceEsql,
    source_id: sourceId ?? '',
    entity,
    strategy,
    unit,
    importance,
    ...(kiId ? { ki_id: kiId } : {}),
  };
};

const toCaseEvent = (event: WorkingEvent): CaseEvent => ({
  id: event.id,
  title: event.title,
  summary: event.summary,
  status: 'active',
  severity: event.severity,
  ...(event.symptomHypothesis === undefined ? {} : { symptom_hypothesis: event.symptomHypothesis }),
  // Newest first: the case reads the newest members of an event.
  members: [...event.signals].reverse().map(toCaseMember),
});

const toReplayEvent = (event: WorkingEvent): TriageReplayEvent => ({
  event_id: event.id,
  title: event.title,
  summary: event.summary,
  severity: event.severity,
  ...(event.confidence === undefined ? {} : { confidence: event.confidence }),
  affected: [...event.affected.values()],
  members: event.signals.map((signal) => {
    const detectionId = getDetectionId(signal);
    return {
      group_hash: signal.group_hash,
      title: signal.data.title,
      ...(detectionId ? { detection_id: detectionId } : {}),
    };
  }),
  ...(event.unscored ? { unscored: event.unscored } : {}),
});

/**
 * Runs breached signals through the engine's triage steps, in the order given, and returns the
 * events they end in. Per signal: a series an event already holds continues it; otherwise join
 * scoring and `decideJoin` pick the candidates and the triager, called through `runner`, answers.
 * The first signal to open an event names it by its series, so a later signal can join it. Reads
 * only: nothing is stored, and an `invalid` or `failed` answer is counted `unscored`, never scored.
 */
export const replayTriage = async ({
  signals,
  runner,
  runnerKind,
  reader,
  dependencyMap,
  deterministicAccept = false,
  logger,
  abortSignal,
}: {
  signals: DetectionSignal[];
  runner: DetectionTriagerRunner;
  /** What `runner` is, echoed in the result so a stub's events are never mistaken for a model's. */
  runnerKind: TriageReplayRunner;
  reader: EvidenceReader;
  /** Memoized by the caller: a node shared by signals is looked up once. */
  dependencyMap: IDependencyMap;
  deterministicAccept?: boolean;
  logger: Logger;
  abortSignal?: AbortSignal;
}): Promise<TriageReplay> => {
  const counts: TriageReplayCounts = {
    signals: signals.length,
    skipped: 0,
    continued: 0,
    runner_calls: 0,
    joined: 0,
    joined_deterministically: 0,
    refuted: 0,
    unscored: 0,
    events: 0,
  };
  const usage: TriagerModelUsage = {
    llm_calls: 0,
    input_tokens: 0,
    output_tokens: 0,
    cached_input_tokens: 0,
  };
  const gaps: TriageReplayGaps = { joined_without_topology: [], not_in_topology: [] };
  const unscored: TriageReplayUnscored[] = [];
  const decisions: TriageReplayDecision[] = [];
  const events: WorkingEvent[] = [];
  const eventOfSeries = new Map<string, WorkingEvent>();
  const decisionSettings = { ...JOIN_DECISION_SETTINGS, deterministic_accept: deterministicAccept };
  const nodes = await resolveNodes({ signals, dependencyMap, logger });

  const addMember = (event: WorkingEvent, signal: DetectionSignal) => {
    event.signals.push(signal);
    eventOfSeries.set(signal.group_hash, event);
  };
  const openEvent = (
    signal: DetectionSignal,
    content: Pick<
      WorkingEvent,
      'title' | 'summary' | 'severity' | 'symptomHypothesis' | 'unscored'
    >,
    answer?: TriagerAnswer
  ) => {
    const event: WorkingEvent = {
      id: signal.group_hash,
      createdAt: signal.data.bucket_end,
      signals: [],
      affected: new Map(),
      ...content,
      ...(answer?.confidence === undefined ? {} : { confidence: answer.confidence }),
    };
    if (answer) mergeAffected(event, answer);
    events.push(event);
    addMember(event, signal);
  };
  const reportJoin = ({
    signal,
    event,
    candidate,
  }: {
    signal: DetectionSignal;
    event: WorkingEvent;
    candidate: JoinCandidate | undefined;
  }) => {
    if (candidate?.relation !== 'same_source') return;
    gaps.joined_without_topology.push({
      group_hash: signal.group_hash,
      title: signal.data.title,
      event_id: event.id,
      via: candidate.via,
    });
  };
  const markUnscored = ({
    signal,
    status,
    reason,
  }: Pick<TriageReplayUnscored, 'status' | 'reason'> & { signal: DetectionSignal }) => {
    counts.unscored += 1;
    unscored.push({
      group_hash: signal.group_hash,
      title: signal.data.title,
      status,
      reason,
    });
    // It still has to be somewhere for the signals after it: its own event, at the floor.
    openEvent(signal, {
      title: signal.data.title,
      summary: signal.data.description,
      severity: TRIAGER_SEVERITY_FLOOR,
      unscored: reason,
    });
  };

  for (const signal of signals) {
    // The caller is gone: stop, rather than record an unscored event for every signal left.
    if (abortSignal?.aborted) break;
    if (signal.status !== 'breached') {
      counts.skipped += 1;
      continue;
    }
    const held = eventOfSeries.get(signal.group_hash);
    if (held) {
      held.signals = held.signals.map((member) =>
        member.group_hash === signal.group_hash ? signal : member
      );
      counts.continued += 1;
      continue;
    }

    const sourceId = signal.data.source_id ?? '';
    const joinSignal = toJoinSignal(signal, nodes);
    const openEvents = sourceId ? events.map((event) => toJoinEvent(event, nodes)) : [];
    let dependencies: JoinDependencies | undefined;
    try {
      dependencies = sourceId
        ? await readJoinDependencies({ map: dependencyMap, signal: joinSignal, openEvents })
        : undefined;
    } catch (error) {
      logger.warn(
        `Could not read the dependencies for the joins of "${signal.data.title}": ${getErrorMessage(error)}`
      );
    }
    const scoring = scoreJoinCandidates({ signal: joinSignal, openEvents, dependencies });
    if (scoring.topology.status === 'read' && scoring.topology.in_topology === false) {
      gaps.not_in_topology.push({
        group_hash: signal.group_hash,
        title: signal.data.title,
        source_id: sourceId,
      });
    }
    const decision = decideJoin({ candidates: scoring.candidates, settings: decisionSettings });
    const eventById = new Map(events.map((event) => [event.id, event]));

    if (decision.decision === 'join') {
      const event = eventById.get(decision.candidate.event_id);
      if (event) {
        addMember(event, signal);
        counts.joined_deterministically += 1;
        reportJoin({ signal, event, candidate: decision.candidate });
        continue;
      }
    }

    let built: BuiltCase;
    try {
      if (decision.decision === 'ask') {
        const candidates = decision.candidates.flatMap(
          ({ event_id: eventId, ...candidate }): CaseCandidate[] => {
            const event = eventById.get(eventId);
            return event ? [{ ...candidate, event: toCaseEvent(event) }] : [];
          }
        );
        built = await buildCase({
          kind: 'join',
          signal,
          reader,
          candidates,
          omittedCandidates: decision.omitted,
        });
      } else {
        built = await buildCase({ kind: 'new_event', signal, reader });
      }
    } catch (error) {
      markUnscored({ signal, status: 'case_failed', reason: getErrorMessage(error) });
      continue;
    }

    counts.runner_calls += 1;
    const outcome = await runner({ judgeCase: built.case, sourceId, signal: abortSignal });
    if (outcome.usage) {
      usage.llm_calls += outcome.usage.llm_calls;
      usage.input_tokens += outcome.usage.input_tokens;
      usage.output_tokens += outcome.usage.output_tokens;
      usage.cached_input_tokens += outcome.usage.cached_input_tokens;
    }
    const answered =
      outcome.status === 'answered' || outcome.status === 'refuted' ? outcome.answer : undefined;
    decisions.push({
      group_hash: signal.group_hash,
      title: signal.data.title,
      kind: built.case.kind === 'join' ? 'join' : 'new_event',
      candidates: (built.case.candidates ?? []).map(({ event, relation, via }) => ({
        event_id: event.id,
        relation,
        via,
      })),
      status: outcome.status,
      join_event_id: answered?.join_event_id,
      join_reason: answered?.join_reason,
      severity: answered?.severity,
      severity_reason: answered?.severity_reason,
      verdicts: answered?.verdicts.map(({ evidence_id: evidenceId, verdict, note }) => ({
        evidence_id: evidenceId,
        verdict,
        note,
      })),
      reason: 'reason' in outcome ? outcome.reason : undefined,
    });
    if (outcome.status === 'invalid' || outcome.status === 'failed') {
      markUnscored({ signal, status: outcome.status, reason: outcome.reason });
      continue;
    }
    if (outcome.status === 'refuted') {
      counts.refuted += 1;
      continue;
    }

    const { answer } = outcome;
    const joined = answer.join_event_id ? eventById.get(answer.join_event_id) : undefined;
    if (!joined) {
      openEvent(
        signal,
        {
          title: answer.title,
          summary: answer.summary,
          severity: answer.severity,
          symptomHypothesis: answer.symptom_hypothesis,
        },
        answer
      );
      continue;
    }
    addMember(joined, signal);
    // Like the title, confidence is the newest answer's; what the answers named adds up.
    joined.confidence = answer.confidence ?? joined.confidence;
    mergeAffected(joined, answer);
    // The newest answer names the event; its severity only raises it, so one late weaker answer cannot hide the incident.
    joined.title = answer.title;
    joined.summary = answer.summary;
    // The hypothesis is optional: an answer without one keeps the event's, which later join cases start from.
    joined.symptomHypothesis = answer.symptom_hypothesis ?? joined.symptomHypothesis;
    joined.severity = mostSevere(joined.severity, answer.severity);
    counts.joined += 1;
    reportJoin({
      signal,
      event: joined,
      candidate: scoring.candidates.find(({ event_id: id }) => id === joined.id),
    });
  }

  counts.events = events.length;
  return {
    runner: runnerKind,
    events: events.map(toReplayEvent),
    unscored,
    decisions,
    counts,
    usage,
    gaps,
    reader: reader.stats(),
  };
};
