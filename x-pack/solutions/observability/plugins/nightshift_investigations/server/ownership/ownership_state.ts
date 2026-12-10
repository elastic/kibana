/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { KEEP_CURRENT_DAYS } from '../../common/ownership/freshness';
import { addLearnedInChange, type LearnedIn } from '../../common/learned_in';
import {
  MAX_ALIASES,
  MAX_HISTORY,
  MAX_NAME_LENGTH,
  MAX_SERVICES_PER_TEAM,
  SERVICE_FIELDS,
  aliasName,
  TEAM_FIELDS,
  isAccepted,
  splitServices,
  teamSlug,
  type FieldMeta,
  type FieldSuggestion,
  type LastSet,
  type Observation,
  type OwnedService,
  type OwnershipStatus,
  type ServiceRecord,
  type Team,
  type TeamDestinations,
} from '../../common/ownership';

export class OwnershipNotFoundError extends Error {}
export class OwnershipValidationError extends Error {}

/** Everything the saved object holds: teams (with the services they own) and ownerless services. */
export interface OwnershipState {
  teams: Team[];
  services: OwnedService[];
}

/** Who is writing, and when. */
export interface WriteContext {
  by: string;
  via: 'ui' | 'api';
  /** The label the caller sent, e.g. `gitops:platform-repo@a1b2c3`. */
  source?: string;
  now: Date;
  /** The Nightshift work making the write; observations and suggestions carry it. */
  learned_in?: LearnedIn;
}

export const newContext = (
  who: { by: string; via: 'ui' | 'api'; source?: string; learned_in?: LearnedIn },
  now: Date = new Date()
): WriteContext => ({ ...who, now });

export const sameService = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

const iso = (ctx: WriteContext) => ctx.now.toISOString();

const toAccepted = (status: OwnershipStatus | undefined): OwnershipStatus =>
  status === 'confirmed' ? 'accepted' : (status ?? 'suggested');

/** Statuses a caller may send; the older `confirmed` means `accepted`. */
export const asStatus = (status: OwnershipStatus | undefined): OwnershipStatus | undefined =>
  status === undefined ? undefined : toAccepted(status);

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

const RANK: Record<string, number> = { accepted: 3, suggested: 2, dismissed: 1 };

const normalizeOwned = (services: OwnedService[]): OwnedService[] => {
  const byName = new Map<string, OwnedService>();
  for (const owned of services) {
    for (const name of splitServices(owned.name)) {
      const next: OwnedService = { ...owned, name, status: toAccepted(owned.status) };
      const seen = byName.get(name);
      if (!seen || RANK[next.status] > RANK[seen.status]) {
        byName.set(name, next);
      }
    }
  }
  return [...byName.values()];
};

/**
 * Upgrades what was stored: `confirmed` is `accepted`, "payment, email" is two services, and the
 * lists every newer field expects exist. Done on read; nothing is written until a change is.
 */
export const normalizeState = (raw: { teams?: Team[]; services?: OwnedService[] }) => {
  const teams = (raw.teams ?? []).map((team) => ({
    ...team,
    status: toAccepted(team.status),
    aliases: team.aliases ?? [],
    history: team.history ?? [],
    services: normalizeOwned(team.services ?? []),
  }));
  return { teams, services: normalizeOwned(raw.services ?? []) } satisfies OwnershipState;
};

// ---------------------------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------------------------

export const findTeam = (state: OwnershipState, slug: string): Team => {
  const team = state.teams.find((t) => t.slug === slug);
  if (!team) {
    throw new OwnershipNotFoundError(`No team "${slug}".`);
  }
  return team;
};

/** A team by slug, by name, or by an alias such as "PagerDuty: Opex Team". */
export const matchTeam = (state: OwnershipState, name: string): Team | undefined => {
  const slug = teamSlug(name);
  if (!slug) {
    return undefined;
  }
  return (
    state.teams.find((t) => t.slug === slug) ??
    state.teams.find((t) =>
      t.aliases.some(
        (alias) => teamSlug(alias) === slug || teamSlug(alias.replace(/^[^:]*:/, '')) === slug
      )
    )
  );
};

/**
 * The team a person or agent means: its slug, else its name or an alias ("Fulfillment" for the
 * team found as `ai-sre-fulfillment`). Throws the same error as `findTeam` when there is none.
 */
export const resolveTeam = (state: OwnershipState, slugOrName: string): Team => {
  const team = state.teams.find((t) => t.slug === slugOrName) ?? matchTeam(state, slugOrName);
  if (!team) {
    throw new OwnershipNotFoundError(`No team "${slugOrName}".`);
  }
  return team;
};

/** Every record of a service: one per team that holds it. */
export const entriesOf = (state: OwnershipState, service: string) =>
  state.teams.flatMap((team) =>
    team.services.filter((s) => sameService(s.name, service)).map((owned) => ({ team, owned }))
  );

export const findStandalone = (state: OwnershipState, service: string) =>
  state.services.find((s) => sameService(s.name, service));

/**
 * The name a service is recorded under: its own, or the service that lists it as another name
 * ("GitHub: checkout-api" on "checkout api (prod)" after the two were linked), so a source seeing
 * the old name again adds to the linked record rather than making a new one.
 */
export const resolveServiceName = (state: OwnershipState, service: string): string => {
  if (entriesOf(state, service).length > 0 || findStandalone(state, service)) {
    return service;
  }
  const wanted = service.trim().toLowerCase();
  const holder = [...state.teams.flatMap((t) => t.services), ...state.services].find((s) =>
    (s.aliases ?? []).some((alias) => aliasName(alias).toLowerCase() === wanted)
  );
  return holder?.name ?? service;
};

/** The record that carries a service's own fields: its accepted owner's entry, else any entry. */
export const serviceRecord = (
  state: OwnershipState,
  service: string
): { team?: Team; owned: OwnedService } | undefined => {
  const entries = entriesOf(state, service);
  const best =
    entries.find(({ owned }) => isAccepted(owned.status)) ??
    entries.find(({ owned }) => owned.status === 'suggested') ??
    entries[0];
  if (best) {
    return best;
  }
  const standalone = findStandalone(state, service);
  return standalone ? { owned: standalone } : undefined;
};

export const toServiceRecord = (state: OwnershipState, name: string): ServiceRecord | undefined => {
  const found = serviceRecord(state, name);
  if (!found) {
    return undefined;
  }
  const entries = entriesOf(state, name);
  const owner =
    entries.find(({ owned }) => isAccepted(owned.status)) ??
    entries.find(({ owned }) => owned.status === 'suggested');
  return {
    ...found.owned,
    id: found.owned.name,
    ...(owner
      ? {
          owner: {
            team: owner.team.slug,
            name: owner.team.name,
            status: owner.owned.status,
          },
        }
      : {}),
    other_owners: entries
      .filter((entry) => entry !== owner)
      .map(({ team, owned }) => ({
        team: team.slug,
        name: team.name,
        status: owned.status,
        ...(owned.source ? { source: owned.source } : {}),
      })),
  };
};

export const allServiceNames = (state: OwnershipState): string[] => [
  ...new Set([
    ...state.teams.flatMap((t) => t.services.map((s) => s.name)),
    ...state.services.map((s) => s.name),
  ]),
];

// ---------------------------------------------------------------------------------------------
// Activity log and provenance
// ---------------------------------------------------------------------------------------------

type Owner = Team | OwnedService;

/** A line in a team's activity log (what the Ownership page shows). */
export const record = (team: Team, ctx: WriteContext, change: string) => {
  team.history = [{ at: iso(ctx), by: ctx.by, change }, ...team.history].slice(0, MAX_HISTORY);
};

const lastSet = (ctx: WriteContext): LastSet => ({
  by: ctx.by,
  via: ctx.via,
  ...(ctx.source ? { source: ctx.source } : {}),
  at: iso(ctx),
});

const metaOf = (owner: Owner, field: string): FieldMeta => {
  owner.meta = owner.meta ?? {};
  owner.meta[field] = owner.meta[field] ?? {};
  return owner.meta[field];
};

/** Notes who created a record and how: the first write wins. */
export const markCreated = (owner: Owner, ctx: WriteContext, source?: string) => {
  if (!owner.created) {
    const label = source ?? ctx.source;
    owner.created = {
      by: ctx.by,
      via: ctx.via,
      ...(label ? { source: label } : {}),
      at: iso(ctx),
    };
  }
};

/** Notes who accepted a record and how: the latest accept wins. */
export const markAccepted = (owner: Owner, ctx: WriteContext) => {
  owner.accepted = { by: ctx.by, via: ctx.via, at: iso(ctx) };
};

/** Notes who set a field and how. */
export const stamp = (owner: Owner, ctx: WriteContext, field: string) => {
  metaOf(owner, field).last_set = lastSet(ctx);
};

// ---------------------------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------------------------

export interface TeamInput {
  name?: string;
  aliases?: string[];
  reached_via?: string;
  destinations?: TeamDestinations;
  slack_channel?: string;
  email?: string;
  pagerduty?: string;
  fallback_team?: string;
  status?: OwnershipStatus;
  source?: string;
}

export const cleanAliases = (aliases: string[] | undefined) =>
  [...new Set((aliases ?? []).map((a) => a.trim()).filter(Boolean))].slice(0, MAX_ALIASES);

const clean = (value: string | undefined) => (value ?? '').trim();

/** Drops pending suggestions the accepted value now matches. */
const reconcile = (owner: Owner, field: string, value: string | readonly string[] | undefined) => {
  if (!owner.suggestions) {
    return;
  }
  const same = (suggested: string) =>
    Array.isArray(value) ? value.includes(suggested) : value === suggested;
  owner.suggestions = owner.suggestions.filter((s) => s.field !== field || !same(s.value));
  if (owner.suggestions.length === 0) {
    delete owner.suggestions;
  }
};

const applyDestinations = (team: Team, destinations: TeamDestinations) => {
  const next: TeamDestinations = {
    ...(destinations.slack_channel?.trim()
      ? { slack_channel: destinations.slack_channel.trim() }
      : {}),
    ...(destinations.pagerduty_routing_key?.trim()
      ? { pagerduty_routing_key: destinations.pagerduty_routing_key.trim() }
      : {}),
  };
  team.destinations = Object.keys(next).length > 0 ? next : undefined;
};

/** Creates the team (from `name`) or updates the given fields. A person or a script writes accepted. */
export const upsertTeam = (
  state: OwnershipState,
  ctx: WriteContext,
  slug: string | undefined,
  input: TeamInput
): Team => {
  const key = slug ?? (input.name ? teamSlug(input.name) : '');
  if (!key) {
    throw new OwnershipValidationError('A team needs a name.');
  }
  let team = state.teams.find((t) => t.slug === key);
  const status = asStatus(input.status);
  // A source that reports a team is who set its values, not the person whose key ran the scan, so
  // nothing is stamped "set in the UI by <person>": the Evidence tab shows the source instead.
  const bySource = Boolean(input.source) && (status === undefined || status === 'suggested');
  const mark = (owner: Owner, field: string) => {
    if (!bySource) {
      stamp(owner, ctx, field);
    }
  };
  if (!team) {
    if (slug !== undefined) {
      throw new OwnershipNotFoundError(`No team "${slug}".`);
    }
    if (!input.name?.trim()) {
      throw new OwnershipValidationError('A new team needs a name.');
    }
    team = {
      slug: key,
      name: input.name.trim().slice(0, MAX_NAME_LENGTH),
      status: status ?? 'accepted',
      ...(input.source ? { source: input.source } : {}),
      aliases: cleanAliases(input.aliases),
      ...(input.reached_via ? { reached_via: input.reached_via.trim() } : {}),
      services: [],
      history: [],
      last_seen_at: iso(ctx),
    };
    state.teams.push(team);
    markCreated(team, ctx, input.source);
    if (isAccepted(team.status)) {
      markAccepted(team, ctx);
    }
    for (const field of TEAM_FIELDS) {
      const value = clean(input[field]);
      if (value) {
        team[field] = value;
        mark(team, field);
      }
    }
    if (input.destinations) {
      applyDestinations(team, input.destinations);
    }
    mark(team, 'name');
    record(team, ctx, `created the team${team.status === 'suggested' ? ' (suggested)' : ''}`);
    return team;
  }

  const changes: string[] = [];
  if (input.name !== undefined && input.name.trim() && input.name.trim() !== team.name) {
    changes.push(`renamed from "${team.name}" to "${input.name.trim()}"`);
    team.name = input.name.trim().slice(0, MAX_NAME_LENGTH);
    mark(team, 'name');
  }
  if (
    input.aliases !== undefined &&
    JSON.stringify(cleanAliases(input.aliases)) !== JSON.stringify(team.aliases)
  ) {
    team.aliases = cleanAliases(input.aliases);
    mark(team, 'aliases');
    changes.push('updated the other names');
  }
  if (input.reached_via !== undefined && input.reached_via.trim() !== team.reached_via) {
    team.reached_via = input.reached_via.trim() || undefined;
    mark(team, 'reached_via');
    changes.push('changed where the team is reached');
  }
  if (input.destinations !== undefined) {
    const was = JSON.stringify(team.destinations ?? null);
    applyDestinations(team, input.destinations);
    if (JSON.stringify(team.destinations ?? null) !== was) {
      mark(team, 'destinations');
      changes.push('changed where its investigations are sent');
    }
  }
  for (const field of TEAM_FIELDS) {
    if (input[field] !== undefined && clean(input[field]) !== (team[field] ?? '')) {
      team[field] = clean(input[field]) || undefined;
      if (!team[field]) {
        delete team[field];
      }
      mark(team, field);
      reconcile(team, field, team[field]);
      changes.push(`changed ${field.replace('_', ' ')}`);
    }
  }
  if (changes.length > 0) {
    record(team, ctx, changes.join('; '));
  }
  if (status !== undefined && status !== team.status) {
    team.status = status;
    mark(team, 'status');
    record(
      team,
      ctx,
      status === 'accepted'
        ? 'confirmed the team'
        : status === 'dismissed'
          ? 'dismissed the team'
          : 'marked the team as suggested'
    );
  }
  return team;
};

export const acceptTeam = (state: OwnershipState, ctx: WriteContext, slug: string): Team => {
  const team = findTeam(state, slug);
  if (isAccepted(team.status)) {
    return team;
  }
  team.status = 'accepted';
  delete team.previously_dismissed;
  stamp(team, ctx, 'status');
  markAccepted(team, ctx);
  record(team, ctx, 'accepted the team');
  return team;
};

export const dismissTeam = (
  state: OwnershipState,
  ctx: WriteContext,
  slug: string,
  source?: string
): Team => {
  const team = findTeam(state, slug);
  team.status = 'dismissed';
  // Remembered per source: the same source does not suggest it again.
  const sources = new Set([...(team.dismissed_sources ?? []), ...(source ? [source] : [])]);
  if (team.source) {
    sources.add(team.source);
  }
  team.dismissed_sources = [...sources];
  stamp(team, ctx, 'status');
  record(team, ctx, 'dismissed the team');
  return team;
};

export const deleteTeamRecord = (state: OwnershipState, slug: string) => {
  findTeam(state, slug);
  state.teams.splice(
    state.teams.findIndex((t) => t.slug === slug),
    1
  );
};

// ---------------------------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------------------------

/**
 * Makes `team` an owner of the services named. An accepted owner replaces other owners; a
 * suggestion is added next to them.
 */
export const setServiceOwner = (
  state: OwnershipState,
  ctx: WriteContext,
  service: string,
  slugOrName: string,
  options: { status?: OwnershipStatus; source?: string } = {}
): Team => {
  const names = splitServices(service);
  if (names.length === 0) {
    throw new OwnershipValidationError('A service needs a name.');
  }
  const status = asStatus(options.status) ?? 'accepted';
  const team = resolveTeam(state, slugOrName);
  const slug = team.slug;
  for (const name of names) {
    if (status === 'accepted') {
      // An accepted owner is the owner: it replaces whoever else held the service.
      for (const other of state.teams) {
        if (other.slug !== slug && other.services.some((s) => sameService(s.name, name))) {
          const dropped = other.services.find((s) => sameService(s.name, name))!;
          other.services = other.services.filter((s) => !sameService(s.name, name));
          if (!team.services.some((s) => sameService(s.name, name)) && dropped.kind) {
            // Its own details travel with it.
            team.services.push({ ...dropped, status: 'accepted', source: 'person' });
          }
          record(other, ctx, `${name} moved to ${team.name}`);
        }
      }
    }
    const existing = team.services.find((s) => sameService(s.name, name));
    const standalone = findStandalone(state, name);
    if (existing) {
      if (status === 'accepted' && !isAccepted(existing.status)) {
        existing.status = 'accepted';
        existing.source = options.source ?? 'person';
        stamp(existing, ctx, 'owner');
        markAccepted(existing, ctx);
        record(team, ctx, `confirmed ${existing.name}`);
      }
    } else {
      if (team.services.length >= MAX_SERVICES_PER_TEAM) {
        throw new OwnershipValidationError(
          `A team can own at most ${MAX_SERVICES_PER_TEAM} services.`
        );
      }
      const source = options.source ?? (status === 'accepted' ? 'person' : undefined);
      const added: OwnedService = {
        ...(standalone ? structuredClone(standalone) : { last_seen_at: iso(ctx) }),
        name,
        status,
        ...(source ? { source } : {}),
      };
      team.services.push(added);
      stamp(added, ctx, 'owner');
      markCreated(added, ctx, source);
      if (status === 'accepted') {
        markAccepted(added, ctx);
      }
      team.services.sort((a, b) => a.name.localeCompare(b.name));
      record(team, ctx, `${status === 'accepted' ? 'added' : 'suggested'} ${name}`);
    }
    if (standalone) {
      state.services = state.services.filter((s) => s !== standalone);
    }
  }
  if (status === 'accepted') {
    confirmOwnerTeam(state, ctx, team);
  }
  return team;
};

/**
 * Accepting an owner link confirms the rest of it: a suggested team that owns a service a person
 * confirmed is a real team, so it is accepted too, by the same person at the same time.
 */
const confirmOwnerTeam = (state: OwnershipState, ctx: WriteContext, team: Team) => {
  if (!isAccepted(team.status)) {
    acceptTeam(state, ctx, team.slug);
  }
};

/** Accepts a team's suggested ownership of a service. */
export const acceptServiceOwner = (
  state: OwnershipState,
  ctx: WriteContext,
  slug: string,
  service: string
): Team => {
  const team = resolveTeam(state, slug);
  const owned = team.services.find((s) => sameService(s.name, service));
  if (!owned) {
    throw new OwnershipNotFoundError(`${team.name} does not list ${service}.`);
  }
  owned.status = 'accepted';
  owned.source = 'person';
  delete owned.previously_dismissed;
  stamp(owned, ctx, 'owner');
  markAccepted(owned, ctx);
  // Accepting settles the service: other teams' entries for it are dropped.
  for (const other of state.teams) {
    if (other.slug !== slug && other.services.some((s) => sameService(s.name, service))) {
      other.services = other.services.filter((s) => !sameService(s.name, service));
      record(other, ctx, `${service} moved to ${team.name}`);
    }
  }
  record(team, ctx, `confirmed ${owned.name}`);
  confirmOwnerTeam(state, ctx, team);
  return team;
};

/** "Not ours": the team's suggested ownership is kept as dismissed, so it is not suggested again. */
export const dismissServiceOwner = (
  state: OwnershipState,
  ctx: WriteContext,
  slug: string,
  service: string
): Team => {
  const team = findTeam(state, slug);
  const owned = team.services.find((s) => sameService(s.name, service));
  if (!owned) {
    throw new OwnershipNotFoundError(`${team.name} does not list ${service}.`);
  }
  owned.status = 'dismissed';
  owned.dismissed_sources = [
    ...new Set([...(owned.dismissed_sources ?? []), ...(owned.source ? [owned.source] : [])]),
  ];
  stamp(owned, ctx, 'owner');
  record(team, ctx, `dismissed ${owned.name}`);
  return team;
};

export const removeService = (
  state: OwnershipState,
  ctx: WriteContext,
  slug: string,
  service: string
): Team => {
  const team = findTeam(state, slug);
  const before = team.services.length;
  team.services = team.services.filter((s) => !sameService(s.name, service));
  if (team.services.length !== before) {
    record(team, ctx, `removed ${service}`);
  }
  return team;
};

export interface ServiceInput {
  name?: string;
  kind?: OwnedService['kind'];
  telemetry_names?: string[];
  /** The owning team's slug. */
  team?: string;
  status?: OwnershipStatus;
  source?: string;
}

/** Applies kind and telemetry names to the record that holds them, noting who set them. */
const applyServiceFields = (
  ctx: WriteContext,
  found: { team?: Team; owned: OwnedService },
  input: ServiceInput
) => {
  const target = found.owned;
  const changes: string[] = [];
  if (input.kind !== undefined && input.kind !== target.kind) {
    target.kind = input.kind;
    stamp(target, ctx, 'kind');
    reconcile(target, 'kind', input.kind);
    changes.push(`set the kind of ${target.name} to ${input.kind}`);
  }
  if (input.telemetry_names !== undefined) {
    const names = [...new Set(input.telemetry_names.map((n) => n.trim()).filter(Boolean))];
    target.telemetry_names = names;
    stamp(target, ctx, 'telemetry_names');
    reconcile(target, 'telemetry_names', names);
    changes.push(`set the telemetry names of ${target.name}`);
  }
  if (changes.length > 0 && found.team) {
    record(found.team, ctx, changes.join('; '));
  }
};

/** Creates a service (owned when `team` is given, standalone otherwise). Accepted unless it says otherwise. */
export const createService = (
  state: OwnershipState,
  ctx: WriteContext,
  input: ServiceInput
): ServiceRecord => {
  const [name] = splitServices(input.name);
  if (!name) {
    throw new OwnershipValidationError('A service needs a name.');
  }
  const status = asStatus(input.status) ?? 'accepted';
  if (input.team) {
    setServiceOwner(state, ctx, name, input.team, { status, source: input.source });
  } else if (!serviceRecord(state, name)) {
    const service: OwnedService = { name, status, last_seen_at: iso(ctx) };
    if (input.source) {
      service.source = input.source;
    }
    state.services.push(service);
    stamp(service, ctx, 'name');
    markCreated(service, ctx, input.source);
    if (status === 'accepted') {
      markAccepted(service, ctx);
    }
  }
  applyServiceFields(ctx, serviceRecord(state, name)!, input);
  return toServiceRecord(state, name)!;
};

/** Patches a service: kind, telemetry names, and (with `team`) its owner. */
export const patchService = (
  state: OwnershipState,
  ctx: WriteContext,
  id: string,
  input: ServiceInput
): ServiceRecord => {
  const [name] = splitServices(id);
  const found = name ? serviceRecord(state, name) : undefined;
  if (!found) {
    throw new OwnershipNotFoundError(`No service "${id}".`);
  }
  if (input.team) {
    setServiceOwner(state, ctx, name, input.team, {
      status: input.status ?? 'accepted',
      source: input.source,
    });
  }
  applyServiceFields(ctx, serviceRecord(state, name)!, input);
  return toServiceRecord(state, name)!;
};

export const acceptStandaloneService = (state: OwnershipState, ctx: WriteContext, id: string) => {
  const service = findStandalone(state, id);
  if (!service) {
    throw new OwnershipNotFoundError(`No service "${id}".`);
  }
  service.status = 'accepted';
  delete service.previously_dismissed;
  stamp(service, ctx, 'status');
  markAccepted(service, ctx);
};

export const dismissStandaloneService = (
  state: OwnershipState,
  ctx: WriteContext,
  id: string,
  source?: string
) => {
  const service = findStandalone(state, id);
  if (!service) {
    throw new OwnershipNotFoundError(`No service "${id}".`);
  }
  service.status = 'dismissed';
  service.dismissed_sources = [
    ...new Set([
      ...(service.dismissed_sources ?? []),
      ...(source ? [source] : []),
      ...(service.source ? [service.source] : []),
    ]),
  ];
  stamp(service, ctx, 'status');
};

// ---------------------------------------------------------------------------------------------
// Field suggestions
// ---------------------------------------------------------------------------------------------

const findSuggestion = (owner: Owner, id: string): FieldSuggestion => {
  const suggestion = owner.suggestions?.find((s) => s.id === id);
  if (!suggestion) {
    throw new OwnershipNotFoundError(`No suggestion "${id}".`);
  }
  return suggestion;
};

const removeSuggestion = (owner: Owner, id: string) => {
  owner.suggestions = (owner.suggestions ?? []).filter((s) => s.id !== id);
  if (owner.suggestions.length === 0) {
    delete owner.suggestions;
  }
};

/** Accepts a suggested field value: the value is set as an edit by the person who accepted. */
export const acceptFieldSuggestion = (
  state: OwnershipState,
  ctx: WriteContext,
  target: { team: Team } | { team?: Team; service: OwnedService },
  id: string
) => {
  const owner: Owner = 'service' in target ? target.service : target.team;
  const suggestion = findSuggestion(owner, id);
  if ('service' in target) {
    const service = target.service;
    if (suggestion.field === 'owner') {
      const newOwner = matchTeam(state, suggestion.value);
      if (!newOwner) {
        throw new OwnershipValidationError(
          `No team "${suggestion.value}" to move ${service.name} to.`
        );
      }
      removeSuggestion(owner, id);
      setServiceOwner(state, ctx, service.name, newOwner.slug, { status: 'accepted' });
      return;
    }
    if (suggestion.field === 'kind') {
      applyServiceFields(
        ctx,
        { team: target.team, owned: service },
        { kind: suggestion.value as OwnedService['kind'] }
      );
    } else if (suggestion.field === 'telemetry_names') {
      applyServiceFields(
        ctx,
        { team: target.team, owned: service },
        { telemetry_names: [...(service.telemetry_names ?? []), suggestion.value] }
      );
    }
  } else {
    const team = target.team;
    const field = suggestion.field as (typeof TEAM_FIELDS)[number];
    team[field] = suggestion.value;
    stamp(team, ctx, field);
    record(team, ctx, `accepted ${field.replace('_', ' ')} ${suggestion.value}`);
  }
  removeSuggestion(owner, id);
  for (const field of [...TEAM_FIELDS, ...SERVICE_FIELDS]) {
    reconcile(owner, field, (owner as unknown as Record<string, string | string[]>)[field]);
  }
};

/** "Keep current": drops the suggestion and silences that source's value for 90 days. */
export const dismissFieldSuggestion = (ctx: WriteContext, owner: Owner, id: string) => {
  const suggestion = findSuggestion(owner, id);
  removeSuggestion(owner, id);
  const meta = metaOf(owner, suggestion.field);
  const until = new Date(ctx.now.getTime() + KEEP_CURRENT_DAYS * 86_400_000).toISOString();
  meta.keep_current = [
    ...(meta.keep_current ?? []).filter(
      (kept) => !(kept.source === suggestion.source && kept.value === suggestion.value)
    ),
    { source: suggestion.source, value: suggestion.value, until },
  ];
};

/** Keeps the latest thing a source reported for a field. */
export const addObservation = (
  owner: Owner,
  ctx: WriteContext,
  field: string,
  observation: {
    value: string;
    source: string;
    evidence?: string;
    evidence_source?: string;
    connector_id?: string;
    connector_name?: string;
    summary?: string;
    url?: string;
  }
) => {
  const meta = metaOf(owner, field);
  const next: Observation = {
    value: observation.value,
    source: observation.source,
    seen_at: iso(ctx),
    ...(observation.evidence ? { evidence: observation.evidence } : {}),
    ...(observation.evidence_source ? { evidence_source: observation.evidence_source } : {}),
    ...(observation.connector_id ? { connector_id: observation.connector_id } : {}),
    ...(observation.connector_name ? { connector_name: observation.connector_name } : {}),
    ...(observation.summary ? { summary: observation.summary } : {}),
    ...(observation.url ? { url: observation.url } : {}),
    ...(ctx.learned_in ? { learned_in: ctx.learned_in } : {}),
  };
  meta.observation = next;
  // One per reporter and system: another source's evidence stays, the same source's is replaced.
  const sameSource = (o: Observation) =>
    o.source === next.source && (o.evidence_source ?? '') === (next.evidence_source ?? '');
  meta.by_source = [next, ...(meta.by_source ?? []).filter((o) => !sameSource(o))].slice(
    0,
    MAX_OBSERVATIONS_BY_SOURCE
  );
};

const MAX_OBSERVATIONS_BY_SOURCE = 10;

export const upsertSuggestion = (
  owner: Owner,
  ctx: WriteContext,
  field: string,
  value: string,
  source: string,
  evidence?: string,
  extra: {
    evidence_source?: string;
    summary?: string;
    connector_id?: string;
    connector_name?: string;
    url?: string;
  } = {}
): FieldSuggestion => {
  const existing = owner.suggestions?.find((s) => s.field === field && s.source === source);
  if (existing) {
    existing.value = value;
    existing.seen_at = iso(ctx);
    if (evidence) {
      existing.evidence = evidence;
    }
    if (extra.evidence_source) {
      existing.evidence_source = extra.evidence_source;
    }
    if (extra.connector_id) {
      existing.connector_id = extra.connector_id;
    }
    if (extra.connector_name) {
      existing.connector_name = extra.connector_name;
    }
    if (extra.summary) {
      existing.summary = extra.summary;
    }
    if (extra.url) {
      existing.url = extra.url;
    }
    if (ctx.learned_in) {
      existing.learned_in = ctx.learned_in;
    }
    return existing;
  }
  const suggestion: FieldSuggestion = {
    id: randomUUID(),
    field,
    value,
    source,
    ...(evidence ? { evidence } : {}),
    ...(extra.evidence_source ? { evidence_source: extra.evidence_source } : {}),
    ...(extra.connector_id ? { connector_id: extra.connector_id } : {}),
    ...(extra.connector_name ? { connector_name: extra.connector_name } : {}),
    ...(extra.summary ? { summary: extra.summary } : {}),
    ...(extra.url ? { url: extra.url } : {}),
    seen_at: iso(ctx),
    ...(ctx.learned_in ? { learned_in: ctx.learned_in } : {}),
  };
  owner.suggestions = [...(owner.suggestions ?? []), suggestion];
  return suggestion;
};

// ---------------------------------------------------------------------------------------------
// Learned in
// ---------------------------------------------------------------------------------------------

/**
 * Fields that are only the Learned in stamp itself. `last_seen_at` / `seen_at` are *not* ignored:
 * a scan that re-sights a service must stamp that run so Learned in counts match what was found
 * (otherwise "44 services" and a filter count of 2 diverge).
 */
const VOLATILE_KEYS = new Set(['learned_in', 'learned_in_changes']);
const comparable = (value: unknown) =>
  JSON.stringify(value, (key, inner) => (VOLATILE_KEYS.has(key) ? undefined : inner));

/** Each team (without its services) and each service (all its entries), as comparable text. */
export const snapshotRecords = (state: OwnershipState): Map<string, string> => {
  const records = new Map<string, string>();
  const addService = (owned: OwnedService, holder?: string) => {
    const key = `service:${owned.name}`;
    records.set(key, `${records.get(key) ?? ''}|${holder ?? ''}:${comparable(owned)}`);
  };
  for (const team of state.teams) {
    const { services, ...rest } = team;
    records.set(`team:${team.slug}`, comparable(rest));
    services.forEach((owned) => addService(owned, team.slug));
  }
  state.services.forEach((owned) => addService(owned));
  return records;
};

/**
 * Marks every team and service the write created, changed or re-sighted with the work that did
 * it: its `learned_in`, and a created or updated entry in `learned_in_changes`.
 */
export const stampLearnedIn = (
  state: OwnershipState,
  before: Map<string, string>,
  learnedIn: LearnedIn
): void => {
  const after = snapshotRecords(state);
  const changeOf = (key: string) =>
    !before.has(key) ? 'created' : before.get(key) !== after.get(key) ? 'updated' : undefined;
  const mark = (record: Team | OwnedService, change: 'created' | 'updated') => {
    record.learned_in = learnedIn;
    record.learned_in_changes = addLearnedInChange(record.learned_in_changes, learnedIn, change);
  };
  for (const team of state.teams) {
    const teamChange = changeOf(`team:${team.slug}`);
    if (teamChange) {
      mark(team, teamChange);
    }
    for (const owned of team.services) {
      const change = changeOf(`service:${owned.name}`);
      if (change) {
        mark(owned, change);
      }
    }
  }
  for (const owned of state.services) {
    const change = changeOf(`service:${owned.name}`);
    if (change) {
      mark(owned, change);
    }
  }
};
