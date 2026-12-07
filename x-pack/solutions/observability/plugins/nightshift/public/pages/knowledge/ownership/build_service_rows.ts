/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';

export type ServiceOwnershipState = 'no_owner' | 'suggested' | 'confirmed' | 'conflict';

export interface ServiceRow {
  /** The service as first seen (original spelling). */
  service: string;
  key: string;
  owners: Array<{
    team: string;
    teamName: string;
    status: 'suggested' | 'confirmed';
    source?: string;
  }>;
  /** Investigations that concern the service. */
  investigations: number;
  state: ServiceOwnershipState;
}

const keyOf = (service: string) => service.trim().toLowerCase();

/**
 * Every service Nightshift knows about: the ones teams own and the ones investigations concern,
 * with who owns each. A service is a conflict when more than one team claims it, so a person
 * decides; suggested when one team is suggested and nobody confirmed it.
 */
export const buildServiceRows = ({
  teams,
  investigationServices,
}: {
  teams: readonly Team[];
  investigationServices: ReadonlyArray<{ service: string; count: number }>;
}): ServiceRow[] => {
  const rows = new Map<string, ServiceRow>();
  const row = (service: string): ServiceRow => {
    const key = keyOf(service);
    let existing = rows.get(key);
    if (!existing) {
      existing = { service: service.trim(), key, owners: [], investigations: 0, state: 'no_owner' };
      rows.set(key, existing);
    }
    return existing;
  };

  for (const team of teams) {
    for (const owned of team.services) {
      row(owned.name).owners.push({
        team: team.slug,
        teamName: team.name,
        status: owned.status,
        ...(owned.source ? { source: owned.source } : {}),
      });
    }
  }
  for (const { service, count } of investigationServices) {
    row(service).investigations += count;
  }

  return [...rows.values()]
    .map((entry) => ({
      ...entry,
      state: stateOf(entry.owners),
    }))
    .sort(
      (a, b) =>
        b.investigations - a.investigations ||
        Number(a.state === 'confirmed') - Number(b.state === 'confirmed') ||
        a.service.localeCompare(b.service)
    );
};

const stateOf = (owners: ServiceRow['owners']): ServiceOwnershipState => {
  if (owners.length === 0) {
    return 'no_owner';
  }
  if (owners.length > 1) {
    return 'conflict';
  }
  return owners[0].status === 'confirmed' ? 'confirmed' : 'suggested';
};

export type OwnershipFilter = 'all' | ServiceOwnershipState;

export const filterServiceRows = (
  rows: readonly ServiceRow[],
  filter: OwnershipFilter,
  query: string
): ServiceRow[] => {
  const needle = query.trim().toLowerCase();
  return rows.filter(
    (entry) =>
      (filter === 'all' || entry.state === filter) &&
      (needle.length === 0 ||
        entry.key.includes(needle) ||
        entry.owners.some(({ teamName }) => teamName.toLowerCase().includes(needle)))
  );
};

/** Suggestions a person can accept in one go: one suggested owner and nothing in conflict. */
export const clearSuggestions = (rows: readonly ServiceRow[]): ServiceRow[] =>
  rows.filter((entry) => entry.state === 'suggested');
