/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SERVICE_FIELDS,
  MAX_NAME_LENGTH,
  MAX_SERVICE_LOCATIONS,
  MAX_SUMMARY_LENGTH,
  TEAM_FIELDS,
  isAccepted,
  normalizeEvidenceSource,
  splitServices,
  teamSlug,
  type OwnedService,
  type ServiceLocation,
  type Team,
} from '../../common/ownership';
import {
  OwnershipValidationError,
  addObservation,
  markCreated,
  entriesOf,
  findStandalone,
  cleanAliases,
  matchTeam,
  record,
  resolveServiceName,
  serviceRecord,
  upsertSuggestion,
  upsertTeam,
  type OwnershipState,
  type WriteContext,
} from './ownership_state';

export interface ObservationInput {
  entity: 'team' | 'service';
  name: string;
  field?: string;
  value?: string;
  /** Who saw it: PagerDuty, Rootly, an investigation, an agent's name, or a person. */
  source: string;
  evidence?: string;
  /** The system the evidence was read in (github, elasticsearch, rootly...); unknown ids are dropped. */
  evidence_source?: string;
  /** The sandbox connector that produced this observation. */
  connector_id?: string;
  connector_name?: string;
  /** A short line saying what was seen, under 120 characters. */
  summary?: string;
  /** A link to the evidence in its system (an http(s) address); anything else is dropped. */
  url?: string;
  /**
   * Other names the team goes by in this source (a GitHub team slug). A team found only by one of
   * them is the same team; when nobody has confirmed it yet it takes this input's name.
   */
  aliases?: string[];
  /**
   * Facts read from the data about a service (the data scan): where it runs, and observations of
   * other things it was seen with (environments, version, what it calls). Kept as observations
   * with this input's source and evidence; never suggestions, never a change a person made.
   */
  facts?: ServiceFacts;
}

export interface ServiceFacts {
  /** Replaces what an earlier data scan saw; capped at MAX_SERVICE_LOCATIONS. */
  locations?: ServiceLocation[];
  /** One observation per field, e.g. `{ field: 'runs_in', value: 'namespace payments' }`. */
  observations?: Array<{ field: string; value: string; summary?: string; evidence?: string }>;
}

/** What the record keeps beside the evidence text: the system, connector, and a short line. */
const sourceDetails = (
  input: Pick<
    ObservationInput,
    'evidence_source' | 'summary' | 'connector_id' | 'connector_name' | 'url'
  >
) => {
  const evidenceSource = normalizeEvidenceSource(input.evidence_source);
  const summary = input.summary?.trim().slice(0, MAX_SUMMARY_LENGTH);
  const connectorId = input.connector_id?.trim();
  const connectorName = input.connector_name?.trim();
  const url = input.url?.trim();
  return {
    ...(url && /^https?:\/\/\S+$/i.test(url) && url.length <= 500 ? { url } : {}),
    ...(evidenceSource ? { evidence_source: evidenceSource } : {}),
    ...(connectorId ? { connector_id: connectorId } : {}),
    ...(connectorName ? { connector_name: connectorName } : {}),
    ...(summary ? { summary } : {}),
  };
};

export interface ObservationResult {
  /**
   * suggested: a suggestion is waiting for a person. unchanged: it agrees with what is accepted.
   * ignored: it was dismissed from this source before, or kept current.
   */
  status: 'suggested' | 'unchanged' | 'ignored';
  suggestion_id?: string;
  /** A record the observation created, as a suggestion. */
  created?: 'team' | 'service';
}

type Owner = Team | OwnedService;

const silenced = (owner: Owner, field: string, source: string, value: string, now: Date) =>
  (owner.meta?.[field]?.keep_current ?? []).some(
    (kept) =>
      kept.source === source && kept.value === value && Date.parse(kept.until) > now.getTime()
  );

/**
 * Notes a source reporting a value for a field, and suggests it when it differs from what is
 * accepted. Never changes an accepted value.
 */
const observeField = (
  owner: Owner,
  ctx: WriteContext,
  field: string,
  current: string | readonly string[] | undefined,
  input: ObservationInput & { value: string }
): ObservationResult => {
  const details = sourceDetails(input);
  addObservation(owner, ctx, field, { ...input, ...details });
  const agrees = Array.isArray(current) ? current.includes(input.value) : current === input.value;
  if (agrees) {
    // A suggestion this agrees with is moot.
    owner.suggestions = (owner.suggestions ?? []).filter(
      (s) => !(s.field === field && s.value === input.value)
    );
    if (owner.suggestions.length === 0) {
      delete owner.suggestions;
    }
    return { status: 'unchanged' };
  }
  if (silenced(owner, field, input.source, input.value, ctx.now)) {
    return { status: 'ignored' };
  }
  const suggestion = upsertSuggestion(
    owner,
    ctx,
    field,
    input.value,
    input.source,
    input.evidence,
    details
  );
  return { status: 'suggested', suggestion_id: suggestion.id };
};

const reopen = (owner: Owner, source: string): boolean => {
  if (owner.status !== 'dismissed') {
    return true;
  }
  if (owner.dismissed_sources?.includes(source)) {
    return false;
  }
  // A new source sees it again: back to suggested, with a note that it was dismissed before.
  owner.status = 'suggested';
  owner.previously_dismissed = true;
  return true;
};

const requireField = (field: string | undefined, allowed: readonly string[], entity: string) => {
  if (field !== undefined && !allowed.includes(field)) {
    throw new OwnershipValidationError(
      `${entity} fields that can be reported: ${allowed.join(', ')}.`
    );
  }
};

/**
 * The team an observation names. One found only through an alias is the same team, and while it is
 * still a suggestion it takes the name the source gives it (a display name beats a slug). Aliases
 * the source gave are kept, so the next observation finds the team by either name.
 */
const teamForObservation = (
  state: OwnershipState,
  ctx: WriteContext,
  name: string,
  aliases: string[] | undefined,
  source: string
): Team | undefined => {
  const wanted = cleanAliases(aliases);
  let team = matchTeam(state, name);
  if (!team) {
    for (const alias of wanted) {
      const found = matchTeam(state, alias);
      if (found) {
        if (found.status === 'suggested' && found.name !== name.trim()) {
          const previous = found.name;
          found.name = name.trim().slice(0, MAX_NAME_LENGTH);
          wanted.push(previous, found.name);
          record(found, ctx, `renamed from ${previous}${source ? ` by ${source}` : ''}`);
        }
        team = found;
        break;
      }
    }
  }
  if (team && wanted.length > 0) {
    const merged = cleanAliases([...team.aliases, ...wanted]).filter(
      (alias) => teamSlug(alias) !== team!.slug
    );
    if (merged.length !== team.aliases.length) {
      team.aliases = merged;
    }
  }
  return team;
};

const observeTeam = (state: OwnershipState, ctx: WriteContext, input: ObservationInput) => {
  requireField(input.field, TEAM_FIELDS, 'Team');
  const slug = teamSlug(input.name);
  if (!slug) {
    throw new OwnershipValidationError('A team needs a name.');
  }
  let team = teamForObservation(state, ctx, input.name, input.aliases, input.source);
  let created: 'team' | undefined;
  if (!team) {
    team = upsertTeam(state, ctx, undefined, {
      name: input.name,
      status: 'suggested',
      source: input.source,
      aliases: input.aliases,
    });
    created = 'team';
  } else if (!reopen(team, input.source)) {
    return { status: 'ignored' } as ObservationResult;
  }
  team.last_seen_at = ctx.now.toISOString();
  if (input.field === undefined || input.value === undefined) {
    return {
      status: created ? 'suggested' : 'unchanged',
      suggestion_id: team.slug,
      ...(created ? { created } : {}),
    } as ObservationResult;
  }
  const field = input.field as (typeof TEAM_FIELDS)[number];
  const result = observeField(team, ctx, field, team[field], {
    ...input,
    value: input.value.trim(),
  });
  return { ...result, ...(created ? { created } : {}) };
};

/** A source says `teamName` owns `service`. */
export const observeOwner = (
  state: OwnershipState,
  ctx: WriteContext,
  seenAs: string,
  teamName: string,
  source: string,
  evidence?: string,
  extra: Pick<
    ObservationInput,
    'evidence_source' | 'summary' | 'connector_id' | 'connector_name' | 'aliases' | 'url'
  > = {}
): ObservationResult & { linked?: boolean } => {
  const details = sourceDetails(extra);
  const service = resolveServiceName(state, seenAs);
  let team = teamForObservation(state, ctx, teamName, extra.aliases, source);
  let created: 'team' | undefined;
  if (!team) {
    team = upsertTeam(state, ctx, undefined, {
      name: teamName,
      status: 'suggested',
      source,
      aliases: extra.aliases,
    });
    created = 'team';
  }
  // The source named the team, so the team keeps what was read and where: its Evidence tab shows
  // "Known as X in GitHub" with the link, not just that something created it.
  if (evidence || extra.url) {
    addObservation(team, ctx, 'name', { value: team.name, source, evidence, ...details });
  }
  const entries = entriesOf(state, service);
  const accepted = entries.find(({ owned }) => isAccepted(owned.status));
  const mine = entries.find(({ team: t }) => t.slug === team!.slug);
  if (mine) {
    if (!reopen(mine.owned, source)) {
      return { status: 'ignored' };
    }
    mine.owned.last_seen_at = ctx.now.toISOString();
    addObservation(mine.owned, ctx, 'owner', { value: team.name, source, evidence, ...details });
    return { status: isAccepted(mine.owned.status) ? 'unchanged' : 'suggested' };
  }
  if (accepted) {
    // Someone else owns it: the owner field of that record gets a suggestion to move.
    const result = observeField(accepted.owned, ctx, 'owner', accepted.team.name, {
      entity: 'service',
      name: service,
      field: 'owner',
      value: team.name,
      source,
      evidence,
      ...extra,
    });
    return { ...result, ...(created ? { created } : {}) };
  }
  if (team.services.length >= 500) {
    return { status: 'ignored' };
  }
  const standalone = findStandalone(state, service);
  const owned: OwnedService = {
    ...(standalone ?? {}),
    name: service,
    status: 'suggested',
    source,
    last_seen_at: ctx.now.toISOString(),
  };
  markCreated(owned, ctx, source);
  team.services.push(owned);
  team.services.sort((a, b) => a.name.localeCompare(b.name));
  addObservation(owned, ctx, 'owner', { value: team.name, source, evidence, ...details });
  if (standalone) {
    state.services = state.services.filter((s) => s !== standalone);
  }
  record(team, ctx, `suggested ${service}${source ? ` from ${source}` : ''}`);
  return { status: 'suggested', suggestion_id: `${team.slug}/${service}`, linked: true };
};

/** Names of fact fields: never one of the fields a person sets or a source suggests. */
const FACT_FIELD = /^[a-z][a-z0-9_]{0,39}$/;

const applyFacts = (owned: OwnedService, ctx: WriteContext, input: ObservationInput) => {
  const { locations, observations } = input.facts!;
  if (locations) {
    const kept = locations.slice(0, MAX_SERVICE_LOCATIONS);
    if (kept.length > 0) {
      owned.locations = kept;
    } else {
      delete owned.locations;
    }
  }
  const details = sourceDetails(input);
  for (const fact of observations ?? []) {
    const factValue = fact.value.trim();
    if (
      !factValue ||
      !FACT_FIELD.test(fact.field) ||
      (SERVICE_FIELDS as readonly string[]).includes(fact.field)
    ) {
      continue;
    }
    addObservation(owned, ctx, fact.field, {
      value: factValue.slice(0, 500),
      source: input.source,
      evidence: fact.evidence ?? input.evidence,
      ...details,
      ...(fact.summary ? { summary: fact.summary.slice(0, MAX_SUMMARY_LENGTH) } : {}),
    });
  }
};

const observeService = (state: OwnershipState, ctx: WriteContext, input: ObservationInput) => {
  requireField(input.field, SERVICE_FIELDS, 'Service');
  const [seenAs] = splitServices(input.name);
  if (!seenAs) {
    throw new OwnershipValidationError('A service needs a name.');
  }
  const name = resolveServiceName(state, seenAs);
  const value = input.value?.trim();
  if (input.field === 'owner') {
    if (!value) {
      throw new OwnershipValidationError('An owner observation needs the team as its value.');
    }
    return observeOwner(state, ctx, name, value, input.source, input.evidence, input);
  }
  let found = serviceRecord(state, name);
  let created: 'service' | undefined;
  if (!found) {
    const service: OwnedService = {
      name,
      status: 'suggested',
      source: input.source,
      last_seen_at: ctx.now.toISOString(),
    };
    markCreated(service, ctx, input.source);
    state.services.push(service);
    found = { owned: service };
    created = 'service';
  } else if (!reopen(found.owned, input.source)) {
    return { status: 'ignored' } as ObservationResult;
  }
  found.owned.last_seen_at = ctx.now.toISOString();
  if (input.facts) {
    applyFacts(found.owned, ctx, input);
  }
  if (input.field === undefined || value === undefined) {
    if (created && input.evidence) {
      // Where it was seen, kept with the record (a name seen with no field to suggest).
      addObservation(found.owned, ctx, 'name', {
        value: name,
        source: input.source,
        evidence: input.evidence,
        ...sourceDetails(input),
      });
    }
    return {
      status: created ? 'suggested' : 'unchanged',
      suggestion_id: found.owned.name,
      created,
    } as ObservationResult;
  }
  const field = input.field as 'kind' | 'telemetry_names';
  const result = observeField(found.owned, ctx, field, found.owned[field], { ...input, value });
  return { ...result, ...(created ? { created } : {}) };
};

/** What a source, an agent or a script saw. It only ever creates suggestions and observations. */
export const observe = (
  state: OwnershipState,
  ctx: WriteContext,
  input: ObservationInput
): ObservationResult =>
  input.entity === 'team' ? observeTeam(state, ctx, input) : observeService(state, ctx, input);
