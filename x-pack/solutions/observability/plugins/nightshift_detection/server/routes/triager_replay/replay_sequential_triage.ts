/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { TriagerResult } from '../../../common/detection_triage';
import type { SignalTriage } from '../../../common/signal_triage';
import type { SequentialTriageReplayResponse } from '../../../common/triager_replay';
import { MINUTE_MS } from '../../../common/time';
import { memoizeDependencyMap } from '../../lib/dependency_map/memoize_dependency_map';
import { DependencyMap } from '../../lib/dependency_map/tokens';
import type { AccountScopeContainer } from '../../lib/engine/account_scope';
import { DetectionEngineSystemClient } from '../../lib/engine/tokens';
import { getErrorMessage } from '../../lib/errors/get_error_message';
import type { CaseEvent, CaseMember } from '../../lib/triager_case/triager_case_types';
import { DetectionSignalStore } from '../../lib/signals/signal_store';
import { StrategyCatalog } from '../../lib/strategies/strategy_catalog';
import { decideSignalTriage } from '../../lib/triage/decide_signal_triage';
import { readJoinDependencies } from '../../lib/triage/joins/read_join_dependencies';
import { resolveNodes } from '../../lib/triage/joins/resolve_nodes';
import { toJoinMember, toJoinSignal } from '../../lib/triage/joins/to_join_inputs';
import { createSignalTriageResolver } from '../../lib/triage/resolve_signal_triage';
import type { RunTriagerDeps } from '../../lib/triage/triager/run_triager';
import { readBaselineInputs } from '../../lib/triage/baseline/read_baseline_inputs';

interface ReplayMember {
  signal: DetectionSignal;
  peakValue: number;
  firstSeen: number;
}

interface ReplayEvent {
  id: string;
  title: string;
  summary: string;
  createdAt: number;
  lastSeen: number;
  members: Map<string, ReplayMember>;
}

const toCaseMember = ({ signal: { group_hash: groupHash, data } }: ReplayMember): CaseMember => ({
  group_hash: groupHash,
  title: data.title,
  evidence_esql: data.evidence_esql,
  entity: data.entity,
  strategy: data.strategy,
  source_id: data.source_id ?? '',
  unit: data.unit,
  importance: data.importance,
  measure: { value: data.value, unit: data.unit },
  window: {
    from: new Date(data.bucket_start).toISOString(),
    to: new Date(data.bucket_end).toISOString(),
  },
});

const toCaseEvent = ({ id, title, summary, members }: ReplayEvent): CaseEvent => ({
  id,
  title,
  summary,
  status: 'active',
  members: Array.from(members.values(), toCaseMember),
});

function applyOutcome({
  workingSet,
  signal,
  triage,
  triagerResult,
}: {
  workingSet: Map<string, ReplayEvent>;
  signal: DetectionSignal;
  triage?: SignalTriage;
  triagerResult?: TriagerResult;
}): void {
  if (!triage?.event_id) return;

  const { event_id: eventId, outcome } = triage;
  const { data, group_hash: groupHash } = signal;
  const { answer, template } = triagerResult ?? {};
  if (outcome === 'new_event') {
    const narrative = answer ?? template;
    workingSet.set(eventId, {
      id: eventId,
      title: narrative?.title ?? data.title,
      summary: narrative?.summary ?? data.description,
      createdAt: data.bucket_start,
      lastSeen: data.bucket_end,
      members: new Map(),
    });
  }

  const event = workingSet.get(eventId);
  if (!event) return;

  if ((outcome === 'joined' || outcome === 'supporting') && answer) {
    event.title = answer.title;
    event.summary = answer.summary;
  }
  event.lastSeen = Math.max(event.lastSeen, data.bucket_end);
  const current = event.members.get(groupHash);
  const newest = !current || data.bucket_end >= current.signal.data.bucket_end;
  event.members.set(groupHash, {
    signal: newest ? signal : current.signal,
    firstSeen: Math.min(current?.firstSeen ?? data.bucket_start, data.bucket_start),
    peakValue: Math.max(current?.peakValue ?? data.value ?? 0, data.value ?? 0),
  });
}

/** Evaluates stored signals against an initially empty working set for the debug page. */
export async function replaySequentialTriage({
  signals,
  spaceId,
  scope,
  deps,
  abortSignal,
  stopped,
  logger,
}: {
  signals: DetectionSignal[];
  spaceId: string;
  scope: AccountScopeContainer;
  deps: RunTriagerDeps;
  abortSignal: AbortSignal;
  stopped: Promise<undefined>;
  logger: Logger;
}): Promise<Pick<SequentialTriageReplayResponse, 'signals' | 'events'>> {
  if (abortSignal.aborted) return { signals: [], events: [] };

  const dependencyMap = memoizeDependencyMap(scope.get(DependencyMap));
  const store = scope.get(DetectionSignalStore);
  const catalog = scope.get(StrategyCatalog);
  const nodes = await Promise.race([stopped, resolveNodes({ signals, dependencyMap, logger })]);
  if (!nodes || abortSignal.aborted) {
    return { signals: [], events: [] };
  }
  const resolve = createSignalTriageResolver(spaceId, deps);
  const workingSet = new Map<string, ReplayEvent>();
  const opensByStrategy = new Map<string, number>();
  const results: SequentialTriageReplayResponse['signals'] = [];
  const minute = (signal: DetectionSignal): number =>
    Math.floor(signal.data.bucket_start / MINUTE_MS);
  const ordered = [...signals].sort(
    (a, b) =>
      minute(a) - minute(b) ||
      b.data.importance - a.data.importance ||
      a.data.bucket_start - b.data.bucket_start ||
      a.group_hash.localeCompare(b.group_hash)
  );

  // Each case uses the working set after applying the previous signal's outcome.
  for (const signal of ordered) {
    if (abortSignal.aborted) break;
    const { data, group_hash: groupHash } = signal;
    const caseId = groupHash;
    const events = Array.from(workingSet.values());
    const openEvents = events.map(({ id, createdAt, members }) => ({
      event_id: id,
      created_at: createdAt,
      members: Array.from(members.values(), (member) => toJoinMember(member.signal, nodes)),
    }));
    let baseline: Awaited<ReturnType<typeof readBaselineInputs>> | undefined;
    try {
      baseline =
        signal.status === 'breached' && data.compare_with_normal
          ? await Promise.race([
              stopped,
              readBaselineInputs({
                signal,
                store,
                spaceId,
                esClient: scope.get(DetectionEngineSystemClient),
                abortSignal,
              }),
            ])
          : { history: [], evaluatedMinutes: [] };
    } catch (error) {
      if (abortSignal.aborted) break;
      logger.debug(`Could not read the replay baseline for [${caseId}]: ${getErrorMessage(error)}`);
      results.push({
        caseId,
        title: data.title,
        bucketStart: data.bucket_start,
        decision: 'error',
        error: 'baseline_read_failed',
      });
      continue;
    }
    if (!baseline || abortSignal.aborted) break;
    const dependencies =
      signal.status === 'breached'
        ? await Promise.race([
            stopped,
            readJoinDependencies({
              map: dependencyMap,
              signal: toJoinSignal(signal, nodes),
              openEvents,
            }),
          ])
        : undefined;
    if (abortSignal.aborted) break;
    const decision = decideSignalTriage({
      signal,
      baseline: {
        ...baseline,
        excludeWindows: events.flatMap(({ members }) => {
          const member = members.get(groupHash);
          return member ? [{ from: member.firstSeen }] : [];
        }),
      },
      events: events.map(({ id, createdAt, members }) => ({
        event_id: id,
        created_at: createdAt,
        status: 'active',
        members: Array.from(members.values(), (member) => ({
          group_hash: member.signal.group_hash,
          last_seen: member.signal.data.bucket_end,
          value: member.signal.data.value ?? 0,
          peak_value: member.peakValue,
        })),
      })),
      nodes,
      openEvents,
      dependencies,
    });
    const result = await Promise.race([
      stopped,
      resolve({
        signal,
        decision,
        caseId,
        timeoutPolicy: 'agent',
        events: new Map(
          events
            .toSorted((left, right) => right.lastSeen - left.lastSeen)
            .map((event) => [event.id, toCaseEvent(event)])
        ),
        reserveNewEvent: () => {
          if (abortSignal.aborted) return undefined;
          const opened = opensByStrategy.get(data.strategy) ?? 0;
          const cap = catalog.get(data.strategy)?.descriptor.daily_new_event_cap ?? signals.length;
          if (opened >= cap) return undefined;
          opensByStrategy.set(data.strategy, opened + 1);
          return `dry-run-event-${workingSet.size + 1}`;
        },
      }),
    ]);
    if (!result || abortSignal.aborted) break;
    const triage = result.kind === 'complete' ? result.triage : undefined;
    applyOutcome({ workingSet, signal, triage, triagerResult: result.triagerResult });
    results.push({
      caseId,
      title: data.title,
      bucketStart: data.bucket_start,
      comparison: result.baseline.comparison,
      decision: decision.kind,
      triage,
      skipReason: result.kind === 'skip' ? result.reason : undefined,
      triagerResult: result.triagerResult,
    });
  }

  return {
    signals: results,
    events: Array.from(workingSet.values(), ({ id, title, members }) => ({
      id,
      title,
      members: Array.from(members.values(), ({ signal }) => signal.data.title),
    })),
  };
}
