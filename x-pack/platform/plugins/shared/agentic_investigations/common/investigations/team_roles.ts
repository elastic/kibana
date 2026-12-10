/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The teams of an investigation and the part each plays. `responsible` teams own the investigation
 * (they are also `team` / `teams`, which older readers use); `affected` teams are told for their
 * information and never route it.
 */
export const INVESTIGATION_TEAM_ROLES = ['responsible', 'affected'] as const;
export type InvestigationTeamRoleName = (typeof INVESTIGATION_TEAM_ROLES)[number];

/**
 * Why a team has its role: it owns the alerted-on service, it owns a causal service, the cause
 * looks like its service (a person accepted the hand-off), it is the space's fallback team, it owns
 * an impacted service, or a person chose it.
 */
export const INVESTIGATION_TEAM_ROLE_REASONS = [
  'alerted_on',
  'causal',
  'likely_cause',
  'fallback',
  'impact',
  'person',
] as const;
export type InvestigationTeamRoleReason = (typeof INVESTIGATION_TEAM_ROLE_REASONS)[number];

export interface InvestigationTeamRole {
  team_id: string;
  name: string;
  role: InvestigationTeamRoleName;
  reason: InvestigationTeamRoleReason;
  set_by: 'rule' | 'person';
  set_at: string;
  /** The service the reason is about: the alerted-on one, the cause, or the impacted one. */
  service?: string;
  /** Who set it, when a person did. */
  set_by_user?: string;
  /** A team that was responsible until a hand-off, kept as affected. */
  was_responsible_until?: string;
}

/**
 * How the investigation was routed: to the owner of its alerted-on service, to the fallback team,
 * by a person, or not at all, and why not (the owner is only suggested, several are, the service
 * has no owner, or it is not recorded).
 */
export const INVESTIGATION_ROUTING_STATES = [
  'routed',
  'person',
  'fallback',
  'owner_not_confirmed',
  'several_suggested',
  'no_owner',
  'not_recorded',
  'no_subject',
] as const;
export type InvestigationRoutingState = (typeof INVESTIGATION_ROUTING_STATES)[number];

/** No responsible team, or only the fallback one: nobody who owns the alerted service has it yet. */
export const isUnrouted = (metadata: {
  routing?: InvestigationRoutingState;
  team?: string;
  teams?: string[];
  removed_teams?: string[];
}): boolean => {
  if (metadata.routing === 'fallback') {
    return true;
  }
  const removed = new Set(metadata.removed_teams ?? []);
  return ![metadata.team, ...(metadata.teams ?? [])].some((slug) => slug && !removed.has(slug));
};

const isRoleName = (value: unknown): value is InvestigationTeamRoleName =>
  INVESTIGATION_TEAM_ROLES.includes(value as InvestigationTeamRoleName);
const isReason = (value: unknown): value is InvestigationTeamRoleReason =>
  INVESTIGATION_TEAM_ROLE_REASONS.includes(value as InvestigationTeamRoleReason);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** Roles are stored one JSON object per entry of a text list (conversation metadata is flat). */
export const serializeTeamRoles = (roles: readonly InvestigationTeamRole[]): string[] =>
  roles.map((role) => JSON.stringify(role));

/** Stored entries back to roles; an entry that is not a role is skipped. */
export const parseTeamRoles = (entries: readonly unknown[] | undefined): InvestigationTeamRole[] =>
  (entries ?? []).flatMap((entry): InvestigationTeamRole[] => {
    if (typeof entry !== 'string') {
      return [];
    }
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(entry);
    } catch {
      return [];
    }
    const teamId = text(raw?.team_id);
    if (!teamId || !isRoleName(raw.role) || !isReason(raw.reason)) {
      return [];
    }
    const service = text(raw.service);
    const user = text(raw.set_by_user);
    const until = text(raw.was_responsible_until);
    return [
      {
        team_id: teamId,
        name: text(raw.name) ?? teamId,
        role: raw.role,
        reason: raw.reason,
        set_by: raw.set_by === 'person' ? 'person' : 'rule',
        set_at: text(raw.set_at) ?? '',
        ...(service && { service }),
        ...(user && { set_by_user: user }),
        ...(until && { was_responsible_until: until }),
      },
    ];
  });

/**
 * The responsible teams with their reasons. `team` / `teams` are the authority (a person may change
 * them from places that know nothing of roles): a responsible team without a stored role reads as
 * chosen by a person, and a stored role for a team no longer there is dropped.
 */
export const responsibleRoles = (metadata: {
  team?: string;
  teams?: string[];
  removed_teams?: string[];
  team_roles?: InvestigationTeamRole[];
}): InvestigationTeamRole[] => {
  const removed = new Set(metadata.removed_teams ?? []);
  const slugs = [
    ...new Set([metadata.team, ...(metadata.teams ?? [])].filter(Boolean) as string[]),
  ].filter((slug) => !removed.has(slug));
  const stored = (metadata.team_roles ?? []).filter(({ role }) => role === 'responsible');
  return slugs.map(
    (slug) =>
      stored.find(({ team_id: id }) => id === slug) ?? {
        team_id: slug,
        name: slug,
        role: 'responsible',
        reason: 'person',
        set_by: 'person',
        set_at: '',
      }
  );
};

/** Affected teams, never one that is also responsible. */
export const affectedRoles = (metadata: {
  team?: string;
  teams?: string[];
  removed_teams?: string[];
  team_roles?: InvestigationTeamRole[];
}): InvestigationTeamRole[] => {
  const responsible = new Set(responsibleRoles(metadata).map(({ team_id: id }) => id));
  const seen = new Set<string>();
  return (metadata.team_roles ?? []).filter(({ role, team_id: id }) => {
    if (role !== 'affected' || responsible.has(id) || seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
};

/** What a source said when it suggested a team owns a service: the proof behind a suggestion. */
export interface InvestigationOwnerEvidence {
  /** Who reported it (an import, an agent, an investigation). */
  source: string;
  /** The system the evidence was read in: `github`, `pagerduty`, `rootly`... */
  evidence_source?: string;
  /** A short line saying what was seen. */
  summary?: string;
  /** The source's own words, which may carry a link. */
  evidence?: string;
  /** A link to the evidence in its system, when the source sent one. */
  url?: string;
  seen_at?: string;
  /** The Nightshift work that found it (investigation, scan, chat), when known. */
  learned_in?: { kind: string; id: string; label: string; at: string; source?: string };
}

/** A team suggested for the investigation, with why. Never routes by itself. */
export interface InvestigationSuggestedTeam {
  team: string;
  name: string;
  source?: string;
  /** The service the team is suggested to own. */
  service?: string;
  evidence?: InvestigationOwnerEvidence;
}

/**
 * Who an investigation goes to as the page shows it: the stored roles, plus what the ownership
 * records say now about the alerted-on service (so a person can confirm its owner).
 */
export interface InvestigationRoutingView {
  state: InvestigationRoutingState;
  /** The alerted-on service. */
  service?: string;
  responsible: Array<
    InvestigationTeamRole & {
      /** Who confirmed the owner link that routed it, and when. */
      confirmed_by?: string;
      confirmed_at?: string;
    }
  >;
  affected: InvestigationTeamRole[];
  /**
   * Owners of the alerted-on service a person can confirm. `accepted` when the link was confirmed
   * after the investigation began (it is never re-routed by itself).
   */
  suggested: Array<InvestigationSuggestedTeam & { accepted?: boolean }>;
  /**
   * Teams that own the other impacted services and are not affected yet: offered for a person to
   * add as affected (told for their information; never routing).
   */
  suggested_affected?: InvestigationSuggestedTeam[];
  /** The space's fallback team, when one is set. */
  fallback?: { team: string; name: string };
  /** The findings place the cause in a service another team owns. */
  handover?: { team: string; name: string; service: string };
}
