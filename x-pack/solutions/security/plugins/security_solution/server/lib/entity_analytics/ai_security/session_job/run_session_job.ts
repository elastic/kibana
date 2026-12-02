/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { getSessionsWindow } from '../../../../../common/entity_analytics/ai_security/activity/build_agent_sessions';
import type { AgentIdentity } from '../../../../../common/entity_analytics/ai_security/activity/types';
import { getVendorAdapter } from '../../../../../common/entity_analytics/ai_security/sessions/adapters';
import {
  computeInstallSessions,
  computeTelemetrySessions,
} from '../../../../../common/entity_analytics/ai_security/sessions/compute_sessions';
import {
  getSessionId,
  type AiAgentSessionSummary,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { readOwnProcessEvents } from './read_process_events';
import {
  readActiveHosts,
  readDescendantStarts,
  readEndTimes,
  readHostNames,
  readInstalls,
  readSideEffects,
  readTelemetryEvents,
  readTelemetrySessionIds,
} from './read_session_inputs';
import {
  ensureSessionIndex,
  pruneSessions,
  readStoredSessionHosts,
  writeSessions,
} from './session_index';

const LOG_PREFIX = '[ai_agent_session]';
/** A late event can still land in a session this long after the last run. */
const OVERLAP_MS = 5 * 60_000;

export interface SessionJobResult {
  /** When this run began, in milliseconds. The next run reads from here, less a short overlap. */
  readonly lastRunAt: number;
  /** What the run read and wrote, for the log and the run route. */
  readonly stats: {
    readonly took: number;
    readonly telemetrySessionIds: number;
    readonly installs: number;
    readonly defendSessions: number;
    readonly telemetryOnlySessions: number;
    readonly written: number;
    readonly failed: number;
    readonly fullRead: boolean;
    /** Milliseconds spent reading Defend's file and network events, which the reach counts need. */
    readonly sideEffectsTook: number;
  };
  /** The summaries the run worked out. Only a dry run returns them, since a normal run has written them. */
  readonly summaries?: readonly AiAgentSessionSummary[];
}

/**
 * One summary per session of an AI agent, in an index per space. A run finds the sessions with an
 * event since the last run, in Defend and in the vendor's telemetry, reads those sessions whole and
 * writes each summary over the last. It reads source events only, never an Entity Store index, so it
 * runs in a space whether or not the store is installed there. The caller decides whether the space's
 * advanced setting has it on.
 */
export const runAiAgentSessionJob = async ({
  esClient,
  namespace,
  logger,
  signal,
  lastRunAt,
  dryRun = false,
}: {
  esClient: ElasticsearchClient;
  namespace: string;
  logger: Logger;
  signal: AbortSignal;
  /** When the last complete run for this space began, in milliseconds. */
  lastRunAt?: number;
  /** Reads and works out the summaries from the whole window, and writes nothing, not even the index. */
  dryRun?: boolean;
}): Promise<SessionJobResult | undefined> => {
  const runStartedAt = Date.now();
  const window = getSessionsWindow(runStartedAt);
  // A new or emptied index has to be filled from the whole window, whatever the last run says.
  const created = dryRun ? false : await ensureSessionIndex(esClient, namespace);
  const since =
    lastRunAt && !created ? new Date(lastRunAt - OVERLAP_MS).toISOString() : window.from;

  // Telemetry first: a session it saw since the last run may have a stored Defend side on a host that
  // was quiet, and that host's launch has to be read again so the summary stays whole.
  const telemetryIds = await readTelemetrySessionIds(esClient, namespace, since, signal);
  const storedHosts = await readStoredSessionHosts(esClient, namespace, telemetryIds);
  const activeHosts = [
    ...(await readActiveHosts(esClient, namespace, since, signal)),
    ...storedHosts,
  ];
  const hosts = [
    ...new Map(activeHosts.map((host) => [`${host.agentName}@${host.hostId}`, host])).values(),
  ];
  const installs = (await readInstalls(esClient, namespace, hosts, window, signal)).filter(
    ({ agentName }) => getVendorAdapter(agentName)
  );

  const { eventsByAgent, failedAgents, error } = await readOwnProcessEvents({
    esClient,
    namespace,
    agents: installs,
    window,
    signal,
  });
  if (failedAgents > 0)
    logger.error(`${LOG_PREFIX} Couldn't read ${failedAgents} installs: ${error}`);
  const hostNames = await readHostNames(
    esClient,
    namespace,
    [...new Set(installs.map(({ hostId }) => hostId))],
    signal
  );

  // Time spent on the reach reads, summed over the installs, which run side by side.
  let sideEffectsTook = 0;
  const timed = async <T>(read: () => Promise<T>): Promise<T> => {
    const started = Date.now();
    try {
      return await read();
    } finally {
      sideEffectsTook += Date.now() - started;
    }
  };

  // Pass one finds each launch's session ID, so the telemetry of every session to write is read once.
  const compute = async (
    install: AgentIdentity,
    telemetry: Map<string, never[]> | Awaited<ReturnType<typeof readTelemetryEvents>>,
    withReach: boolean
  ): Promise<AiAgentSessionSummary[]> => {
    const adapter = getVendorAdapter(install.agentName);
    const ownEvents = eventsByAgent.get(install.entityId);
    if (!adapter || !ownEvents || ownEvents.length === 0) return [];
    const [endTimes, descendantEvents, sideEffects] = await Promise.all([
      readEndTimes(esClient, namespace, install, window.from, signal),
      readDescendantStarts(esClient, namespace, install, window, signal),
      // The files and destinations are only counted for the summaries that are written.
      withReach
        ? timed(() => readSideEffects(esClient, namespace, install, window, signal))
        : undefined,
    ]);
    return computeInstallSessions({
      adapter,
      window,
      now: runStartedAt,
      ownEvents,
      endTimes,
      descendantEvents,
      telemetry,
      host: { id: install.hostId, name: hostNames.get(install.hostId) },
      userName: install.userName,
      sideEffects,
    });
  };

  const firstPass = (
    await Promise.all(installs.map((install) => compute(install, new Map(), false)))
  ).flat();
  const sessionIds = [
    ...new Set([...telemetryIds, ...firstPass.flatMap((doc) => getSessionId(doc) ?? [])]),
  ];
  const telemetry = await readTelemetryEvents(esClient, namespace, sessionIds, signal);
  const defendDocs = (
    await Promise.all(installs.map((install) => compute(install, telemetry, true)))
  ).flat();

  // Only sessions with an event since the last run are written. A session that ended before it hasn't changed.
  const active = defendDocs.filter(
    (doc) =>
      !doc.event.end || doc.event.end >= since || telemetryIds.includes(getSessionId(doc) ?? '')
  );
  const covered = new Set(defendDocs.flatMap((doc) => getSessionId(doc) ?? []));
  const telemetryOnly = computeTelemetrySessions(
    getVendorAdapter('claude_code') as NonNullable<ReturnType<typeof getVendorAdapter>>,
    telemetryIds.filter((id) => !covered.has(id)),
    telemetry
  );

  if (signal.aborted) {
    logger.info(`${LOG_PREFIX} Aborted before writing; sessions keep their last summary`);
    return undefined;
  }
  const toWrite = [...active, ...telemetryOnly];
  const { written, failed } = dryRun
    ? { written: 0, failed: 0 }
    : await writeSessions(esClient, namespace, toWrite);
  if (!dryRun) await pruneSessions(esClient, namespace, runStartedAt);
  logger.info(
    `${LOG_PREFIX} Completed run for ${namespace}: ${installs.length} installs, ${active.length} Defend sessions, ${telemetryOnly.length} telemetry only sessions, ${written} written, ${failed} failed`
  );
  return {
    lastRunAt: runStartedAt,
    stats: {
      took: Date.now() - runStartedAt,
      telemetrySessionIds: telemetryIds.length,
      installs: installs.length,
      defendSessions: active.length,
      telemetryOnlySessions: telemetryOnly.length,
      written,
      failed,
      fullRead: !lastRunAt || created,
      sideEffectsTook,
    },
    ...(dryRun && { summaries: toWrite }),
  };
};
