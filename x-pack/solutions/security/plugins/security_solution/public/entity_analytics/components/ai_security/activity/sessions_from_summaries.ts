/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSessionsWindow } from '../../../../../common/entity_analytics/ai_security/activity/build_agent_sessions';
import {
  getLaunchMode,
  RUNNING_CAP_MS,
} from '../../../../../common/entity_analytics/ai_security/activity/session_rules';
import type { AgentSession, AgentSessions, ProcessRecord, RunStatus } from './types';
import type { SessionRecord } from '../sessions/session_records';
import type { ReviewAlert } from '../sessions/build_session_list';
import { placeAlertsInSessions } from '../sessions/build_session_list';
import type { SessionCommands } from './session_commands';

/** A launch Defend saw has no end event once it is over only if the host went away, so it is capped. */
const getStatus = (record: SessionRecord, now: number): RunStatus | undefined => {
  if (record.end) return { kind: 'ended' };
  if (!record.processEntityId) return undefined;
  return now - new Date(record.start).getTime() > RUNNING_CAP_MS
    ? { kind: 'stale', since: record.start }
    : { kind: 'running' };
};

/**
 * The root a session row reads from. A summary doesn't carry the process, so this holds only what
 * the summary knows, and the detail read finds the real process when the row is opened.
 */
const toRoot = (record: SessionRecord): ProcessRecord => ({
  entityId: record.processEntityId ?? `session:${record.id}`,
  timestamp: record.start,
  ancestry: [],
  unorderedArgs: [],
  userName: record.userName,
  sessionId: record.vendorSessionId,
  isDescendant: false,
  entryMetaType: record.launchType,
  interactive: record.interactive,
  hasExec: false,
});

export interface BuildSessionsFromSummariesParams {
  readonly records: readonly SessionRecord[];
  /** The agent's alerts, each with the session ID in its source. */
  readonly alerts: readonly ReviewAlert[];
  readonly now: number;
}

/**
 * The agent's sessions from its session summaries, across every machine and source, newest first.
 * The same shape the activity view read from Defend's process events, so the rows and the summary
 * above them don't change. What a session did is read when its row is opened.
 */
export const buildSessionsFromSummaries = ({
  records,
  alerts,
  now,
}: BuildSessionsFromSummariesParams): AgentSessions => {
  const placed = placeAlertsInSessions(records, alerts);
  const sessions = records
    .map((record): AgentSession => {
      const root = toRoot(record);
      return {
        id: record.id,
        root,
        start: record.start,
        end: record.end,
        launchMode: getLaunchMode(root),
        // The session model needs a flag. Where no source saw the launch it is false, and nothing is stored for it.
        isHeadless: record.headless ?? false,
        permissionPromptsOff: record.permissionPromptsOff ?? false,
        status: getStatus(record, now),
        alertIds: (placed.get(record.id) ?? []).map(({ id }) => id),
        summary: {
          vendorSessionId: record.vendorSessionId,
          processEntityId: record.processEntityId,
          sources: record.sources,
          agentName: record.agentName,
          kind: record.kind,
          hostId: record.hostId,
          hostName: record.hostName,
          userName: record.userName,
          prompts: record.prompts,
          toolCalls: record.toolCalls,
          commands: record.commands,
          commandNames: record.commandNames,
          requesterEmail: record.requesterEmail,
          firstPrompt: record.firstPrompt,
          models: record.models,
          requests: record.requests,
          inputTokens: record.inputTokens,
          outputTokens: record.outputTokens,
          filesOutside: record.filesOutside,
          networkDestinations: record.networkDestinations,
        },
      };
    })
    .sort((a, b) => b.start.localeCompare(a.start));
  return {
    sessions,
    window: getSessionsWindow(now),
    ownEvents: [],
    // Only the alerts that landed in one of these sessions, so another agent's alerts aren't carried.
    alerts: [...placed.values()].flat(),
    now,
    truncated: false,
  };
};

/** The commands each session ran, from its summary, for the row's commands line. */
export const getSessionCommands = (sessions: AgentSessions): Map<string, SessionCommands> =>
  new Map(
    sessions.sessions.flatMap(
      (session): Array<[string, SessionCommands]> =>
        session.summary?.commands !== undefined
          ? [
              [
                session.id,
                { count: session.summary.commands, names: session.summary.commandNames ?? [] },
              ],
            ]
          : []
    )
  );
