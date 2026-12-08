/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '../../common/ownership';

export interface ResolvedTeam {
  /** The owner of the first matching service. */
  team: string;
  name: string;
  /** Every distinct owner team, in service order; `team` is the first. */
  teams: string[];
  /** In words: which service, which team. */
  source: string;
}

export const normalizeService = (name: string): string => name.trim().toLowerCase();

/**
 * The teams that own an investigation, from the services it concerns and the ownership records.
 * The services are in priority order (the alerted service first). Any owner that is not dismissed
 * counts: the first matching service gives the main team, and every distinct owner team, in
 * service order, belongs to the investigation. Teams in `removed` are skipped (a person removed
 * them). Nothing is guessed: a service nobody owns gives no team.
 */
export const resolveTeam = ({
  services,
  teams,
  removed = [],
}: {
  services: readonly string[];
  teams: readonly Team[];
  removed?: readonly string[];
}): ResolvedTeam | undefined => {
  const owners: Array<{ team: Team; service: string }> = [];
  for (const service of services) {
    const wanted = normalizeService(service);
    for (const team of teams) {
      if (
        team.status !== 'dismissed' &&
        !removed.includes(team.slug) &&
        team.services.some(
          (owned) => owned.status !== 'dismissed' && normalizeService(owned.name) === wanted
        )
      ) {
        owners.push({ team, service });
      }
    }
  }
  if (owners.length === 0) {
    return undefined;
  }
  const [first] = owners;
  return {
    team: first.team.slug,
    name: first.team.name,
    teams: [...new Set(owners.map(({ team }) => team.slug))],
    source: `${first.service} is owned by ${first.team.name}`,
  };
};
