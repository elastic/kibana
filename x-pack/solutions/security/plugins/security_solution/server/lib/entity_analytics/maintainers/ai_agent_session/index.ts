/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/server';
import type { RegisterEntityMaintainerConfig } from '@kbn/entity-store/server';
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
  readTelemetryEvents,
  readTelemetrySessionIds,
} from './read_session_inputs';
import { isAiAgentSessionsEnabled } from './setting';
import {
  ensureSessionIndex,
  pruneSessions,
  readStoredSessionHosts,
  writeSessions,
} from './session_index';

export const AI_AGENT_SESSION_MAINTAINER_ID = 'ai_agent_session';
const LOG_PREFIX = `[${AI_AGENT_SESSION_MAINTAINER_ID}]`;
/** A late event can still land in a session this long after the last run. */
const OVERLAP_MS = 5 * 60_000;

/**
 * One summary per session of an AI agent, in an index per space. Each run finds the sessions with
 * an event since the last run, in Defend and in the vendor's telemetry, reads those sessions whole
 *  and writes each summary over the last. Off unless the space's advanced setting turns it on.
 */
export const createAiAgentSessionMaintainer = ({
  getStartServices,
  kibanaVersion,
}: {
  getStartServices: () => Promise<[CoreStart, ...unknown[]]>;
  kibanaVersion: string;
}): RegisterEntityMaintainerConfig => ({
  id: AI_AGENT_SESSION_MAINTAINER_ID,
  description:
    'Writes one summary per AI agent session, from Elastic Defend and the vendor telemetry joined on the session ID',
  interval: '10m',
  timeout: '10m',
  initialState: {},
  run: async ({ esClient, logger, status, signal }) => {
    const { namespace } = status.metadata;
    const [coreStart] = await getStartServices();
    const enabled = await isAiAgentSessionsEnabled({
      repository: coreStart.savedObjects.createInternalRepository(),
      namespace,
      kibanaVersion,
    });
    if (!enabled) {
      logger.debug(`${LOG_PREFIX} Off for space ${namespace}`);
      return status.state;
    }

    const runStartedAt = Date.now();
    // When the last complete run began, in milliseconds.
    const lastRunAt =
      typeof status.state.lastRunAt === 'number' ? status.state.lastRunAt : undefined;
    const window = getSessionsWindow(runStartedAt);
    // A new or emptied index has to be filled from the whole window, whatever the last run says.
    const created = await ensureSessionIndex(esClient, namespace);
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

    // Pass one finds each launch's session ID, so the telemetry of every session to write is read once.
    const compute = async (
      install: AgentIdentity,
      telemetry: Map<string, never[]> | Awaited<ReturnType<typeof readTelemetryEvents>>
    ): Promise<AiAgentSessionSummary[]> => {
      const adapter = getVendorAdapter(install.agentName);
      const ownEvents = eventsByAgent.get(install.entityId);
      if (!adapter || !ownEvents || ownEvents.length === 0) return [];
      const [endTimes, descendantEvents] = await Promise.all([
        readEndTimes(esClient, namespace, install, window.from, signal),
        readDescendantStarts(esClient, namespace, install, window, signal),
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
      });
    };

    const firstPass = (
      await Promise.all(installs.map((install) => compute(install, new Map())))
    ).flat();
    const sessionIds = [
      ...new Set([...telemetryIds, ...firstPass.flatMap((doc) => getSessionId(doc) ?? [])]),
    ];
    const telemetry = await readTelemetryEvents(esClient, namespace, sessionIds, signal);
    const defendDocs = (
      await Promise.all(installs.map((install) => compute(install, telemetry)))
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
      return status.state;
    }
    const { written, failed } = await writeSessions(esClient, namespace, [
      ...active,
      ...telemetryOnly,
    ]);
    await pruneSessions(esClient, namespace, runStartedAt);
    logger.info(
      `${LOG_PREFIX} Completed run for ${namespace}: ${installs.length} installs, ${active.length} Defend sessions, ${telemetryOnly.length} telemetry only sessions, ${written} written, ${failed} failed`
    );
    return { ...status.state, lastRunAt: runStartedAt };
  },
});
