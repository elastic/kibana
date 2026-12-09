/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { MetadataFieldValue } from '@kbn/agent-builder-common';
import {
  INVESTIGATION_ROUTING_STATES,
  INVESTIGATION_TEAM_CHANGED_EVENT_TYPE,
  affectedRoles,
  parseTeamRoles,
  responsibleRoles,
  serializeTeamRoles,
  type InvestigationRoutingState,
  type InvestigationRoutingView,
  type InvestigationTeamRole,
} from '@kbn/agentic-investigations-plugin/common';
import { isAccepted, splitServices, type Team } from '../../common/ownership';
import { asList, type OwnershipConversations } from './apply_ownership';
import type { OwnershipClient } from './ownership_client';
import { resolveRouting } from './routing';

/** Conversations, plus the timeline the team change is written to. */
export interface RoutingConversations extends OwnershipConversations {
  addEvents?: (input: {
    conversationId: string;
    events: Array<{ type: string; data: Record<string, unknown> }>;
  }) => Promise<unknown>;
}

export interface RoutingDeps {
  conversations: RoutingConversations;
  ownership: Pick<
    OwnershipClient,
    'listTeams' | 'listServices' | 'getFallbackTeam' | 'setServiceOwner'
  > & { whoAmI?: (request: KibanaRequest) => string };
  request: KibanaRequest;
  /** The investigation's alerted-on services. */
  alertServices: (conversationId: string) => Promise<string[]>;
  now?: () => Date;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const readMetadata = (metadata: Record<string, unknown>) => ({
  team: text(metadata.team),
  teams: asList(metadata.teams),
  removed_teams: asList(metadata.removed_teams),
  team_roles: parseTeamRoles(asList(metadata.team_roles)),
});

const storedState = (value: unknown): InvestigationRoutingState | undefined =>
  INVESTIGATION_ROUTING_STATES.find((state) => state === value);

const nameOf = (teams: readonly Team[], slug: string) =>
  teams.find((team) => team.slug === slug)?.name ?? slug;

/** The link that routed a team: who confirmed that it owns the service, and when. */
const confirmedMark = (teams: readonly Team[], role: InvestigationTeamRole) => {
  if (!role.service) {
    return {};
  }
  const owned = teams
    .find((team) => team.slug === role.team_id)
    ?.services.find((service) => service.name === role.service && isAccepted(service.status));
  return owned?.accepted
    ? { confirmed_by: owned.accepted.by, confirmed_at: owned.accepted.at }
    : {};
};

/**
 * The investigation's routing as the page shows it. The roles are what is stored (nothing here
 * re-routes); for an investigation nobody owns yet, what the records say now about its alerted-on
 * service, so a person can confirm the owner.
 */
export const getRoutingView = async (
  { conversations, ownership, request, alertServices }: RoutingDeps,
  conversationId: string
): Promise<InvestigationRoutingView> => {
  const [{ metadata = {} }, subjects, teams, services, fallbackSlug] = await Promise.all([
    conversations.get(conversationId),
    alertServices(conversationId),
    ownership.listTeams(request),
    ownership.listServices(request).catch(() => []),
    ownership.getFallbackTeam(request).catch(() => undefined),
  ]);
  const roles = readMetadata(metadata);
  const otherServices = splitServices(asList(metadata.services));
  const responsible = responsibleRoles(roles).map((role) => ({
    ...role,
    name: nameOf(teams, role.team_id),
    ...confirmedMark(teams, role),
  }));
  const affected = affectedRoles(roles).map((role) => ({
    ...role,
    name: nameOf(teams, role.team_id),
  }));
  const fallbackTeam = fallbackSlug ? teams.find((team) => team.slug === fallbackSlug) : undefined;
  const fallback = fallbackTeam ? { team: fallbackTeam.slug, name: fallbackTeam.name } : undefined;

  const handoverTeam = text(metadata.handover_team);
  const handoverService = text(metadata.handover_service);
  const handover =
    handoverTeam && handoverService && !responsible.some(({ team_id: id }) => id === handoverTeam)
      ? { team: handoverTeam, name: nameOf(teams, handoverTeam), service: handoverService }
      : undefined;

  // What the records say about the alerted-on service now, without the fallback.
  const live = resolveRouting({
    subjectServices: subjects,
    teams,
    knownServices: services.map(({ name }) => name),
    removed: roles.removed_teams,
    // The other impacted services: their owners are offered as affected teams.
    impactServices: otherServices,
    suggestFor: otherServices[0],
  });
  const [subject] = splitServices(subjects);
  const service = live.service ?? subject;
  // Teams the live records offer as affected that the investigation does not have yet.
  const suggestedAffected = live.suggestedAffected.filter(
    ({ team }) =>
      !affected.some(({ team_id: id }) => id === team) &&
      !responsible.some(({ team_id: id }) => id === team) &&
      !live.suggested.some(({ team: id }) => id === team)
  );

  const routedBy = responsible.filter(({ reason }) => reason !== 'fallback');
  if (routedBy.length > 0) {
    const stored = storedState(metadata.routing);
    const state: InvestigationRoutingState =
      stored === 'routed' || stored === 'person'
        ? stored
        : routedBy.every(({ set_by: by }) => by === 'person')
          ? 'person'
          : 'routed';
    return {
      state,
      service,
      responsible,
      affected,
      suggested: [],
      suggested_affected: suggestedAffected,
      fallback,
      handover,
    };
  }

  // An owner confirmed after the investigation began: offered, never applied by itself.
  const suggested =
    live.state === 'routed'
      ? live.responsible.map(({ team_id: team, name }) => ({ team, name, accepted: true }))
      : live.suggested;
  // The fallback team has it: the fallback line, with the owners a person can still confirm.
  const state: InvestigationRoutingState =
    responsible.length > 0
      ? 'fallback'
      : live.state === 'routed'
        ? 'owner_not_confirmed'
        : live.state;
  return {
    state,
    service,
    responsible,
    affected,
    suggested,
    suggested_affected: suggestedAffected,
    fallback,
    handover,
  };
};

const writeTeamChange = async (
  conversations: RoutingConversations,
  conversationId: string,
  team: string,
  previous: string | undefined
) => {
  if (!conversations.addEvents || team === previous) {
    return;
  }
  try {
    await conversations.addEvents({
      conversationId,
      events: [
        {
          type: INVESTIGATION_TEAM_CHANGED_EVENT_TYPE,
          data: { team, ...(previous ? { previous_team: previous } : {}) },
        },
      ],
    });
  } catch {
    // The team is set; the timeline line is a courtesy.
  }
};

const rolePatch = (
  responsible: InvestigationTeamRole,
  affected: InvestigationTeamRole[]
): Record<string, MetadataFieldValue> => {
  const others = affected.filter(({ team_id: id }) => id !== responsible.team_id);
  return {
    team: responsible.team_id,
    teams: [responsible.team_id],
    team_status: 'confirmed',
    team_source: 'person',
    team_set_by_person: true,
    routing: 'person',
    suggested_owners: [],
    handover_team: '',
    handover_service: '',
    team_roles: serializeTeamRoles([responsible, ...others]),
    affected_teams: others.map(({ team_id: id }) => id),
  };
};

/**
 * A person makes `team` responsible for this investigation. With `confirmLink`, they also confirm
 * that it owns the alerted-on `service` (which confirms the team and the service too); other
 * investigations are not re-routed by that.
 */
export const setResponsibleTeam = async (
  deps: RoutingDeps,
  conversationId: string,
  { team, service, confirmLink = false }: { team: string; service?: string; confirmLink?: boolean }
): Promise<void> => {
  const { conversations, ownership, request } = deps;
  const now = (deps.now?.() ?? new Date()).toISOString();
  const [name] = service ? splitServices(service) : [];
  if (confirmLink && name) {
    await ownership.setServiceOwner(request, name, team, { status: 'accepted' });
  }
  const [{ metadata = {} }, teams] = await Promise.all([
    conversations.get(conversationId),
    ownership.listTeams(request),
  ]);
  const roles = readMetadata(metadata);
  const user = ownership.whoAmI?.(request);
  const responsible: InvestigationTeamRole = {
    team_id: team,
    name: nameOf(teams, team),
    role: 'responsible',
    reason: name ? 'alerted_on' : 'person',
    set_by: 'person',
    set_at: now,
    ...(name ? { service: name } : {}),
    ...(user ? { set_by_user: user } : {}),
  };
  await conversations.patchMetadata(conversationId, {
    ...rolePatch(responsible, affectedRoles(roles)),
    removed_teams: roles.removed_teams.filter((slug) => slug !== team),
  });
  await writeTeamChange(conversations, conversationId, team, roles.team);
};

/**
 * A person adds or removes affected teams: told for their information, never routing. An added
 * team is kept by later routing passes (it is set by a person); a removed one is remembered so the
 * findings do not add it back. A responsible team cannot be added as affected.
 */
export const setAffectedTeams = async (
  deps: RoutingDeps,
  conversationId: string,
  { add = [], remove = [] }: { add?: string[]; remove?: string[] }
): Promise<void> => {
  const { conversations, ownership, request } = deps;
  const { metadata = {} } = await conversations.get(conversationId);
  const roles = readMetadata(metadata);
  const responsible = new Set(responsibleRoles(roles).map(({ team_id: id }) => id));
  const toAdd = [...new Set(add)].filter(
    (slug) => !responsible.has(slug) && !remove.includes(slug)
  );
  const toRemove = new Set(remove);
  const current = affectedRoles(roles);
  const fresh = toAdd.filter((slug) => !current.some(({ team_id: id }) => id === slug));
  if (fresh.length === 0 && !current.some(({ team_id: id }) => toRemove.has(id))) {
    return;
  }
  const now = (deps.now?.() ?? new Date()).toISOString();
  const teams = fresh.length > 0 ? await ownership.listTeams(request) : [];
  const user = ownership.whoAmI?.(request);
  const added = fresh.map((slug): InvestigationTeamRole => ({
    team_id: slug,
    name: nameOf(teams, slug),
    role: 'affected',
    reason: 'person',
    set_by: 'person',
    set_at: now,
    ...(user ? { set_by_user: user } : {}),
  }));
  const kept = roles.team_roles.filter(
    ({ role, team_id: id }) => !(role === 'affected' && toRemove.has(id))
  );
  const nextRoles = [...kept, ...added];
  await conversations.patchMetadata(conversationId, {
    team_roles: serializeTeamRoles(nextRoles),
    affected_teams: affectedRoles({ ...roles, team_roles: nextRoles }).map(({ team_id: id }) => id),
    removed_teams: [
      ...new Set([
        ...roles.removed_teams.filter((slug) => !toAdd.includes(slug)),
        ...[...toRemove].filter((slug) => !responsible.has(slug)),
      ]),
    ],
  });
};

/**
 * A person answers the hand-off. Accepted: the team that owns the cause becomes responsible (a
 * likely cause), and the teams responsible until now stay as affected, with when they stopped.
 * Declined: the offer is dropped. Never done without a person.
 */
export const decideHandover = async (
  deps: RoutingDeps,
  conversationId: string,
  accept: boolean
): Promise<void> => {
  const { conversations, ownership, request } = deps;
  const { metadata = {} } = await conversations.get(conversationId);
  const team = text(metadata.handover_team);
  const service = text(metadata.handover_service);
  if (!accept || !team) {
    await conversations.patchMetadata(conversationId, { handover_team: '', handover_service: '' });
    return;
  }
  const now = (deps.now?.() ?? new Date()).toISOString();
  const teams = await ownership.listTeams(request);
  const roles = readMetadata(metadata);
  const user = ownership.whoAmI?.(request);
  const previous = responsibleRoles(roles)
    .filter(({ team_id: id }) => id !== team)
    .map((role): InvestigationTeamRole => ({
      ...role,
      name: nameOf(teams, role.team_id),
      role: 'affected',
      set_by: 'person',
      set_at: now,
      was_responsible_until: now,
      ...(user ? { set_by_user: user } : {}),
    }));
  const responsible: InvestigationTeamRole = {
    team_id: team,
    name: nameOf(teams, team),
    role: 'responsible',
    reason: 'likely_cause',
    set_by: 'person',
    set_at: now,
    ...(service ? { service } : {}),
    ...(user ? { set_by_user: user } : {}),
  };
  await conversations.patchMetadata(
    conversationId,
    rolePatch(responsible, [
      ...previous,
      ...affectedRoles(roles).filter(
        ({ team_id: id }) => !previous.some(({ team_id: prev }) => prev === id)
      ),
    ])
  );
  await writeTeamChange(conversations, conversationId, team, roles.team);
};

/** The most services an investigation keeps, causal and impacted together. */
const MAX_INVESTIGATION_SERVICES = 50;

/**
 * A person chooses the causal services (the cause, which needs the fix) and the impacted ones
 * (affected by it), as the header shows them. Neither routes: routing reads the alert's own
 * service, so nothing here changes the investigation's teams. A causal service whose accepted
 * owner is not responsible is offered as the hand-off, for a person to accept; an offer about a
 * service no longer causal is dropped. The combined `services` list stays written, for the list's
 * service filter and for readers that predate the two fields; its first entry (the alerted-on
 * service) stays first while it is still listed.
 */
export const setInvestigationServices = async (
  deps: RoutingDeps,
  conversationId: string,
  { causal, impacted }: { causal: string[]; impacted: string[] }
): Promise<void> => {
  const { conversations, ownership, request } = deps;
  const { metadata = {} } = await conversations.get(conversationId);
  const causalServices = splitServices(causal).slice(0, MAX_INVESTIGATION_SERVICES);
  const impactedServices = splitServices(impacted)
    .filter((name) => !causalServices.includes(name))
    .slice(0, MAX_INVESTIGATION_SERVICES - causalServices.length);
  const all = [...impactedServices, ...causalServices];
  const [first] = splitServices(asList(metadata.services));
  const services = first && all.includes(first) ? [first, ...all.filter((n) => n !== first)] : all;

  const patch: Record<string, MetadataFieldValue> = {
    causal_services: causalServices,
    impacted_services: impactedServices,
    services,
    services_set_by_person: true,
  };
  const roles = readMetadata(metadata);
  // The offer is worked out again from the causal services, so one that no longer fits goes.
  if (text(metadata.handover_team)) {
    patch.handover_team = '';
    patch.handover_service = '';
  }
  if (causalServices.length > 0) {
    const teams = await ownership.listTeams(request);
    const responsible = new Set(responsibleRoles(roles).map(({ team_id: id }) => id));
    for (const name of causalServices) {
      const owner = teams.find(
        (team) =>
          team.status !== 'dismissed' &&
          team.services.some((owned) => owned.name === name && isAccepted(owned.status))
      );
      if (owner && !responsible.has(owner.slug) && !roles.removed_teams.includes(owner.slug)) {
        patch.handover_team = owner.slug;
        patch.handover_service = name;
        break;
      }
    }
  }
  await conversations.patchMetadata(conversationId, patch);
};
