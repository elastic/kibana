/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  INVESTIGATION_ROUTING_STATES,
  affectedRoles,
  parseTeamRoles,
  responsibleRoles,
  type InvestigationRoutingState,
  type InvestigationRoutingView,
  type InvestigationTeamRole,
} from '../../../../../common';

/**
 * Who an investigation goes to, read only from its stored metadata: what routing wrote when it
 * ran. Nothing here asks the server, so the header can show it on its first render. The view is
 * the routing route's, plus the alerted-on and impacted services; team names the roles do not
 * carry (suggested owners, the hand-off team) are their ids until the team list is read.
 */
export interface OwnershipView extends InvestigationRoutingView {
  /** Services causing the problem, which need the fix; usually one, often none yet. */
  causalServices: string[];
  /** Services impacted by the problem; the alerted-on one, the symptom, is first by default. */
  impactedServices: string[];
  /** The two service roles come from what a person chose, not from the stored combined list. */
  servicesSetByPerson: boolean;
}

/** Conversation or investigation metadata; either shape of a stored list is read. */
export type RawMetadata = Record<string, unknown>;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const list = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];

/** Conversation metadata keeps roles as JSON text; the investigation API returns them parsed. */
export const readRoles = (value: unknown): InvestigationTeamRole[] =>
  parseTeamRoles(
    (Array.isArray(value) ? value : []).map((entry) =>
      typeof entry === 'string' ? entry : JSON.stringify(entry)
    )
  );

const storedState = (value: unknown): InvestigationRoutingState | undefined =>
  INVESTIGATION_ROUTING_STATES.find((state) => state === value);

/** Stored states that need no suggested owner to be true. */
const NO_OWNER_STATES: InvestigationRoutingState[] = ['no_owner', 'not_recorded', 'no_subject'];

/**
 * The stored view with what the ownership records say now: for an investigation nobody owns
 * (routed by an accepted owner link), the owners suggested for its service and the teams that own
 * its other impacted services, each with the proof. An unconfirmed link stays even when that team
 * is already listed as impacted, so the header can ask someone to confirm it. Never routes: a
 * person confirms from the header. A routed investigation is returned as it is.
 */
export const withLiveRouting = (
  stored: OwnershipView,
  live: InvestigationRoutingView | null | undefined,
  removedTeams: readonly string[] = []
): OwnershipView => {
  if (!live || stored.responsible.some(({ reason }) => reason !== 'fallback')) {
    return stored;
  }
  const responsibleIds = new Set(stored.responsible.map(({ team_id: id }) => id));
  const suggested = live.suggested.filter(({ team }) => !responsibleIds.has(team));
  const suggestedAffected = (live.suggested_affected ?? []).filter(
    ({ team }) =>
      !responsibleIds.has(team) &&
      !removedTeams.includes(team) &&
      !suggested.some(({ team: id }) => id === team)
  );
  const service = stored.service ?? live.service;
  const offeredAffected = live.affected.filter(
    (role) =>
      !stored.affected.some(({ team_id: id }) => id === role.team_id) &&
      !responsibleIds.has(role.team_id) &&
      !suggested.some(({ team }) => team === role.team_id) &&
      !suggestedAffected.some(({ team }) => team === role.team_id) &&
      !removedTeams.includes(role.team_id)
  );
  let state: InvestigationRoutingState;
  if (stored.responsible.length > 0) {
    state = 'fallback';
  } else if (suggested.length > 0) {
    state = suggested.length === 1 ? 'owner_not_confirmed' : 'several_suggested';
  } else if (NO_OWNER_STATES.includes(live.state)) {
    state = live.state;
  } else {
    state = service ? 'no_owner' : 'no_subject';
  }
  return {
    ...stored,
    state,
    service,
    affected: [...stored.affected, ...offeredAffected],
    suggested,
    suggested_affected: suggestedAffected,
  };
};

export const readOwnership = (metadata: RawMetadata | undefined = {}): OwnershipView => {
  const base = {
    team: text(metadata.team),
    teams: list(metadata.teams),
    removed_teams: list(metadata.removed_teams),
    team_roles: readRoles(metadata.team_roles),
  };
  const responsible = responsibleRoles(base);
  const affected = affectedRoles(base);
  const services = [...new Set(list(metadata.services).map((name) => name.toLowerCase()))];
  const routedBy = responsible.filter(({ reason }) => reason !== 'fallback');
  const responsibleIds = new Set(responsible.map(({ team_id: id }) => id));

  // The alerted-on service: the one a responsible team was routed by, else the first service.
  const routingRole = responsible.find(
    ({ reason, service }) => service && (reason === 'alerted_on' || reason === 'fallback')
  );
  const service = routingRole?.service ?? services[0];
  const alertedFirst = [
    ...new Set(
      [
        service,
        ...responsible
          .filter(({ reason }) => reason === 'alerted_on')
          .map(({ service: owned }) => owned),
      ].filter((name): name is string => Boolean(name))
    ),
  ];
  // The investigation's causal service: a person's choice, else what the findings recorded, else
  // the service of a likely-cause role or of the hand-off offered. Never read by routing.
  const servicesSetByPerson = metadata.services_set_by_person === true;
  const storedCausal = list(metadata.causal_services).map((name) => name.toLowerCase());
  const causalServices = servicesSetByPerson
    ? storedCausal
    : [
        ...new Set(
          storedCausal.length > 0
            ? storedCausal
            : [
                ...responsible
                  .filter(({ reason }) => reason === 'likely_cause')
                  .map(({ service: cause }) => cause?.toLowerCase()),
                text(metadata.handover_service)?.toLowerCase(),
              ].filter((name): name is string => Boolean(name))
        ),
      ];
  // Investigations with only the combined list (alerted-on first, then the rest): all of it is
  // impacted, the alerted-on service first, as the symptom. A cause leaves the impacted list.
  const storedImpacted = list(metadata.impacted_services).map((name) => name.toLowerCase());
  const impactedServices = [
    ...new Set(
      servicesSetByPerson || storedImpacted.length > 0
        ? storedImpacted
        : [
            ...alertedFirst,
            ...services,
            ...affected
              .map(({ service: impacted }) => impacted)
              .filter((name): name is string => Boolean(name)),
          ]
    ),
  ].filter((name) => !causalServices.includes(name));

  const nameOf = (slug: string) =>
    base.team_roles.find(({ team_id: id }) => id === slug)?.name ?? slug;
  const suggested =
    routedBy.length > 0
      ? []
      : list(metadata.suggested_owners)
          .filter((slug) => !responsibleIds.has(slug))
          .map((slug) => ({ team: slug, name: nameOf(slug) }));

  const stored = storedState(metadata.routing);
  let state: InvestigationRoutingState;
  if (routedBy.length > 0) {
    state =
      stored === 'routed' || stored === 'person'
        ? stored
        : routedBy.every(({ set_by: by }) => by === 'person')
          ? 'person'
          : 'routed';
  } else if (responsible.length > 0) {
    state = 'fallback';
  } else if (suggested.length > 0) {
    state = suggested.length === 1 ? 'owner_not_confirmed' : 'several_suggested';
  } else if (stored && NO_OWNER_STATES.includes(stored)) {
    state = stored;
  } else {
    state = service ? 'no_owner' : 'no_subject';
  }

  const fallbackRole = responsible.find(({ reason }) => reason === 'fallback');
  const handoverTeam = text(metadata.handover_team);
  const handoverService = text(metadata.handover_service);
  const handover =
    handoverTeam && handoverService && !responsibleIds.has(handoverTeam)
      ? { team: handoverTeam, name: nameOf(handoverTeam), service: handoverService }
      : undefined;

  return {
    state,
    service,
    responsible,
    affected,
    suggested,
    ...(fallbackRole && { fallback: { team: fallbackRole.team_id, name: fallbackRole.name } }),
    ...(handover && { handover }),
    causalServices,
    impactedServices,
    servicesSetByPerson,
  };
};

/**
 * The metadata a change will leave, applied at once so the header answers before the server does.
 * They mirror what the routes write; the next read replaces them.
 */
export const responsiblePatch = (
  metadata: RawMetadata,
  role: InvestigationTeamRole
): RawMetadata => {
  const current = readOwnership(metadata);
  const affected = current.affected.filter(({ team_id: id }) => id !== role.team_id);
  return {
    team: role.team_id,
    teams: [role.team_id],
    removed_teams: list(metadata.removed_teams).filter((slug) => slug !== role.team_id),
    team_roles: [role, ...affected],
    affected_teams: affected.map(({ team_id: id }) => id),
    routing: 'person',
    suggested_owners: [],
    handover_team: '',
    handover_service: '',
  };
};

/**
 * Adding and removing responsible teams, kept apart from the others: `team` stays the first of
 * them. The patch a change leaves, applied at once like the other patches here.
 */
export const responsibleTeamsPatch = (
  metadata: RawMetadata,
  { add = [], remove = [] }: { add?: InvestigationTeamRole[]; remove?: string[] }
): RawMetadata => {
  const current = readOwnership(metadata);
  const dropped = new Set(remove);
  const kept = current.responsible.filter(({ team_id: id }) => !dropped.has(id));
  const fresh = add.filter(({ team_id: id }) => !kept.some((role) => role.team_id === id));
  const responsible = [...kept, ...fresh];
  const ids = new Set(responsible.map(({ team_id: id }) => id));
  const affected = current.affected.filter(({ team_id: id }) => !ids.has(id));
  return {
    team: responsible[0]?.team_id ?? '',
    teams: responsible.map(({ team_id: id }) => id),
    removed_teams: [
      ...new Set([
        ...list(metadata.removed_teams).filter(
          (slug) => !add.some(({ team_id: id }) => id === slug)
        ),
        ...remove.filter((slug) => !ids.has(slug)),
      ]),
    ],
    team_roles: [...responsible, ...affected],
    affected_teams: affected.map(({ team_id: id }) => id),
    routing: 'person',
    suggested_owners: [],
    handover_team: '',
    handover_service: '',
  };
};

export const handoverPatch = (metadata: RawMetadata, accept: boolean, at: string): RawMetadata => {
  const { handover, responsible, affected } = readOwnership(metadata);
  if (!accept || !handover) {
    return { handover_team: '', handover_service: '' };
  }
  const previous = responsible
    .filter(({ team_id: id }) => id !== handover.team)
    .map((role): InvestigationTeamRole => ({
      ...role,
      role: 'affected',
      set_by: 'person',
      set_at: at,
      was_responsible_until: at,
    }));
  const next: InvestigationTeamRole = {
    team_id: handover.team,
    name: handover.name,
    role: 'responsible',
    reason: 'likely_cause',
    set_by: 'person',
    set_at: at,
    service: handover.service,
  };
  const others = [
    ...previous,
    ...affected.filter(({ team_id: id }) => !previous.some(({ team_id: prev }) => prev === id)),
  ].filter(({ team_id: id }) => id !== handover.team);
  return {
    team: handover.team,
    teams: [handover.team],
    team_roles: [next, ...others],
    affected_teams: others.map(({ team_id: id }) => id),
    routing: 'person',
    suggested_owners: [],
    handover_team: '',
    handover_service: '',
  };
};

export const affectedPatch = (
  metadata: RawMetadata,
  { add = [], remove = [] }: { add?: Array<{ team: string; name: string }>; remove?: string[] },
  at: string
): RawMetadata => {
  const roles = readRoles(metadata.team_roles);
  const responsible = new Set(readOwnership(metadata).responsible.map(({ team_id: id }) => id));
  const added = add
    .filter(({ team }) => !responsible.has(team))
    .filter(
      ({ team }) => !roles.some(({ role, team_id: id }) => role === 'affected' && id === team)
    )
    .map(({ team, name }): InvestigationTeamRole => ({
      team_id: team,
      name,
      role: 'affected',
      reason: 'person',
      set_by: 'person',
      set_at: at,
    }));
  const nextRoles = [
    ...roles.filter(({ role, team_id: id }) => !(role === 'affected' && remove.includes(id))),
    ...added,
  ];
  const addedIds = add.map(({ team }) => team);
  return {
    team_roles: nextRoles,
    affected_teams: affectedRoles({
      team: text(metadata.team),
      teams: list(metadata.teams),
      removed_teams: list(metadata.removed_teams),
      team_roles: nextRoles,
    }).map(({ team_id: id }) => id),
    removed_teams: [
      ...new Set([
        ...list(metadata.removed_teams).filter((slug) => !addedIds.includes(slug)),
        ...remove.filter((slug) => !responsible.has(slug)),
      ]),
    ],
  };
};

/**
 * The metadata a services change will leave, applied at once like the route writes it: the two
 * lists, and the combined list (its first entry stays first while it is listed) that the list's
 * filter and older readers use.
 */
export const servicesPatch = (
  metadata: RawMetadata,
  causal: string[],
  impacted: string[]
): RawMetadata => {
  const clean = (names: string[]) => [
    ...new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean)),
  ];
  const causalNames = clean(causal);
  const impactedNames = clean(impacted).filter((name) => !causalNames.includes(name));
  const all = [...impactedNames, ...causalNames];
  const [first] = list(metadata.services);
  return {
    causal_services: causalNames,
    impacted_services: impactedNames,
    services: first && all.includes(first) ? [first, ...all.filter((n) => n !== first)] : all,
    services_set_by_person: true,
  };
};
