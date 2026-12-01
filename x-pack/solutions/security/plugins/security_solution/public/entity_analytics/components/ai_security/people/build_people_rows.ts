/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentInventoryRow } from '../types';
import type {
  ClaudeCodeUsage,
  CursorAuditUsage,
  PersonRow,
  PersonAgent,
  PersonTool,
  PersonToolSource,
  PersonUserRow,
} from './types';

export interface BuildPeopleRowsParams {
  readonly agents: readonly AgentInventoryRow[];
  readonly claudeCode: readonly ClaudeCodeUsage[];
  readonly cursorAudit: readonly CursorAuditUsage[];
  readonly userRows: readonly PersonUserRow[];
}

interface PersonDraft {
  readonly key: string;
  readonly emails: Set<string>;
  readonly tools: Map<string, Set<PersonToolSource>>;
  telemetrySessions?: number;
  telemetryPrompts?: number;
  lastActive?: string;
  agentCount: number;
  readonly agents: PersonAgent[];
  agentSessions?: number;
}

const EMAIL_KEY_PREFIX = 'email:';

const newest = (a: string | undefined, b: string | undefined): string | undefined => {
  if (!a) return b;
  if (!b) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
};

/** The row a resolution group is shown as: the resolution target, else the row itself. */
const getPrimaryId = (row: PersonUserRow): string => row.resolvedTo[0] ?? row.entityId;

/**
 * One row per person who uses an AI tool: anyone with Claude Code telemetry, anyone acting in
 * Cursor's audit log, and anyone a stored agent acts for. An account joins a stored user row by
 * email, and rows in one resolution group are one person. An email no user row carries still gets
 * a row, without the store's facts.
 */
export const buildPeopleRows = ({
  agents,
  claudeCode,
  cursorAudit,
  userRows,
}: BuildPeopleRowsParams): PersonRow[] => {
  const rowsById = new Map(userRows.map((row) => [row.entityId, row]));
  // An email carried by rows in two groups joins the first by entity ID, so the choice is stable.
  const primaryByEmail = new Map<string, string>();
  [...userRows]
    .sort((a, b) => a.entityId.localeCompare(b.entityId))
    .forEach((row) =>
      row.emails.forEach((email) => {
        const key = email.toLowerCase();
        if (!primaryByEmail.has(key)) primaryByEmail.set(key, getPrimaryId(row));
      })
    );

  const drafts = new Map<string, PersonDraft>();
  const draftFor = (key: string): PersonDraft => {
    const existing = drafts.get(key);
    if (existing) return existing;
    const draft: PersonDraft = {
      key,
      emails: new Set(),
      tools: new Map(),
      agentCount: 0,
      agents: [],
    };
    drafts.set(key, draft);
    return draft;
  };
  const draftForEmail = (email: string): PersonDraft => {
    const lower = email.toLowerCase();
    const draft = draftFor(primaryByEmail.get(lower) ?? `${EMAIL_KEY_PREFIX}${lower}`);
    draft.emails.add(lower);
    return draft;
  };
  const addTool = (draft: PersonDraft, name: string, source: PersonToolSource) => {
    const sources = draft.tools.get(name) ?? new Set<PersonToolSource>();
    sources.add(source);
    draft.tools.set(name, sources);
  };

  claudeCode.forEach(({ email, sessions, prompts, lastActive }) => {
    const draft = draftForEmail(email);
    addTool(draft, 'claude_code', 'telemetry');
    draft.telemetrySessions = (draft.telemetrySessions ?? 0) + sessions;
    draft.telemetryPrompts = (draft.telemetryPrompts ?? 0) + prompts;
    draft.lastActive = newest(draft.lastActive, lastActive);
  });

  cursorAudit.forEach(({ email, lastActive }) => {
    const draft = draftForEmail(email);
    addTool(draft, 'cursor', 'audit_log');
    draft.lastActive = newest(draft.lastActive, lastActive);
  });

  agents.forEach((agent) => {
    const people = new Set<PersonDraft>();
    agent.accounts.forEach(({ person, emails }) => {
      if (person) {
        const row = rowsById.get(person.entityId);
        people.add(draftFor(row ? getPrimaryId(row) : person.entityId));
      } else if (emails[0]) {
        people.add(draftForEmail(emails[0]));
      }
    });
    people.forEach((draft) => {
      addTool(draft, agent.agentName, 'agent');
      draft.agentCount += 1;
      draft.agents.push({
        entityId: agent.entityId,
        agentName: agent.agentName,
        riskLevel: agent.riskLevel,
        riskScore: agent.riskScore,
      });
      if (agent.activityProfile) {
        draft.agentSessions = (draft.agentSessions ?? 0) + agent.activityProfile.sessions;
      }
      draft.lastActive = newest(draft.lastActive, agent.lastSeen);
    });
  });

  return Array.from(drafts.values()).map((draft): PersonRow => {
    const isEmailKey = draft.key.startsWith(EMAIL_KEY_PREFIX);
    const primary = isEmailKey ? undefined : rowsById.get(draft.key);
    const group = isEmailKey
      ? []
      : userRows.filter((row) => row.entityId === draft.key || getPrimaryId(row) === draft.key);
    const emails = Array.from(
      new Set([...draft.emails, ...group.flatMap((row) => row.emails.map((e) => e.toLowerCase()))])
    );
    const named = primary ?? group.find((row) => row.name);
    const tools: PersonTool[] = Array.from(draft.tools.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, sources]) => ({ name, sources: Array.from(sources) }));
    return {
      key: draft.key,
      entityId: isEmailKey ? undefined : draft.key,
      name: named?.name ?? emails[0] ?? draft.key,
      emails,
      tools,
      telemetrySessions: draft.telemetrySessions,
      telemetryPrompts: draft.telemetryPrompts,
      lastActive: draft.lastActive,
      agentCount: draft.agentCount,
      agents: draft.agents,
      agentSessions: draft.agentSessions,
      watchlistIds: Array.from(new Set(group.flatMap((row) => row.watchlistIds))),
      riskLevel: primary?.riskLevel,
      riskScore: primary?.riskScore,
    };
  });
};

/** Everything the People search matches: name, emails and tool names. */
export const filterPeopleBySearch = (rows: readonly PersonRow[], query: string): PersonRow[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...rows];
  return rows.filter((row) => {
    const text = [row.name, ...row.emails, ...row.tools.map((tool) => tool.name)]
      .join(' ')
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
};
