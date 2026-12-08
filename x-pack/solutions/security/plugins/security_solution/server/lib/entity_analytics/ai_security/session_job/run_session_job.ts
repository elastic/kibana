/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { getSessionsWindow } from '../../../../../common/entity_analytics/ai_security/activity/build_agent_sessions';
import type { AgentIdentity } from '../../../../../common/entity_analytics/ai_security/activity/types';
import {
  getToolProcessRules,
  TOOL_PROCESS_RULES,
} from '../../../../../common/entity_analytics/ai_security/sessions/endpoint/process_rules';
import {
  computeGroupSessions,
  computeLaunchSessions,
} from '../../../../../common/entity_analytics/ai_security/sessions/compute_sessions';
import type { NormalisedGroup } from '../../../../../common/entity_analytics/ai_security/sessions/readers/types';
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
} from './read_session_inputs';
import { SOURCE_READERS } from './readers/registry';
import type { ReadContext } from './readers/types';
import {
  ensureSessionIndex,
  pruneSessions,
  readStoredSessionHosts,
  writeSessions,
} from './session_index';

const LOG_PREFIX = '[ai_agent_session]';
const OVERLAP_MS = 5 * 60_000;

export interface SessionJobResult {
  /** When this run began, in milliseconds. The next run reads from here, less a short overlap. */
  readonly lastRunAt: number;
  /** What the run read and wrote, for the log and the run route. */
  readonly stats: {
    readonly took: number;
    /** Groups the readers found changed, by source. */
    readonly changedGroups: Readonly<Record<string, number>>;
    readonly installs: number;
    readonly launchSessions: number;
    readonly groupSessions: number;
    readonly written: number;
    readonly failed: number;
    readonly fullRead: boolean;
    /** Milliseconds spent reading Defend's file and network events, which the reach counts need. */
    readonly sideEffectsTook: number;
  };
  /** The summaries the run worked out. Only a dry run returns them, since a normal run has written them. */
  readonly summaries?: readonly AiAgentSessionSummary[];
}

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
  const context: ReadContext = { esClient, namespace, signal };

  // Step one, per source: the groups that changed.
  const changedBySource = await Promise.all(
    SOURCE_READERS.map(async (reader) => ({
      reader,
      changedIds: await reader.discoverChanged(context, since),
    }))
  );
  const changedIds = [...new Set(changedBySource.flatMap(({ changedIds: ids }) => ids))];

  // A group that changed may have a stored Defend side on a host that was quiet, and that host's
  // launch has to be read again so the summary stays whole.
  // A dry run reads the whole window and stores nothing, so it doesn't look at what an earlier run stored.
  const storedHosts = dryRun ? [] : await readStoredSessionHosts(esClient, namespace, changedIds);
  const activeHosts = [
    ...(await readActiveHosts(esClient, namespace, since, signal)),
    ...storedHosts,
  ];
  const hosts = [
    ...new Map(activeHosts.map((host) => [`${host.agentName}@${host.hostId}`, host])).values(),
  ];
  const installs = (await readInstalls(esClient, namespace, hosts, window, signal)).filter(
    ({ agentName }) => getToolProcessRules(agentName)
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

  // Tools whose sources carry the session ID Defend carries: only those launches join a group.
  const linkedTools = new Set(
    SOURCE_READERS.flatMap(({ endpointLink }) => endpointLink?.agentName ?? [])
  );
  const noGroups: ReadonlyMap<string, NormalisedGroup> = new Map();

  // What the two passes of an install read is the same: the launches' end times and their descendants'
  // starts, with the same arguments. The first pass reads them and the second uses what it read.
  // Kept for this run only.
  const installReads = new Map<
    string,
    Promise<
      [Awaited<ReturnType<typeof readEndTimes>>, Awaited<ReturnType<typeof readDescendantStarts>>]
    >
  >();
  const readInstallOnce = (install: AgentIdentity) => {
    const kept = installReads.get(install.entityId);
    if (kept) return kept;
    const reads = Promise.all([
      readEndTimes(esClient, namespace, install, window.from, signal),
      readDescendantStarts(esClient, namespace, install, window, signal),
    ]);
    installReads.set(install.entityId, reads);
    return reads;
  };

  // The process join, one step for every source with an exact session link. Pass one finds each
  // launch's native session ID, so the groups to join are read once.
  const joinInstall = async (
    install: AgentIdentity,
    groups: ReadonlyMap<string, NormalisedGroup>,
    withReach: boolean
  ): Promise<AiAgentSessionSummary[]> => {
    const rules = getToolProcessRules(install.agentName);
    const ownEvents = eventsByAgent.get(install.entityId);
    if (!rules || !ownEvents || ownEvents.length === 0) return [];
    const [[endTimes, descendantEvents], sideEffects] = await Promise.all([
      readInstallOnce(install),
      // The files and destinations are only counted for the summaries that are written. A dry run
      // writes none, and nothing that reads one shows them.
      withReach && !dryRun
        ? timed(() => readSideEffects(esClient, namespace, install, window, signal))
        : undefined,
    ]);
    return computeLaunchSessions({
      rules,
      linkedToGroups: linkedTools.has(install.agentName),
      window,
      now: runStartedAt,
      ownEvents,
      endTimes,
      descendantEvents,
      groups,
      host: { id: install.hostId, name: hostNames.get(install.hostId) },
      userName: install.userName,
      sideEffects,
    });
  };

  const firstPass = (
    await Promise.all(installs.map((install) => joinInstall(install, noGroups, false)))
  ).flat();
  const firstPassIds = [...new Set(firstPass.flatMap((doc) => getSessionId(doc) ?? []))];
  // Step two and three, per source: read the groups that changed, and for a source whose session ID
  // Defend carries, the groups the launches name. Then normalise them to facts.
  const read = await Promise.all(
    changedBySource.map(async ({ reader, changedIds: own }) => {
      const raw = await reader.readGroups(context, [
        ...new Set([...own, ...(reader.endpointLink ? firstPassIds : [])]),
      ]);
      return [...raw.entries()].flatMap(([readKey, entry]) => {
        const group = reader.normalise(entry);
        return group ? [{ group, changed: own.includes(readKey) }] : [];
      });
    })
  );
  const groups = read.flat().map(({ group }) => group);
  const changedGroups = read
    .flat()
    .filter(({ changed }) => changed)
    .map(({ group }) => group);
  const groupsByNativeId = new Map(
    groups.filter(({ endpointLink }) => !!endpointLink).map((group) => [group.nativeId, group])
  );
  const launchDocs = (
    await Promise.all(installs.map((install) => joinInstall(install, groupsByNativeId, true)))
  ).flat();

  // Only sessions with an event since the last run are written. A session that ended before it hasn't changed.
  const active = launchDocs.filter(
    (doc) =>
      !doc.event.end || doc.event.end >= since || changedIds.includes(getSessionId(doc) ?? '')
  );
  // A group no launch joined stays a summary of its own, with only what its source established.
  const joined = new Set(launchDocs.flatMap((doc) => getSessionId(doc) ?? []));
  const groupDocs = computeGroupSessions(
    changedGroups.filter(({ nativeId, endpointLink }) => !(endpointLink && joined.has(nativeId))),
    (toolName, line) => TOOL_PROCESS_RULES[toolName]?.commandName(line)
  );

  if (signal.aborted) {
    logger.info(`${LOG_PREFIX} Aborted before writing; sessions keep their last summary`);
    return undefined;
  }
  const toWrite = [...active, ...groupDocs];
  const { written, failed } = dryRun
    ? { written: 0, failed: 0 }
    : await writeSessions(esClient, namespace, toWrite);
  if (!dryRun) await pruneSessions(esClient, namespace, runStartedAt);
  logger.info(
    `${LOG_PREFIX} Completed run for ${namespace}: ${installs.length} installs, ${active.length} launch sessions, ${groupDocs.length} group sessions, ${written} written, ${failed} failed`
  );
  return {
    lastRunAt: runStartedAt,
    stats: {
      took: Date.now() - runStartedAt,
      changedGroups: Object.fromEntries(
        changedBySource.map(({ reader, changedIds: ids }) => [reader.source, ids.length])
      ),
      installs: installs.length,
      launchSessions: active.length,
      groupSessions: groupDocs.length,
      written,
      failed,
      fullRead: !lastRunAt || created,
      sideEffectsTook,
    },
    ...(dryRun && { summaries: toWrite }),
  };
};
