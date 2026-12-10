/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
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
import { applyOwnership, asList, type OwnershipConversations } from './apply_ownership';
import type { OwnershipClient } from './ownership_client';
import { resolveRouting, unconfirmedOwnerSuggestion } from './routing';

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
  const causalServices = splitServices(asList(metadata.causal_services));
  // The services the investigation lists, plus the ones the agent recorded as impacted.
  const otherServices = splitServices([
    ...asList(metadata.impacted_services),
    ...asList(metadata.services),
  ]);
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
    // Where the problem originates: its owner is suggested as responsible, ahead of the alerted
    // service's; without one, the first other service's owner is.
    causalServices,
    suggestFor: causalServices[0] ?? otherServices[0],
  });
  const [subject] = splitServices(subjects);
  const service = live.service ?? subject;
  // An unconfirmed owner stays even when that team is already listed: the "?" asks someone to
  // confirm the link, it does not ask to add the team again. Also cover person-added affected
  // roles whose service was not in the live impact list, so the evidence flyout still gets the
  // source and link from the ownership record.
  const fromStoredAffected = affected.flatMap((role) => {
    const named = role.service?.trim().toLowerCase();
    if (!named || responsible.some(({ team_id: id }) => id === role.team_id)) {
      return [];
    }
    if (
      live.suggestedAffected.some(
        ({ team, service: svc }) => team === role.team_id && svc === named
      ) ||
      live.suggested.some(({ team }) => team === role.team_id)
    ) {
      return [];
    }
    const found = unconfirmedOwnerSuggestion({
      teams,
      service: named,
      teamSlug: role.team_id,
      removed: roles.removed_teams,
    });
    return found ? [found] : [];
  });
  const suggestedAffected = [...live.suggestedAffected, ...fromStoredAffected].filter(
    ({ team }, index, all) =>
      !responsible.some(({ team_id: id }) => id === team) &&
      !live.suggested.some(({ team: id }) => id === team) &&
      all.findIndex((item) => item.team === team) === index
  );
  // A confirmed owner found after the run is impacted, not a "may own" suggestion.
  const offeredAffected = live.affected.filter(
    (role) =>
      !affected.some(({ team_id: id }) => id === role.team_id) &&
      !responsible.some(({ team_id: id }) => id === role.team_id) &&
      !live.suggested.some(({ team }) => team === role.team_id) &&
      !suggestedAffected.some(({ team }) => team === role.team_id)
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
    // Still surface owners of impacted services as affected when the investigation is already
    // routed — otherwise Impacted teams stays empty after causal/impacted services are set.
    return {
      state,
      service,
      responsible,
      affected: [...affected, ...offeredAffected],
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
    affected: [...affected, ...offeredAffected],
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
  {
    team,
    add,
    remove,
    service,
    confirmLink = false,
  }: {
    /** Makes this the only responsible team. Use `add` and `remove` to change one at a time. */
    team?: string;
    add?: string[];
    remove?: string[];
    service?: string;
    confirmLink?: boolean;
  }
): Promise<void> => {
  const { conversations, ownership, request } = deps;
  if (add !== undefined || remove !== undefined) {
    return changeResponsibleTeams(deps, conversationId, { add, remove, service, confirmLink });
  }
  if (!team) {
    return;
  }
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
 * A person adds or removes responsible teams, keeping the others: an investigation can have several
 * (the owners of every causal service). `team` stays the first of them, for readers that know one.
 * Removing a team remembers it, so the rules do not add it back; adding it again forgets that.
 */
const changeResponsibleTeams = async (
  deps: RoutingDeps,
  conversationId: string,
  {
    add = [],
    remove = [],
    service,
    confirmLink,
  }: { add?: string[]; remove?: string[]; service?: string; confirmLink?: boolean }
): Promise<void> => {
  const { conversations, ownership, request } = deps;
  const now = (deps.now?.() ?? new Date()).toISOString();
  const [name] = service ? splitServices(service) : [];
  const toAdd = [...new Set(add)].filter((slug) => !remove.includes(slug));
  if (confirmLink && name && toAdd.length > 0) {
    await ownership.setServiceOwner(request, name, toAdd[0], { status: 'accepted' });
  }
  const [{ metadata = {} }, teams] = await Promise.all([
    conversations.get(conversationId),
    ownership.listTeams(request),
  ]);
  const roles = readMetadata(metadata);
  const user = ownership.whoAmI?.(request);
  const toRemove = new Set(remove);
  const kept = responsibleRoles(roles).filter(({ team_id: id }) => !toRemove.has(id));
  const added = toAdd
    .filter((slug) => !kept.some(({ team_id: id }) => id === slug))
    .map((slug): InvestigationTeamRole => ({
      team_id: slug,
      name: nameOf(teams, slug),
      role: 'responsible',
      reason: name && slug === toAdd[0] ? 'alerted_on' : 'person',
      set_by: 'person',
      set_at: now,
      ...(name && slug === toAdd[0] ? { service: name } : {}),
      ...(user ? { set_by_user: user } : {}),
    }));
  const responsible = [...kept, ...added];
  const responsibleIds = new Set(responsible.map(({ team_id: id }) => id));
  const affected = affectedRoles(roles).filter(({ team_id: id }) => !responsibleIds.has(id));
  const slugs = responsible.map(({ team_id: id }) => id);
  await conversations.patchMetadata(conversationId, {
    team: slugs[0] ?? '',
    teams: slugs,
    team_status: 'confirmed',
    team_source: 'person',
    team_set_by_person: true,
    routing: 'person',
    suggested_owners: [],
    handover_team: '',
    handover_service: '',
    team_roles: serializeTeamRoles([...responsible, ...affected]),
    affected_teams: affected.map(({ team_id: id }) => id),
    removed_teams: [
      ...new Set([
        ...roles.removed_teams.filter((slug) => !toAdd.includes(slug)),
        ...remove.filter((slug) => !responsibleIds.has(slug)),
      ]),
    ],
  });
  await writeTeamChange(conversations, conversationId, slugs[0] ?? '', roles.team);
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

/**
 * A person accepted `team` as the owner of `service` (from the services pages, a flyout or an
 * investigation): the open investigations that concern the service are routed again, so a causal
 * or alerted-on service's owner becomes responsible and an impacted service's owner is told. A
 * team a person chose is left alone. It never fails the accept: a failure is only logged.
 */
export const onOwnerAccepted = async ({
  reapply,
  request,
  service,
  logger,
}: {
  reapply: (
    request: KibanaRequest,
    services: string[],
    options: { openOnly: boolean; clearWhenUnowned: boolean }
  ) => Promise<unknown>;
  request: KibanaRequest;
  service: string;
  team?: string;
  logger?: Pick<Logger, 'warn'>;
}): Promise<void> => {
  try {
    await reapply(request, [service], { openOnly: true, clearWhenUnowned: false });
  } catch (error) {
    logger?.warn(
      `Could not update the investigations of ${service} after its owner was accepted: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

/** The most services an investigation keeps, causal and impacted together. */
const MAX_INVESTIGATION_SERVICES = 50;

/**
 * A person chooses the causal services (the cause, which needs the fix) and the impacted ones
 * (affected by it), as the header shows them. Does not auto-route: only an accepted owner that a
 * person confirms becomes Responsible. After writing the lists, refreshes ownership roles so
 * Impacted teams fill from owners of the impacted services, and a causal accepted owner that is
 * not yet responsible is offered as the hand-off.
 */
export const setInvestigationServices = async (
  deps: RoutingDeps,
  conversationId: string,
  { causal, impacted }: { causal: string[]; impacted: string[] }
): Promise<void> => {
  const { conversations, ownership, request, alertServices } = deps;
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
  const teams = await ownership.listTeams(request);
  if (causalServices.length > 0) {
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

  // Fill Impacted (affected) teams from owners of the impacted services; never auto-route.
  const subjects = await alertServices(conversationId);
  const [servicesList, fallbackTeam] = await Promise.all([
    ownership.listServices(request).catch(() => []),
    ownership.getFallbackTeam(request).catch(() => undefined),
  ]);
  await applyOwnership({
    conversations,
    conversationId,
    subjectServices: subjects,
    impactServices: impactedServices,
    teams,
    knownServices: servicesList.map(({ name }) => name),
    fallbackTeam,
  });
};
