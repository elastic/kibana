/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  InvestigationRoutingState,
  InvestigationTeamRole,
} from '@kbn/agentic-investigations-plugin/common';
import { isAccepted, splitServices, type Team } from '../../common/ownership';
import { normalizeService } from './resolve_team';

/** A team suggested (not confirmed) as owner of the alerted-on service, and who said so. */
export interface SuggestedOwner {
  team: string;
  name: string;
  source?: string;
}

export interface RoutingDecision {
  state: InvestigationRoutingState;
  /** The alerted-on service the state is about (the first one, when none is owned). */
  service?: string;
  responsible: InvestigationTeamRole[];
  affected: InvestigationTeamRole[];
  /** Suggested owners of the alerted-on service: shown for a person to confirm, never routed. */
  suggested: SuggestedOwner[];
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

  const affected: InvestigationTeamRole[] = [];
  for (const service of splitServices(impactServices)) {
    if (subjects.includes(service)) {
      continue;
    }
    for (const { team } of linksOf(teams, service, removed)) {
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
      suggested: [],
      source: `${first.service} is owned by ${first.name}`,
    };
  }

  // Nobody confirmed owns an alerted-on service: say why, about the first one.
  const [service] = subjects;
  const suggested: SuggestedOwner[] = service
    ? linksOf(teams, service, removed)
        .filter(({ owned }) => owned.status === 'suggested')
        .map(({ team, owned }) => ({
          team: team.slug,
          name: team.name,
          ...(owned.source ? { source: owned.source } : {}),
        }))
    : [];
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
      source: service
        ? `${service} has no confirmed owner; routed to the fallback team ${fallback.name}`
        : `Routed to the fallback team ${fallback.name}`,
    };
  }
  return { state, service, responsible: [], affected, suggested };
};
