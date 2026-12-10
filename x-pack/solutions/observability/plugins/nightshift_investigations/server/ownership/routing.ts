/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  InvestigationOwnerEvidence,
  InvestigationRoutingState,
  InvestigationSuggestedTeam,
  InvestigationTeamRole,
} from '@kbn/agentic-investigations-plugin/common';
import { isAccepted, splitServices, type OwnedService, type Team } from '../../common/ownership';
import { normalizeService } from './resolve_team';

/** A team suggested (not confirmed) as owner of a service, who said so, and the proof. */
export type SuggestedOwner = InvestigationSuggestedTeam;

/**
 * What the source that linked the team to the service saw. Prefer the owner observation; fall
 * back to an owner-field suggestion, then to the link's own source so the UI never says
 * "From the ownership records" when we know who reported it.
 */
const evidenceOf = (
  owned: OwnedService,
  teamName: string
): InvestigationOwnerEvidence | undefined => {
  // A later source can hold the single latest slot, so look across every source's: the one with
  // a link, then the one with text, so the flyout opens something real.
  const all = [
    ...(owned.meta?.owner?.observation ? [owned.meta.owner.observation] : []),
    ...(owned.meta?.owner?.by_source ?? []),
  ];
  const seen = all.find(({ url }) => url) ?? all.find(({ evidence }) => evidence) ?? all[0];
  if (seen) {
    return {
      source: seen.source,
      ...(seen.evidence_source ? { evidence_source: seen.evidence_source } : {}),
      ...(seen.summary ? { summary: seen.summary } : {}),
      ...(seen.evidence ? { evidence: seen.evidence } : {}),
      ...(seen.url ? { url: seen.url } : {}),
      seen_at: seen.seen_at,
      ...(seen.learned_in ? { learned_in: seen.learned_in } : {}),
    };
  }
  const suggestion = (owned.suggestions ?? []).find(
    (item) =>
      item.field === 'owner' && item.value.trim().toLowerCase() === teamName.trim().toLowerCase()
  );
  if (suggestion) {
    return {
      source: suggestion.source,
      ...(suggestion.evidence_source ? { evidence_source: suggestion.evidence_source } : {}),
      ...(suggestion.summary ? { summary: suggestion.summary } : {}),
      ...(suggestion.evidence ? { evidence: suggestion.evidence } : {}),
      ...(suggestion.url ? { url: suggestion.url } : {}),
      seen_at: suggestion.seen_at,
      ...(suggestion.learned_in ? { learned_in: suggestion.learned_in } : {}),
    };
  }
  if (owned.source) {
    return { source: owned.source };
  }
  return undefined;
};

const suggestedTeam = (team: Team, owned: OwnedService, service: string): SuggestedOwner => {
  const evidence = evidenceOf(owned, team.name);
  const source = evidence?.source ?? owned.source;
  return {
    team: team.slug,
    name: team.name,
    ...(source ? { source } : {}),
    service,
    ...(evidence ? { evidence } : {}),
  };
};

export interface RoutingDecision {
  state: InvestigationRoutingState;
  /** The alerted-on service the state is about (the first one, when none is owned). */
  service?: string;
  responsible: InvestigationTeamRole[];
  affected: InvestigationTeamRole[];
  /** Suggested owners of the alerted-on service: shown for a person to confirm, never routed. */
  suggested: SuggestedOwner[];
  /** Owners of the impacted services, with the proof, for a person to add as affected. */
  suggestedAffected: SuggestedOwner[];
  /** In words, for `team_source`. */
  source?: string;
}

const linksOf = (teams: readonly Team[], service: string, removed: readonly string[]) => {
  const wanted = normalizeService(service);
  return teams.flatMap((team) =>
    team.status === 'dismissed' || removed.includes(team.slug)
      ? []
      : team.services
          .filter(
            (owned) => owned.status !== 'dismissed' && normalizeService(owned.name) === wanted
          )
          .map((owned) => ({ team, owned }))
  );
};

/**
 * The unconfirmed owner link of `teamSlug` on `service`, with the proof, or undefined. Used when
 * an investigation already lists the team as affected and the live impact list missed that service.
 */
export const unconfirmedOwnerSuggestion = ({
  teams,
  service,
  teamSlug: slug,
  removed = [],
}: {
  teams: readonly Team[];
  service: string;
  teamSlug: string;
  removed?: readonly string[];
}): SuggestedOwner | undefined => {
  const named = normalizeService(service);
  const link = linksOf(teams, named, removed).find(({ team }) => team.slug === slug);
  if (!link || isAccepted(link.owned.status)) {
    return undefined;
  }
  return suggestedTeam(link.team, link.owned, named);
};

/**
 * Who an investigation goes to. Only the owner link of an alerted-on (subject) service routes it,
 * and only once that link is accepted: a suggested owner is shown, not used. Without an accepted
 * owner, the space's fallback team takes it when one is set; otherwise nobody does. Owners of the
 * impacted services are affected: told for their information, suggested owners included, and
 * never responsible.
 */
export const resolveRouting = ({
  subjectServices,
  impactServices = [],
  teams,
  knownServices = [],
  fallbackTeam,
  removed = [],
  suggestFor,
  causalServices = [],
  now = new Date(),
}: {
  /** The alerted-on services, in order. */
  subjectServices: readonly string[];
  /** Impacted services and the services the findings name. */
  impactServices?: readonly string[];
  teams: readonly Team[];
  /** Every service with a record (owned or not), to tell "no owner" from "not recorded". */
  knownServices?: readonly string[];
  /** The space's fallback team slug; empty or unknown means none. */
  fallbackTeam?: string;
  /** Teams a person removed from the investigation. */
  removed?: readonly string[];
  /**
   * The service to suggest an owner for when the alert names none (the first service the findings
   * name). Only ever suggests: nothing is routed by it.
   */
  suggestFor?: string;
  /**
   * Where the problem originates (it may not be the alerted service). While nobody is routed, its
   * owner, accepted or not, is the suggested responsible team, ahead of the alerted service's.
   * Suggests only: nothing is routed by it, and its owner is not listed as affected.
   */
  causalServices?: readonly string[];
  now?: Date;
}): RoutingDecision => {
  const at = now.toISOString();
  const subjects = splitServices(subjectServices);

  const responsible: InvestigationTeamRole[] = [];
  for (const service of subjects) {
    for (const { team, owned } of linksOf(teams, service, removed)) {
      if (isAccepted(owned.status) && !responsible.some(({ team_id: id }) => id === team.slug)) {
        responsible.push({
          team_id: team.slug,
          name: team.name,
          role: 'responsible',
          reason: 'alerted_on',
          set_by: 'rule',
          set_at: at,
          service,
        });
      }
    }
  }

  const [suggestService] = subjects.length === 0 ? splitServices(suggestFor ?? []) : [];
  const causal = splitServices(causalServices);
  // Every causal service's accepted owner is responsible too: the problem is theirs to fix.
  for (const service of causal) {
    for (const { team, owned } of linksOf(teams, service, removed)) {
      if (isAccepted(owned.status) && !responsible.some(({ team_id: id }) => id === team.slug)) {
        responsible.push({
          team_id: team.slug,
          name: team.name,
          role: 'responsible',
          reason: 'causal',
          set_by: 'rule',
          set_at: at,
          service,
        });
      }
    }
  }
  // The causal service whose owner is suggested as responsible: the first one that has an owner.
  const causalSuggestion =
    responsible.length === 0
      ? causal.find((service) => linksOf(teams, service, removed).length > 0)
      : undefined;
  const affected: InvestigationTeamRole[] = [];
  const suggestedAffected: SuggestedOwner[] = [];
  for (const service of splitServices(impactServices)) {
    // The service an owner is suggested for has its owners offered as responsible, not affected.
    if (
      subjects.includes(service) ||
      causal.includes(service) ||
      (service === suggestService &&
        linksOf(teams, service, removed).some(({ owned }) => owned.status === 'suggested'))
    ) {
      continue;
    }
    for (const { team, owned } of linksOf(teams, service, removed)) {
      // Only an unconfirmed link is a "may own" suggestion. A confirmed link is just impacted.
      if (
        !isAccepted(owned.status) &&
        !responsible.some(({ team_id: id }) => id === team.slug) &&
        !suggestedAffected.some(({ team: id }) => id === team.slug)
      ) {
        suggestedAffected.push(suggestedTeam(team, owned, service));
      }
      if (
        !responsible.some(({ team_id: id }) => id === team.slug) &&
        !affected.some(({ team_id: id }) => id === team.slug)
      ) {
        affected.push({
          team_id: team.slug,
          name: team.name,
          role: 'affected',
          reason: 'impact',
          set_by: 'rule',
          set_at: at,
          service,
        });
      }
    }
  }

  if (responsible.length > 0) {
    const [first] = responsible;
    return {
      state: 'routed',
      service: first.service,
      responsible,
      affected,
      // Owners of causal services nobody confirmed yet: offered, not routed.
      suggested: causal.flatMap((service) =>
        linksOf(teams, service, removed)
          .filter(
            ({ team, owned }) =>
              !isAccepted(owned.status) && !responsible.some(({ team_id: id }) => id === team.slug)
          )
          .map(({ team, owned }) => suggestedTeam(team, owned, service))
      ),
      suggestedAffected,
      source: `${first.service} is owned by ${first.name}`,
    };
  }

  // Nobody confirmed owns an alerted-on service: say why, about the first one.
  const [subject] = subjects;
  const candidate = causalSuggestion ?? subject ?? suggestService;
  const suggested: SuggestedOwner[] = causalSuggestion
    ? // Every causal service's owners are suggested, so a person can confirm each.
      causal.flatMap((service) =>
        linksOf(teams, service, removed).map(({ team, owned }) =>
          suggestedTeam(team, owned, service)
        )
      )
    : candidate
      ? linksOf(teams, candidate, removed)
          .filter(({ owned }) => owned.status === 'suggested')
          .map(({ team, owned }) => suggestedTeam(team, owned, candidate))
      : [];
  // Without an alerted-on service, a service only the findings name is talked about only when
  // someone is suggested for it.
  const service = causalSuggestion ?? subject ?? (suggested.length > 0 ? candidate : undefined);
  const recorded =
    service !== undefined &&
    (knownServices.some((name) => normalizeService(name) === service) ||
      teams.some((team) =>
        team.services.some((owned) => normalizeService(owned.name) === service)
      ));
  const state: InvestigationRoutingState = !service
    ? 'no_subject'
    : suggested.length === 1
      ? 'owner_not_confirmed'
      : suggested.length > 1
        ? 'several_suggested'
        : recorded
          ? 'no_owner'
          : 'not_recorded';

  const fallback = fallbackTeam
    ? teams.find((team) => team.slug === fallbackTeam && team.status !== 'dismissed')
    : undefined;
  if (fallback) {
    return {
      state: 'fallback',
      service,
      responsible: [
        {
          team_id: fallback.slug,
          name: fallback.name,
          role: 'responsible',
          reason: 'fallback',
          set_by: 'rule',
          set_at: at,
          ...(service ? { service } : {}),
        },
      ],
      affected: affected.filter(({ team_id: id }) => id !== fallback.slug),
      suggested,
      suggestedAffected,
      source: service
        ? `${service} has no confirmed owner; routed to the fallback team ${fallback.name}`
        : `Routed to the fallback team ${fallback.name}`,
    };
  }
  return {
    state,
    service,
    responsible: [],
    affected,
    suggested,
    suggestedAffected,
  };
};
