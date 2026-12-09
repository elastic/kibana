/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildAgentSessions } from '../activity/build_agent_sessions';
import { mergeProcessEvents } from '../activity/process_records';
import { buildRunReach, type SideEffects } from '../activity/run_reach';
import { getOwnRootResolver } from '../activity/session_rules';
import type { ProcessRecord, TimeWindow } from '../activity/types';
import type { ToolProcessRules } from './endpoint/process_rules';
import type { NormalisedGroup } from './readers/types';
import {
  buildSessionIdFields,
  getEmailDomain,
  MAX_COMMAND_NAMES,
  MAX_FIRST_PROMPT_LENGTH,
  type AiAgentSessionSummary,
  type SessionSource,
  type SourceRef,
} from './session_summary';

export interface HostFacts {
  readonly id: string;
  readonly name?: string;
}

export interface ComputeSessionsInput {
  readonly rules: ToolProcessRules;
  /**
   * Whether a source's native session ID is the one Defend carries for this tool. Only then is a
   * launch joined to a group, and only by that ID.
   */
  readonly linkedToGroups: boolean;
  readonly window: TimeWindow;
  readonly now: number;
  /** The agent's own process events, one install (one tool, host and OS user). */
  readonly ownEvents: readonly ProcessRecord[];
  readonly endTimes?: ReadonlyMap<string, string>;
  /** Commands started by anything the agent ran, on the same host. */
  readonly descendantEvents: readonly ProcessRecord[];
  /** Groups the sources read, by native ID. */
  readonly groups: ReadonlyMap<string, NormalisedGroup>;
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

/** What a group's facts say about model use and the first prompt, with nothing for what it didn't say. */
const groupFacts = (group: NormalisedGroup | undefined) => {
  const facts = group?.facts;
  return {
    gen_ai: {
      ...(facts?.models && facts.models.length > 0 && { request: { model: facts.models } }),
      ...(facts?.requests !== undefined && {
        usage: { input_tokens: facts.inputTokens ?? 0, output_tokens: facts.outputTokens ?? 0 },
      }),
    },
    session: {
      ...(facts?.prompts !== undefined && { prompts: facts.prompts }),
      ...(facts?.toolCalls !== undefined && { tool_calls: facts.toolCalls }),
      ...(facts?.firstPrompt && {
        first_prompt: facts.firstPrompt.slice(0, MAX_FIRST_PROMPT_LENGTH),
      }),
      ...(facts?.requests !== undefined && { requests: facts.requests }),
      ...(facts?.requesterAuthenticated && { requester_authenticated: true }),
      ...(facts?.runtimeAccount && { runtime_account: facts.runtimeAccount }),
      ...(facts?.creator && { creator: facts.creator }),
      ...(facts?.toolNames && facts.toolNames.length > 0 && { tool_names: facts.toolNames }),
    },
  };
};

/**
 * The session summaries of one install: one per Defend launch, joined to a source's group by its
 * native session ID where the source declares that Defend carries it. A rerun on the same events
 * gives the same summaries. Where a launch has a group, the summary is that group's kind. Where it
 * has none it is a launch.
 */
export const computeLaunchSessions = ({
  rules,
  linkedToGroups,
  window,
  now,
  ownEvents,
  endTimes,
  descendantEvents,
  groups,
  host,
  userName,
  sideEffects,
}: ComputeSessionsInput): AiAgentSessionSummary[] => {
  const { sessions } = buildAgentSessions({
    identity: { agentName: rules.name },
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
      if (!parent || !(own.has(parent) || kept.has(parent)) || rules.isStartupNoise(process))
        return;
      kept.add(process.entityId);
      if (rootId)
        descendantsByRoot.set(rootId, [...(descendantsByRoot.get(rootId) ?? []), process]);
      if (rootId && process.name && !rules.isWrapper(process)) {
        commandsByRoot.set(rootId, [...(commandsByRoot.get(rootId) ?? []), process.name]);
      }
    });

  return sessions.map((session) => {
    const members = membersByRoot.get(session.id) ?? [session.root];
    const nativeSessionId = linkedToGroups
      ? (first(members.map(({ sessionId }) => sessionId)) ?? sessionIdByRoot.get(session.id))
      : undefined;
    const group = nativeSessionId ? groups.get(nativeSessionId) : undefined;
    const facts = groupFacts(group);
    const defendCommands = commandsByRoot.get(session.id) ?? [];
    // Defend saw the launch, so its command count is an observation, zero included. The source's own
    // command lines come first where it named any.
    const groupCommands = group?.facts.commands?.map(
      (line) => rules.commandName(line) ?? line.trim().split(/\s+/)[0]
    );
    const { names, count } = distinctCount(
      groupCommands && groupCommands.length > 0 ? groupCommands : defendCommands
    );
    const email = first([
      ...members.map((member) => member.email),
      ...descendantEvents.map((event) => event.email),
      group?.facts.requesterEmail,
    ]);
    const reach =
      sideEffects &&
      buildRunReach(
        rules.name,
        session.root,
        [...members, ...(descendantsByRoot.get(session.id) ?? [])],
        sideEffects
      );
    const timestamps = [session.start, group?.facts.start]
      .filter((value): value is string => !!value)
      .sort();
    const start = timestamps[0];
    const end = session.status?.kind === 'ended' ? (session.end ?? group?.facts.end) : undefined;
    const sources: SessionSource[] = ['endpoint', ...(group ? [group.source] : [])];
    const endpointRef: SourceRef | undefined =
      session.root.documentId && session.root.index
        ? { index: session.root.index, id: session.root.documentId }
        : undefined;
    const tenantId = group?.facts.tenantId;
    return {
      '@timestamp': start,
      event: { start, ...(end && { end }) },
      gen_ai: { agent: { name: rules.name }, ...facts.gen_ai },
      ...(tenantId && { organization: { id: tenantId } }),
      ...(group?.facts.mock && { tags: ['poc-mock'] }),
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
        // A launch keeps the session ID Defend carried, which is a fact Defend established. Its kind
        // stays a launch unless a source's group joined it.
        ...buildSessionIdFields(
          group?.nativeId ?? nativeSessionId,
          group?.kind ?? 'endpoint_launch',
          sources,
          {
            ...(endpointRef && { endpoint: endpointRef }),
            ...(group?.rootRef && { [group.source]: group.rootRef }),
          }
        ),
        // Defend saw how the launch started and what its arguments were, so these are observations.
        headless: session.isHeadless,
        permission_prompts_off: session.permissionPromptsOff || !!group?.facts.permissionPromptsOff,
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
 * Summaries of groups no Defend launch joined: what a source saw on its own, with no host and no OS
 * user. Only what the source established is on the summary.
 */
export const computeGroupSessions = (
  groups: readonly NormalisedGroup[],
  commandName: (toolName: string, commandLine: string) => string | undefined
): AiAgentSessionSummary[] =>
  groups.map((group): AiAgentSessionSummary => {
    const { facts } = group;
    const parts = groupFacts(group);
    const commandNames = facts.commands?.map(
      (line) => commandName(group.toolName, line) ?? line.trim().split(/\s+/)[0]
    );
    const { names, count } = distinctCount(commandNames ?? []);
    return {
      '@timestamp': facts.start,
      event: { start: facts.start, ...(facts.end && { end: facts.end }) },
      gen_ai: {
        agent: { name: group.toolName, ...(facts.agentId && { id: facts.agentId }) },
        ...parts.gen_ai,
      },
      ...(facts.tenantId && { organization: { id: facts.tenantId } }),
      ...(facts.mock && { tags: ['poc-mock'] }),
      ...(facts.localAccount && { user: { name: facts.localAccount } }),
      ai_agent_session: {
        ...buildSessionIdFields(
          group.nativeId,
          group.kind,
          [group.source],
          group.rootRef && { [group.source]: group.rootRef }
        ),
        ...(facts.permissionPromptsOff && { permission_prompts_off: true }),
        ...(count > 0 && { commands: count, command_names: names }),
        ...requesterFields(facts.requesterEmail),
        ...parts.session,
      },
    };
  });
