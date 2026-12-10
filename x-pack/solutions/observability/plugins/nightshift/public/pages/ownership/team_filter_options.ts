/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FilterDropdownOption } from './filter_dropdown';
import { teamState } from './ownership_model';

/** The filter value for "no team". It is a filter value, not a team. */
export const NO_TEAM_FILTER_VALUE = 'none';

interface TeamLike {
  slug: string;
  name: string;
  status: Parameters<typeof teamState>[0]['status'];
}

/**
 * The one Team filter list Nightshift shares: every non-dismissed team record, its state shown by
 * the mark. Counts are decoration only. Teams that only investigations or automations spell out
 * are not listed; a team picked in the URL is, so an old link can still be cleared. `noTeam` adds
 * the pinned "No team" row.
 */
export const buildOwnershipTeamFilterOptions = ({
  teams,
  counts,
  selected = [],
  noTeam,
  countOnly = [],
}: {
  teams: readonly TeamLike[];
  counts?: ReadonlyMap<string, number>;
  selected?: readonly string[];
  noTeam?: { label: string; count?: number };
  /** Slugs with no record to list anyway. Only for screens that have not moved to records yet. */
  countOnly?: readonly string[];
}): FilterDropdownOption[] => {
  const records = new Map<string, FilterDropdownOption>();
  for (const team of teams) {
    const state = teamState(team);
    if (state !== 'dismissed') {
      records.set(team.slug, {
        value: team.slug,
        label: team.name,
        group: state,
        ...(counts ? { count: counts.get(team.slug) ?? 0 } : {}),
      });
    }
  }
  const unknown = [...new Set([...countOnly, ...selected])].filter(
    (slug) => slug !== NO_TEAM_FILTER_VALUE && !records.has(slug)
  );
  return [
    ...(noTeam
      ? [
          {
            value: NO_TEAM_FILTER_VALUE,
            label: noTeam.label,
            count: noTeam.count,
            pinned: true,
          },
        ]
      : []),
    ...records.values(),
    ...unknown.map((slug) => ({
      value: slug,
      label: slug,
      group: 'other' as const,
      ...(counts ? { count: counts.get(slug) ?? 0 } : {}),
    })),
  ];
};
