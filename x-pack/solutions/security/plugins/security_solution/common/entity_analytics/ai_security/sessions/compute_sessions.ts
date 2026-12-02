/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { buildAgentSessions } from '../activity/build_agent_sessions';
import { mergeProcessEvents } from '../activity/process_records';
import { buildRunReach, type SideEffects } from '../activity/run_reach';
import { getOwnRootResolver } from '../activity/session_rules';
import type { ProcessRecord, TimeWindow } from '../activity/types';
import type { TelemetryEvent, TelemetrySummary, VendorAdapter } from './adapters';
import {
  buildSessionIdFields,
  getEmailDomain,
  MAX_COMMAND_NAMES,
  MAX_FIRST_PROMPT_LENGTH,
  type AiAgentSessionSummary,
  type SessionSource,
} from './session_summary';

export interface HostFacts {
  readonly id: string;
  readonly name?: string;
}

export interface ComputeSessionsInput {
  readonly adapter: VendorAdapter & {
    readonly commandName?: (commandLine: string) => string | undefined;
  };
  readonly window: TimeWindow;
  readonly now: number;
  /** The agent's own process events, one install (one tool, host and OS user). */
  readonly ownEvents: readonly ProcessRecord[];
  readonly endTimes?: ReadonlyMap<string, string>;
  /** Commands started by anything the agent ran, on the same host. */
  readonly descendantEvents: readonly ProcessRecord[];
  /** The vendor's telemetry for any session of this install, by session ID. */
  readonly telemetry: ReadonlyMap<string, readonly TelemetryEvent[]>;
  readonly host: HostFacts;
  readonly userName: string;
  /**
   * What the install's file and network events say each process touched, by process entity ID.
   * Absent when they weren't read, which leaves the reach counts off the summary.
   */
  readonly sideEffects?: ReadonlyMap<string, SideEffects>;
}

const first = <T>(values: ReadonlyArray<T | undefined>): T | undefined =>
  values.find((value): value is T => value !== undefined);

const distinctCount = (names: readonly string[]): { names: string[]; count: number } => {
  const counts = new Map<string, number>();
  names.forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1));
  return {
    names: [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name)
      .slice(0, MAX_COMMAND_NAMES),
    count: names.length,
  };
};

/** The requester's email and its domain, left off together when no source reported an email. */
const requesterFields = (email: string | undefined) => {
  const domain = getEmailDomain(email);
  return {
    ...(email && { requester_email: email }),
    ...(domain && { requester_domain: domain }),
  };
};

/** What the vendor's telemetry says about a session's model use and first prompt, with nothing for what it didn't send. */
const telemetryFacts = (summary: TelemetrySummary) => ({
  gen_ai: {
    ...(summary.models.length > 0 && { request: { model: summary.models } }),
    ...(summary.requests > 0 && {
      usage: { input_tokens: summary.inputTokens, output_tokens: summary.outputTokens },
    }),
  },
  session: {
    ...(summary.firstPrompt && {
      first_prompt: summary.firstPrompt.slice(0, MAX_FIRST_PROMPT_LENGTH),
    }),
    requests: summary.requests,
  },
});

/**
 * The agent's ID, from the store's own function applied to one of the session's events, so a
 * session and its agent row can't disagree. The event is shaped as Defend or telemetry would have
 * sent it.
 */
export const getSessionAgentId = (event: {
  readonly agentName: string;
  readonly email?: string;
  readonly hostId?: string;
  readonly userName?: string;
  readonly telemetrySessionId?: string;
}): string | undefined => {
  const definition = getBuiltInEntityDefinition('ai_agent');
  return (
    euid.getEuidFromObject(definition, {
      process: {
        ai_agent: {
          name: event.agentName,
          is_descendant: false,
          ...(event.email && { email: event.email }),
        },
      },
      ...(event.hostId && { host: { id: event.hostId } }),
      ...(event.userName && {
        user: { name: event.userName, ...(event.email && { email: event.email }) },
      }),
      ...(event.telemetrySessionId && {
        claude_code: { events: { session: { id: event.telemetrySessionId } } },
      }),
    }) ?? undefined
  );
};

/**
 * The session summaries of one install: one per Defend launch, joined to the vendor's telemetry by
 * session ID where the vendor has one. A rerun on the same events gives the same summaries.
 */
export const computeInstallSessions = ({
  adapter,
  window,
  now,
  ownEvents,
  endTimes,
  descendantEvents,
  telemetry,
  host,
  userName,
  sideEffects,
}: ComputeSessionsInput): AiAgentSessionSummary[] => {
  const { sessions } = buildAgentSessions({
    identity: { agentName: adapter.name },
    window,
    ownEvents,
    endTimes,
    now,
  });
  const own = mergeProcessEvents(ownEvents);
  const rootOf = getOwnRootResolver(own);
  const membersByRoot = new Map<string, ProcessRecord[]>();
  own.forEach((process) => {
    const rootId = rootOf(process.entityId);
    membersByRoot.set(rootId, [...(membersByRoot.get(rootId) ?? []), process]);
  });

  // Each descendant belongs to the launch whose process is its nearest agent ancestor. Start-up
  // noise and its subtree are left out, and so are shells and runtimes, which aren't commands.
  const kept = new Set<string>();
  const commandsByRoot = new Map<string, string[]>();
  const descendantsByRoot = new Map<string, ProcessRecord[]>();
  // The launch's own start events can predate the session ID, but what it ran carries it.
  const sessionIdByRoot = new Map<string, string>();
  [...mergeProcessEvents(descendantEvents).values()]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .forEach((process) => {
      const parent = process.parentEntityId;
      const ownAncestor = [parent, ...process.ancestry].find((id) => !!id && own.has(id));
      const rootId = ownAncestor && rootOf(ownAncestor);
      if (rootId && process.sessionId && !sessionIdByRoot.has(rootId)) {
        sessionIdByRoot.set(rootId, process.sessionId);
      }
      if (!parent || !(own.has(parent) || kept.has(parent)) || adapter.isStartupNoise(process))
        return;
      kept.add(process.entityId);
      if (rootId)
        descendantsByRoot.set(rootId, [...(descendantsByRoot.get(rootId) ?? []), process]);
      if (rootId && process.name && !adapter.isWrapper(process)) {
        commandsByRoot.set(rootId, [...(commandsByRoot.get(rootId) ?? []), process.name]);
      }
    });

  return sessions.map((session) => {
    const members = membersByRoot.get(session.id) ?? [session.root];
    const vendorSessionId = adapter.hasDefendSessionId
      ? first(members.map(({ sessionId }) => sessionId)) ?? sessionIdByRoot.get(session.id)
      : undefined;
    const events = (vendorSessionId && telemetry.get(vendorSessionId)) || [];
    const summary = adapter.summariseTelemetry(events);
    const defendCommands = commandsByRoot.get(session.id) ?? [];
    const toolCommands = summary.commands.map(
      (line) => adapter.commandName?.(line) ?? line.trim().split(/\s+/)[0]
    );
    // One source for the counts: the telemetry's shell calls where it saw the session, else Defend's.
    const { names, count } = distinctCount(events.length > 0 ? toolCommands : defendCommands);
    const email = first([
      ...members.map((member) => member.email),
      ...descendantEvents.map((event) => event.email),
      ...events.map((event) => event.email),
    ]);
    const agentId = getSessionAgentId({
      agentName: adapter.name,
      email,
      hostId: host.id,
      userName,
      telemetrySessionId: vendorSessionId,
    });
    const reach =
      sideEffects &&
      buildRunReach(
        adapter.name,
        session.root,
        [...members, ...(descendantsByRoot.get(session.id) ?? [])],
        sideEffects
      );
    const facts = telemetryFacts(summary);
    const timestamps = [session.start, ...events.map((event) => event.timestamp)].sort();
    const start = timestamps[0];
    const lastEvent = events
      .map((event) => event.timestamp)
      .sort()
      .pop();
    const end = session.status?.kind === 'ended' ? session.end ?? lastEvent : undefined;
    const sources: SessionSource[] = [
      'endpoint',
      ...(events.length > 0 ? [adapter.name as SessionSource] : []),
    ];
    return {
      '@timestamp': start,
      event: { start, ...(end && { end }) },
      gen_ai: {
        agent: {
          id: agentId ?? `ai_agent:${adapter.name}@${host.id}@${userName}@local`,
          name: adapter.name,
        },
        ...facts.gen_ai,
      },
      host: { id: host.id, ...(host.name && { name: host.name }) },
      user: { name: userName },
      process: {
        entity_id: session.id,
        ...(session.root.workingDirectory && { working_directory: session.root.workingDirectory }),
        ...(session.root.interactive !== undefined && { interactive: session.root.interactive }),
        ...(session.root.entryMetaType && {
          entry_leader: { entry_meta: { type: session.root.entryMetaType } },
        }),
      },
      ai_agent_session: {
        ...buildSessionIdFields(vendorSessionId, sources),
        headless: session.isHeadless,
        permission_prompts_off: session.permissionPromptsOff || summary.permissionPromptsOff,
        prompts: summary.prompts,
        tool_calls: summary.toolCalls,
        commands: count,
        command_names: names,
        ...requesterFields(email),
        ...facts.session,
        ...(reach && {
          // Without a working directory there is no "outside", so the count is left off.
          ...(reach.workingDirectory && {
            files_outside_working_directory: reach.filesOutside.length,
          }),
          network_destinations: reach.destinations.length,
        }),
      },
    };
  });
};

/**
 * Sessions only telemetry saw: no Defend launch, so no host and no OS user. The agent is the
 * person's, from the account email on the telemetry.
 */
export const computeTelemetrySessions = (
  adapter: VendorAdapter & { readonly commandName?: (commandLine: string) => string | undefined },
  sessionIds: readonly string[],
  telemetry: ReadonlyMap<string, readonly TelemetryEvent[]>
): AiAgentSessionSummary[] =>
  sessionIds.flatMap((sessionId) => {
    const events = [...(telemetry.get(sessionId) ?? [])].sort((a, b) =>
      a.timestamp.localeCompare(b.timestamp)
    );
    if (events.length === 0) return [];
    const email = first(events.map((event) => event.email));
    // No account email means no agent ID. The session stays, and nothing invents an agent for it.
    const agentId = getSessionAgentId({
      agentName: adapter.name,
      email,
      telemetrySessionId: sessionId,
    });
    const summary = adapter.summariseTelemetry(events);
    const facts = telemetryFacts(summary);
    const { names, count } = distinctCount(
      summary.commands.map((line) => adapter.commandName?.(line) ?? line.trim().split(/\s+/)[0])
    );
    const start = events[0].timestamp;
    return [
      {
        '@timestamp': start,
        event: { start, end: events[events.length - 1].timestamp },
        gen_ai: { agent: { ...(agentId && { id: agentId }), name: adapter.name }, ...facts.gen_ai },
        ai_agent_session: {
          ...buildSessionIdFields(sessionId, [adapter.name as SessionSource]),
          headless: false,
          permission_prompts_off: summary.permissionPromptsOff,
          prompts: summary.prompts,
          tool_calls: summary.toolCalls,
          commands: count,
          command_names: names,
          ...requesterFields(email),
          ...facts.session,
        },
      },
    ];
  });
