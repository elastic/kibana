/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionCommands } from './session_commands';
import type { AgentSession, AgentSessions, LaunchMode, RunAlertRecord } from './types';

/**
 * Earlier sessions a session is compared with before it can break the agent's pattern. With fewer,
 * everything looks new, so only open alerts can single a session out.
 */
export const MIN_BASELINE_SESSIONS = 5;

const SEVERITY_RANK: Readonly<Record<string, number>> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export type NotableReason =
  | {
      readonly kind: 'openAlerts';
      readonly count: number;
      /** The open alert with the highest risk score. */
      readonly top?: RunAlertRecord;
    }
  | { readonly kind: 'firstPermissionPromptsOff'; readonly earlierSessions: number }
  | { readonly kind: 'newLaunchMode'; readonly launchMode: LaunchMode }
  | { readonly kind: 'newCommands'; readonly names: readonly string[] };

export interface NotableSession {
  readonly session: AgentSession;
  /** Why it was picked, open alerts first. Never empty. */
  readonly reasons: readonly NotableReason[];
}

const isString = (value: string | undefined): value is string => !!value;

/** An alert counts until someone closes it. */
const isOpen = ({ workflowStatus }: RunAlertRecord): boolean => workflowStatus !== 'closed';

const severityRank = (severity: string | undefined): number =>
  (severity && SEVERITY_RANK[severity.toLowerCase()]) || 0;

/** Highest risk score first, then severity, then newest. */
const compareRisk = (a: RunAlertRecord, b: RunAlertRecord): number =>
  (b.riskScore ?? -1) - (a.riskScore ?? -1) ||
  severityRank(b.severity) - severityRank(a.severity) ||
  b.timestamp.localeCompare(a.timestamp);

export interface SessionAlertSummary {
  /** The session's alerts that the read returned, highest risk first. */
  readonly alerts: readonly RunAlertRecord[];
  /** Distinct rule names, highest risk first. */
  readonly ruleNames: readonly string[];
}

/** A session's alerts ranked by risk, for its row and the card. */
export const rankSessionAlerts = (
  alertIds: readonly string[],
  alerts: readonly RunAlertRecord[]
): SessionAlertSummary => {
  const ids = new Set(alertIds);
  const ranked = alerts.filter(({ id }) => ids.has(id)).sort(compareRisk);
  return {
    alerts: ranked,
    ruleNames: [...new Set(ranked.map(({ ruleName }) => ruleName).filter(isString))],
  };
};

/**
 * Commands each session ran that the agent's earlier sessions in the window never ran, by
 * session ID. Only sessions with at least `MIN_BASELINE_SESSIONS` earlier sessions are compared,
 * and only those with something new are listed. Names keep the session's own order.
 */
export const findNewCommands = (
  { sessions }: Pick<AgentSessions, 'sessions'>,
  commands: ReadonlyMap<string, SessionCommands>
): Map<string, readonly string[]> => {
  const result = new Map<string, readonly string[]>();
  const seen = new Set<string>();
  // Sessions are newest first, so walk them oldest first and grow the baseline as we go.
  [...sessions].reverse().forEach((session, earlierSessions) => {
    const names = commands.get(session.id)?.names ?? [];
    if (earlierSessions >= MIN_BASELINE_SESSIONS) {
      const fresh = names.filter((name) => !seen.has(name));
      if (fresh.length > 0) result.set(session.id, fresh);
    }
    names.forEach((name) => seen.add(name));
  });
  return result;
};

/** How each session breaks the pattern of the sessions before it. */
const findDepartures = (
  sessions: readonly AgentSession[],
  newCommands: ReadonlyMap<string, readonly string[]> | undefined
): Map<string, NotableReason[]> => {
  const result = new Map<string, NotableReason[]>();
  let promptsEverOff = false;
  const launchModes = new Set<LaunchMode>();
  [...sessions].reverse().forEach((session, earlierSessions) => {
    if (earlierSessions >= MIN_BASELINE_SESSIONS) {
      const reasons: NotableReason[] = [];
      if (session.permissionPromptsOff && !promptsEverOff) {
        reasons.push({ kind: 'firstPermissionPromptsOff', earlierSessions });
      }
      if (
        session.launchMode !== 'unknown' &&
        launchModes.size > 0 &&
        !launchModes.has(session.launchMode)
      ) {
        reasons.push({ kind: 'newLaunchMode', launchMode: session.launchMode });
      }
      const names = newCommands?.get(session.id);
      if (names) reasons.push({ kind: 'newCommands', names });
      if (reasons.length > 0) result.set(session.id, reasons);
    }
    promptsEverOff ||= session.permissionPromptsOff;
    if (session.launchMode !== 'unknown') launchModes.add(session.launchMode);
  });
  return result;
};

/**
 * The one session in the window worth opening first, and why, or nothing when no session has an
 * open alert or breaks the agent's own pattern.
 *
 * - Sessions with open alerts come first: the riskiest top alert (risk score, then severity), then
 *   the most recent.
 * - Otherwise the most recent session that breaks the pattern of the agent's earlier sessions: the
 *   first with permission prompts off, a launch mode it hasn't used, or commands it hasn't run.
 *
 * Pass `commands` once the commands read is back. Without it, new commands aren't considered.
 */
export const pickNotableSession = (
  data: Pick<AgentSessions, 'sessions' | 'alerts'>,
  commands?: ReadonlyMap<string, SessionCommands>
): NotableSession | undefined => {
  const departures = findDepartures(
    data.sessions,
    commands ? findNewCommands(data, commands) : undefined
  );

  let best: { session: AgentSession; open: readonly RunAlertRecord[] } | undefined;
  for (const session of data.sessions) {
    const open = rankSessionAlerts(session.alertIds, data.alerts).alerts.filter(isOpen);
    // Sessions are newest first, so an older session only wins on a riskier top alert.
    if (open.length > 0 && (!best || compareRisk(open[0], best.open[0]) < 0)) {
      best = { session, open };
    }
  }

  if (best) {
    return {
      session: best.session,
      reasons: [
        { kind: 'openAlerts', count: best.open.length, top: best.open[0] },
        ...(departures.get(best.session.id) ?? []),
      ],
    };
  }

  const departing = data.sessions.find(({ id }) => departures.has(id));
  return departing && { session: departing, reasons: departures.get(departing.id) ?? [] };
};
