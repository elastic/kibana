/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SERVICE_FIELDS,
  MAX_SUMMARY_LENGTH,
  TEAM_FIELDS,
  isAccepted,
  normalizeEvidenceSource,
  splitServices,
  teamSlug,
  type OwnedService,
  type Team,
} from '../../common/ownership';
import {
  OwnershipValidationError,
  addObservation,
  markCreated,
  entriesOf,
  findStandalone,
  matchTeam,
  record,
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
  /** A short line saying what was seen, under 120 characters. */
  summary?: string;
}

/** What the record keeps beside the evidence text: the system it came from and a short line. */
const sourceDetails = (input: Pick<ObservationInput, 'evidence_source' | 'summary'>) => {
  const evidenceSource = normalizeEvidenceSource(input.evidence_source);
  const summary = input.summary?.trim().slice(0, MAX_SUMMARY_LENGTH);
  return {
    ...(evidenceSource ? { evidence_source: evidenceSource } : {}),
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

const observeTeam = (state: OwnershipState, ctx: WriteContext, input: ObservationInput) => {
  requireField(input.field, TEAM_FIELDS, 'Team');
  const slug = teamSlug(input.name);
  if (!slug) {
    throw new OwnershipValidationError('A team needs a name.');
  }
  let team = matchTeam(state, input.name);
  let created: 'team' | undefined;
  if (!team) {
    team = upsertTeam(state, ctx, undefined, {
      name: input.name,
      status: 'suggested',
      source: input.source,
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
  service: string,
  teamName: string,
  source: string,
  evidence?: string,
  extra: Pick<ObservationInput, 'evidence_source' | 'summary'> = {}
): ObservationResult & { linked?: boolean } => {
  const details = sourceDetails(extra);
  let team = matchTeam(state, teamName);
  let created: 'team' | undefined;
  if (!team) {
    team = upsertTeam(state, ctx, undefined, { name: teamName, status: 'suggested', source });
    created = 'team';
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

const observeService = (state: OwnershipState, ctx: WriteContext, input: ObservationInput) => {
  requireField(input.field, SERVICE_FIELDS, 'Service');
  const [name] = splitServices(input.name);
  if (!name) {
    throw new OwnershipValidationError('A service needs a name.');
  }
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
