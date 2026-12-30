/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SIGNIFICANT_EVENT_LIVE_STATUS_OPTIONS,
  type Severity,
  type SignalEntry,
  type SignalVerdict,
  type SignificantEvent,
} from '@kbn/significant-events-schema';
import type { RuleEventsClient } from '../../../lib/significant_events/events/rule_events_client';
import { getSignalCollectedAt } from '../../../lib/significant_events/events/signal_collected_at';
import { createBulkWriteValidationError } from '../bulk_write';
import {
  addsNewDetectionRules,
  confirmedSignals,
  extractRuleUuids,
  extractRuleUuidsFromEvents,
  mergeEpisodeContext,
  mergeSignalsLatestPerRule,
  preserveStableNarrative,
} from './episode_context';
import type {
  BulkResults,
  EventsWriteInput,
  EventsWriteResult,
  LoadedCandidate,
  ResolvedWriteCandidate,
  WriteCandidate,
  WriteOutcome,
} from './types';

const isLiveStatus = (status: SignificantEvent['status'] | undefined): boolean =>
  SIGNIFICANT_EVENT_LIVE_STATUS_OPTIONS.some((live) => live === status);

interface EventFacts extends Pick<
  SignificantEvent,
  'status' | 'severity' | 'signals' | 'confidence'
> {
  candidate: ResolvedWriteCandidate;
  rest: Omit<EventsWriteInput, 'event_id'>;
  episodeContext: ReturnType<typeof mergeEpisodeContext>;
  frozenNarrative: ReturnType<typeof preserveStableNarrative>;
}

/**
 * For a live event, the versions of its current episode (after its last closed version), so a
 * reopened event does not inherit rule history from the episode it closed. A closed event keeps its
 * full history, since it can only be unchanged against what it already stored.
 */
export const episodeHistory = (history: SignificantEvent[]): SignificantEvent[] => {
  const latest = history.at(-1);
  if (!isLiveStatus(latest?.status)) return history;
  const lastClosedIndex = history.map((version) => !isLiveStatus(version.status)).lastIndexOf(true);
  return history.slice(lastClosedIndex + 1);
};

/**
 * Returns true when the latest stored version for this event_id has the same severity and status
 * as the candidate and the candidate introduces no new detection rules — indicating this snapshot
 * would produce a pure-churn duplicate. `severity` is the tier this write would store.
 */
export const shouldSkipAsNoOp = ({
  candidate,
  severity,
}: {
  candidate: ResolvedWriteCandidate;
  severity: Severity;
}): boolean => {
  const { latest, priorDocs } = candidate;
  if (latest === undefined) return false;

  const history = episodeHistory(priorDocs);
  const knownRuleUuids = extractRuleUuidsFromEvents(history);
  const addsRule = addsNewDetectionRules(extractRuleUuids(candidate.input.signals), knownRuleUuids);

  return (
    latest.status === candidate.status &&
    latest.severity === severity &&
    latest.summary === candidate.input.summary &&
    !addsRule &&
    !changesMemberVerdict(history, candidate.input.signals)
  );
};

/**
 * True when a submitted detection signal carries a different verdict than the latest one stored
 * for its rule (across the event's versions). A member turning healthy, or breaching again, is
 * evidence the status derives from, so it must be stored even when status and severity do not move.
 */
const changesMemberVerdict = (
  priorDocs: SignificantEvent[],
  submitted: SignalEntry[] | undefined
): boolean => {
  const stored = new Map(
    mergeSignalsLatestPerRule(priorDocs, [], '').flatMap((signal) =>
      signal.type === 'detection' && signal.metadata?.rule_uuid
        ? [[signal.metadata.rule_uuid, signal.verdict] as const]
        : []
    )
  );
  return (submitted ?? []).some(
    (signal) =>
      signal.type === 'detection' &&
      signal.metadata?.rule_uuid !== undefined &&
      stored.get(signal.metadata.rule_uuid) !== signal.verdict
  );
};

const ruleOf = (signal: SignalEntry): string | undefined => signal.metadata?.rule_uuid;

/** Does this write confirm a rule the stored event did not hold as confirmed? */
const escalatesStoredVerdict = ({
  submitted,
  latest,
}: {
  submitted: SignificantEvent['signals'];
  latest: SignificantEvent | undefined;
}): boolean => {
  const stored = new Map((latest?.signals ?? []).map((signal) => [ruleOf(signal), signal.verdict]));
  return (submitted ?? []).some(
    (signal) => signal.verdict === 'confirms' && stored.get(ruleOf(signal)) !== 'confirms'
  );
};

/** A confirming signal, or an off-topic row with its own observed error: both are rated on what they show. */
export const hasEventWorthySignal = (
  signals: ReadonlyArray<{ verdict: SignalVerdict }> | undefined
): boolean =>
  (signals ?? []).some(({ verdict }) => verdict === 'confirms' || verdict === 'off_topic');

/**
 * Recovery and closure keep the incident's stored severity. Other writes use the agent's tier
 * when supported by signals; a signal-less chat create keeps its explicit tier or defaults to low.
 */
const decideSeverity = ({
  proposed,
  storedSeverity,
  status,
  signals,
}: {
  proposed: Severity | undefined;
  storedSeverity: Severity | undefined;
  status: SignificantEvent['status'];
  signals: SignificantEvent['signals'];
}): Severity => {
  if (storedSeverity !== undefined && (status === 'recovering' || status === 'inactive')) {
    return storedSeverity;
  }
  if ((signals ?? []).length === 0) {
    return proposed ?? 'low';
  }
  if (!hasEventWorthySignal(signals)) {
    return 'low';
  }
  if (proposed === undefined) {
    throw createBulkWriteValidationError(
      'events_write: an event with signals needs a proposed severity.'
    );
  }
  return proposed;
};

/** Attaches each continuation's stored lineage to its candidate, so later stages never look it up. */
export const loadHistory = async ({
  eventSearchClient,
  candidates,
}: {
  eventSearchClient: RuleEventsClient;
  candidates: WriteCandidate[];
}): Promise<LoadedCandidate[]> =>
  Promise.all(
    candidates.map(async (candidate): Promise<LoadedCandidate> => {
      if (candidate.input.event_id === undefined) {
        return { ...candidate, latest: undefined, priorDocs: [] };
      }
      const { hits } = await eventSearchClient.findByEventId(candidate.eventId);
      return { ...candidate, latest: hits.at(-1), priorDocs: hits };
    })
  );

/**
 * Merges this candidate's signals and topology with its prior versions (continuation only), then
 * preserves the stored severity during recovery and closure — the facts shared by
 * the no-op check and the final document, derived once per candidate so the two cannot disagree.
 */
export const computeEventFacts = ({
  candidate,
  timestamp,
  resolvedSeverity,
}: {
  candidate: ResolvedWriteCandidate;
  timestamp: string;
  /** The severity the event should have, which wins over the agent's and the status. */
  resolvedSeverity?: Severity;
}): EventFacts => {
  const { event_id: _explicitId, ...rest } = candidate.input;
  const { latest, priorDocs } = candidate;
  const isContinuation = candidate.input.event_id !== undefined;
  const currentEpisode = episodeHistory(priorDocs);

  // A closed series that reopens starts a new episode: its stored signals belong to the closed one.
  const reopens = isContinuation && !isLiveStatus(latest?.status) && isLiveStatus(candidate.status);
  const signals = (
    isContinuation && !reopens
      ? mergeSignalsLatestPerRule(currentEpisode, candidate.input.signals ?? [], timestamp)
      : (candidate.input.signals ?? [])
  ).map((signal) => {
    const collectedAt = getSignalCollectedAt(signal);
    return collectedAt === signal.collected_at ? signal : { ...signal, collected_at: collectedAt };
  });

  const episodeContext =
    isContinuation && !reopens
      ? mergeEpisodeContext(currentEpisode, rest, timestamp)
      : {
          sourceIds: rest.source_ids,
          causalFeatures: rest.causal_features ?? [],
          blastRadius: rest.blast_radius ?? [],
        };

  const { status } = candidate;

  const severity =
    resolvedSeverity ??
    decideSeverity({
      proposed: candidate.input.severity,
      storedSeverity: latest?.severity,
      status,
      signals,
    });

  // A continuation keeps its title and hypothesis unless this write confirms a rule the episode
  // has not already stored. A new refuting rule does not count, so its narrative cannot replace them.
  // A rule that now confirms what the event stored as unconfirmed leaves the submitted narrative free to say so.
  const frozenNarrative =
    isContinuation &&
    !reopens &&
    !escalatesStoredVerdict({ submitted: candidate.input.signals, latest })
      ? preserveStableNarrative(
          extractRuleUuids(confirmedSignals(candidate.input.signals)),
          latest,
          extractRuleUuidsFromEvents(currentEpisode)
        )
      : undefined;

  // A continuation that brings no new confirming evidence keeps its score: nothing new supports a
  // different one. A new event, a reopen or a write with a confirming signal is rated afresh.
  const keepsStoredConfidence =
    isContinuation &&
    !reopens &&
    latest?.confidence !== undefined &&
    !(candidate.input.signals ?? []).some(({ verdict }) => verdict === 'confirms');

  return {
    candidate,
    rest,
    signals,
    episodeContext,
    status,
    severity,
    frozenNarrative,
    confidence: keepsStoredConfidence && latest ? latest.confidence : rest.confidence,
  };
};

/** Assembles the final document from facts computeEventFacts already derived for this candidate. */
export const buildPendingWrite = ({
  facts,
  timestamp,
}: {
  facts: EventFacts;
  timestamp: string;
}) => {
  const {
    candidate,
    rest,
    signals,
    episodeContext,
    status,
    severity,
    frozenNarrative,
    confidence,
  } = facts;

  return {
    candidate,
    status,
    narrativePreserved: frozenNarrative?.narrativePreserved,
    severity,
    document: {
      ...rest,
      ...(frozenNarrative
        ? {
            title: frozenNarrative.title,
            ...(frozenNarrative.symptom_hypothesis !== undefined && {
              symptom_hypothesis: frozenNarrative.symptom_hypothesis,
            }),
          }
        : {}),
      '@timestamp': timestamp,
      event_id: candidate.eventId,
      signals,
      source_ids: episodeContext.sourceIds,
      causal_features: episodeContext.causalFeatures,
      blast_radius: episodeContext.blastRadius,
      severity,
      status,
      confidence,
    },
  };
};

/** Writes `error ? bulk_error (or superseded) : written` into `results` for each pending write, by index. */
export const applyWriteOutcomes = ({
  pendingWrites,
  outcomes,
  results,
}: {
  pendingWrites: Array<ReturnType<typeof buildPendingWrite>>;
  outcomes: WriteOutcome[];
  results: BulkResults;
}): void => {
  pendingWrites.forEach(({ candidate, status, narrativePreserved, severity }, responseIndex) => {
    const outcome = outcomes[responseIndex];
    if (outcome.error) {
      results[candidate.index] = {
        index: candidate.index,
        event_id: candidate.eventId,
        ...('reopensSeries' in candidate && candidate.reopensSeries
          ? { existing_event_id: candidate.eventId }
          : {}),
        status,
        written: false,
        reason: outcome.error.type === 'superseded_write' ? 'superseded' : 'bulk_error',
        error: outcome.error,
      };
      return;
    }
    const result: EventsWriteResult = {
      index: candidate.index,
      event_id: candidate.eventId,
      status,
      written: true,
      severity,
      ...(narrativePreserved ? { narrative_preserved: true } : {}),
      ...(outcome.created ? { created: true, group_hash: outcome.groupHash } : { created: false }),
    };
    results[candidate.index] = result;
  });
};
