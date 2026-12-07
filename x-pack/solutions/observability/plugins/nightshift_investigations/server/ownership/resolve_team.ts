/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OwnershipStatus, Team } from '../../common/ownership';

export interface ResolvedTeam {
  team: string;
  name: string;
  status: OwnershipStatus;
  /** In words, for a person to judge: which service, which team, how sure. */
  source: string;
}

export const normalizeService = (name: string): string => name.trim().toLowerCase();

/**
 * The team that owns an investigation, from the services it concerns and the ownership records.
 * The services are in priority order (the alerted service first). The first service with a
 * confirmed owner wins; otherwise the first with a suggested owner, marked suggested. Nothing is
 * guessed: a service nobody owns gives no team.
 */
export const resolveTeam = ({
  services,
  teams,
}: {
  services: readonly string[];
  teams: readonly Team[];
}): ResolvedTeam | undefined => {
  const owners = (service: string) =>
    teams.flatMap((team) =>
      team.services
        .filter((owned) => normalizeService(owned.name) === normalizeService(service))
        .map((owned) => ({ team, owned }))
    );

  let suggested: ResolvedTeam | undefined;
  for (const service of services) {
    const found = owners(service);
    const confirmed = found.find(({ owned }) => owned.status === 'confirmed');
    if (confirmed) {
      return {
        team: confirmed.team.slug,
        name: confirmed.team.name,
        status: 'confirmed',
        source: `${service} is owned by ${confirmed.team.name} (confirmed)`,
      };
    }
    if (!suggested && found.length > 0) {
      const [first, ...others] = found;
      suggested = {
        team: first.team.slug,
        name: first.team.name,
        status: 'suggested',
        source: `${service} is owned by ${first.team.name}${
          first.owned.source ? ` (suggested from ${first.owned.source})` : ' (suggested)'
        }${others.length > 0 ? `; also suggested: ${others.map(({ team }) => team.name).join(', ')}` : ''}`,
      };
    }
  }
  return suggested;
};
